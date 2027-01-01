// The owner's tools for privacy requests and security incidents; docs/privacy-and-security.md
// says when to use which. Runs on the owner's computer with their own Google login, so there's
// no admin address on the internet to attack.
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

import { audit, eraseAccount, exportAccount, readAudit } from "../lib/privacy.js";

const PROJECT = "extra-domain-filters";
const DAY = 24 * 60 * 60_000;
const HELP = `pnpm admin <command>

  report                 Accounts, unverified and unused ones, and security events this week
  find <email or id>     One account at a glance
  log <email or id>      What happened on an account in the last 90 days
  export <email or id>   Save everything stored for an account to a file
  lock <email or id>     Stop an account from logging in, and log it out everywhere
  unlock <email or id>   Let it log in again
  logout <email or id>   Log an account out everywhere
  logout-all             Log everyone out everywhere (after a breach)
  delete <email or id>   Delete an account and everything stored for it

  --yes                  Don't ask before delete and logout-all`;

const { positionals, values } = parseArgs({ allowPositionals: true, options: { yes: { type: "boolean" } } });
const [command, who] = positionals;

// Google's user APIs need to know which project a person's own login is working for.
process.env.GOOGLE_CLOUD_QUOTA_PROJECT ??= PROJECT;
initializeApp({ projectId: PROJECT });
const auth = getAuth();

async function account() {
    if (!who) throw new Error("Say which account: an email address or an account id.");
    return who.includes("@") ? auth.getUserByEmail(who) : auth.getUser(who);
}

async function confirm(question, answer) {
    if (values.yes) return;
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const typed = await prompt.question(`${question}\nType ${answer} to go ahead: `);
    prompt.close();
    if (typed.trim() !== answer) throw new Error("Nothing was changed.");
}

async function* everyone() {
    let pageToken;
    do {
        const page = await auth.listUsers(1000, pageToken);
        yield* page.users;
        pageToken = page.pageToken;
    } while (pageToken);
}

const COMMANDS = {
    async report() {
        const counts = { accounts: 0, unverified: 0, locked: 0, "not used for 2 years": 0 };
        for await (const user of everyone()) {
            counts.accounts += 1;
            if (!user.emailVerified) counts.unverified += 1;
            if (user.disabled) counts.locked += 1;
            const used = Date.parse(user.metadata.lastRefreshTime ?? user.metadata.lastSignInTime ?? "");
            if (used < Date.now() - 2 * 365 * DAY) counts["not used for 2 years"] += 1;
        }
        console.table(counts);
        const week = await getFirestore()
            .collection("auditLog")
            .where("at", ">=", Timestamp.fromMillis(Date.now() - 7 * DAY))
            .select("event")
            .get();
        const events = {};
        for (const entry of week.docs) events[entry.get("event")] = (events[entry.get("event")] ?? 0) + 1;
        console.log("Security events in the last 7 days:");
        console.table(events);
    },
    async find() {
        const user = await account();
        console.log({
            id: user.uid,
            email: user.email,
            verified: user.emailVerified,
            locked: user.disabled,
            signInWith: user.providerData.map(provider => provider.providerId).join(", "),
            created: user.metadata.creationTime,
            lastSignIn: user.metadata.lastSignInTime,
        });
    },
    async log() {
        console.table(await readAudit((await account()).uid));
    },
    async export() {
        const { uid } = await account();
        const file = `edf-export-${uid}.json`;
        await writeFile(file, JSON.stringify(await exportAccount(uid), null, 2), { mode: 0o600 });
        await audit("data.exported", uid, "owner");
        console.log(`Saved apps/api/${file}. It's personal data: send it, then delete the file.`);
    },
    async lock() {
        const { uid, email } = await account();
        await auth.updateUser(uid, { disabled: true });
        await auth.revokeRefreshTokens(uid);
        await audit("account.disabled", uid, "owner");
        console.log(`Locked ${email ?? uid} and logged it out everywhere.`);
    },
    async unlock() {
        const { uid, email } = await account();
        await auth.updateUser(uid, { disabled: false });
        await audit("account.enabled", uid, "owner");
        console.log(`${email ?? uid} can log in again.`);
    },
    async logout() {
        const { uid, email } = await account();
        await auth.revokeRefreshTokens(uid);
        await audit("sessions.revoked", uid, "owner");
        console.log(`Logged ${email ?? uid} out everywhere.`);
    },
    async "logout-all"() {
        await confirm("This logs every account out of every browser.", "logout-all");
        let count = 0;
        for await (const { uid } of everyone()) {
            await auth.revokeRefreshTokens(uid);
            await audit("sessions.revoked", uid, "owner");
            count += 1;
        }
        console.log(`Logged ${count} accounts out everywhere.`);
    },
    async delete() {
        const { uid, email } = await account();
        const name = email ?? uid;
        await confirm(`This deletes ${name} and everything stored for it. It can't be undone.`, name);
        await eraseAccount(uid, "owner");
        console.log(`Deleted ${name}.`);
    },
};

try {
    if (!Object.hasOwn(COMMANDS, command ?? "")) console.log(HELP);
    else await COMMANDS[command]();
} catch (error) {
    console.error(error.message);
    if (/credential|quota project/i.test(error.message)) {
        console.error("\nLog in first: see 'Setting up the owner tools' in docs/privacy-and-security.md.");
    }
    process.exitCode = 1;
}
