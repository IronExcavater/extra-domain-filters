// End-to-end check of the API against the emulators: start them with `pnpm emulators`, then
// run `pnpm --filter @extra-domain-filters/api smoke`. Exits non-zero on the first failure.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { createServer } from "node:net";
import { promisify } from "node:util";

const API = process.env.API_URL ?? "http://127.0.0.1:5001/extra-domain-filters/australia-southeast1/api";
const email = `smoke-${Date.now()}@example.com`;

async function call(method, path, { body, token, expect = 200, headers = {}, redirect = "follow" } = {}) {
    const response = await fetch(`${API}${path}`, {
        method,
        redirect,
        headers: {
            ...(body ? { "Content-Type": "application/json" } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    assert.equal(response.status, expect, `${method} ${path}: ${response.status} ${text}`);
    return { response, data: text && response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
}

const clock = (counter = 1) => ({ counter, deviceId: "smoke-device", timestamp: Date.now() });
const ip = { "X-Forwarded-For": `10.0.${Math.floor(Math.random() * 255)}.1` };

// A mail server that keeps what it's sent, at the address in .secret.local
const inbox = [];
const mailServer = createServer(socket => {
    let buffer = "";
    let message;
    socket.write("220 smoke\r\n");
    socket.on("data", chunk => {
        buffer += chunk;
        for (let end; (end = buffer.indexOf("\r\n")) >= 0;) {
            const line = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (message !== undefined && line !== ".") {
                message += `${line}\n`;
                continue;
            }
            const verb = line.slice(0, 4).toUpperCase();
            if (line === ".") {
                inbox.push(message.replaceAll("=\n", "").replaceAll("=3D", "="));
                message = undefined;
                socket.write("250 kept\r\n");
            } else if (verb === "DATA") {
                message = "";
                socket.write("354 go on\r\n");
            } else if (verb === "EHLO") socket.write("250-smoke\r\n250 AUTH PLAIN\r\n");
            else if (verb === "AUTH") socket.write("235 welcome\r\n");
            else if (verb === "QUIT") socket.end("221 bye\r\n");
            else socket.write("250 ok\r\n");
        }
    });
}).listen(2525, "127.0.0.1");

// Email accounts
const weak = await call("POST", "/auth/sign-up", { body: { email, password: "short" }, expect: 400, headers: ip });
assert.match(weak.data.error.message, /8 characters/);
const { data: signedUp } = await call("POST", "/auth/sign-up", {
    body: { email, password: "correct horse", displayName: "Smoke Test" },
    headers: ip,
});
assert.equal(signedUp.profile.email, email);
assert.equal(signedUp.profile.displayName, "Smoke Test");
assert.deepEqual(signedUp.profile.providers, ["email"]);
await call("POST", "/auth/sign-up", { body: { email, password: "correct horse" }, expect: 409, headers: ip });
await call("POST", "/auth/sign-in", { body: { email, password: "wrong password" }, expect: 401, headers: ip });
const { data: signedIn } = await call("POST", "/auth/sign-in", {
    body: { email, password: "correct horse" },
    headers: ip,
});
const token = signedIn.idToken;
const { data: refreshed } = await call("POST", "/auth/refresh", { body: { refreshToken: signedIn.refreshToken } });
assert.equal(refreshed.profile.uid, signedIn.profile.uid);
assert.equal((await call("GET", "/account", { token })).data.profile.uid, signedIn.profile.uid);
await call("GET", "/account", { expect: 401 });
// Goes to the address on the account, however it was typed
await call("POST", "/auth/reset", { body: { email: email.toUpperCase() }, expect: 204, headers: ip });
await call("POST", "/auth/reset", { body: { email: "nobody@example.com" }, expect: 204, headers: ip });

// Settings
assert.deepEqual((await call("GET", "/sync/settings", { token })).data, { fields: {} });
const fields = { theme: { clock: clock(), value: "dark" } };
await call("PUT", "/sync/settings", { token, body: { fields }, expect: 204 });
assert.deepEqual((await call("GET", "/sync/settings", { token })).data.fields, fields);
await call("PUT", "/sync/settings", { token, body: { fields: { theme: { value: 1 } } }, expect: 400 });

// Sync collections
const record = { id: "abc123", updated: clock(), value: { url: "https://www.domain.com.au/1", addedAt: 1 } };
await call("PUT", "/sync/blacklist", { token, body: { records: [record] }, expect: 204 });
assert.deepEqual((await call("GET", "/sync/blacklist", { token })).data.records, [record]);
// Parallel writes take turns, and an account can't store more than 10,000 records
const parallel = ["p1", "p2", "p3"].map(id => ({ ...record, id }));
await Promise.all(
    parallel.map(one => call("PUT", "/sync/blacklist", { token, body: { records: [one] }, expect: 204 })),
);
assert.equal((await call("GET", "/sync/blacklist", { token })).data.records.length, 4);
const many = Array.from({ length: 9997 }, (_, index) => ({ ...record, id: `bulk-${index}` }));
await call("PUT", "/sync/blacklist", { token, body: { records: many }, expect: 400 });
const extra = { ...record, value: { ...record.value, sneaky: true } };
await call("PUT", "/sync/blacklist", { token, body: { records: [extra] }, expect: 400 });
const search = {
    id: "search-1",
    updated: clock(),
    value: {
        id: "search-1",
        createdAt: 1,
        updatedAt: 2,
        filterParams: "bedrooms=2",
        title: "Newtown",
        url: "https://www.domain.com.au/sale/newtown-nsw-2042/",
        notificationFrequency: "weekly",
    },
};
await call("PUT", "/sync/savedSearches", { token, body: { records: [search] }, expect: 204 });
const mismatched = { ...search, value: { ...search.value, id: "other" } };
await call("PUT", "/sync/savedSearches", { token, body: { records: [mismatched] }, expect: 400 });
await call("GET", "/sync/secrets", { token, expect: 404 });

// Shares
const { data: share } = await call("POST", "/shares", { token, body: { params: "bedrooms=3" } });
assert.equal((await call("GET", `/shares/${share.id}`)).data.params, "bedrooms=3");
await call("GET", "/shares/missing", { expect: 404 });

// Telemetry
const event = { id: "event-1", createdAt: Date.now(), input: { name: "smoke" } };
await call("POST", "/telemetry", { token, body: { deviceId: "smoke-device", events: [event] }, expect: 204 });

// Provider sign-in. The Auth emulator can't do provider sign-in, so this checks a bad link,
// then plants flows in the Firestore emulator to check the exchange: only the verifier and the
// done page's code redeem a flow, a wrong code burns it, an unfinished one waits, and a finished
// one pays out once.
await call("GET", "/auth/start?provider=github&state=x&challenge=y", { expect: 400 });
const FIRESTORE = "http://127.0.0.1:8080/v1/projects/extra-domain-filters/databases/(default)/documents";
async function plantFlow(state, challenge, status, tokens, code) {
    const fields = {
        challenge: { stringValue: challenge },
        status: { stringValue: status },
        expiresAt: { timestampValue: new Date(Date.now() + 600_000).toISOString() },
    };
    if (code) fields.code = { stringValue: createHash("sha256").update(code).digest("base64url") };
    if (tokens) {
        fields.tokens = {
            mapValue: {
                fields: {
                    idToken: { stringValue: tokens.idToken },
                    refreshToken: { stringValue: tokens.refreshToken },
                    uid: { stringValue: tokens.profile.uid },
                    expiresAt: { integerValue: String(tokens.expiresAt) },
                },
            },
        };
    }
    const response = await fetch(`${FIRESTORE}/authFlows/${state}`, {
        method: "PATCH",
        headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
        body: JSON.stringify({ fields }),
    });
    assert.ok(response.ok, await response.text());
}
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const pending = randomBytes(16).toString("base64url");
await plantFlow(pending, challenge, "pending");
await call("POST", "/auth/exchange", {
    body: { state: pending, verifier: randomBytes(32).toString("base64url") },
    expect: 404,
});
await call("POST", "/auth/exchange", { body: { state: pending, verifier }, expect: 409 });
const code = randomBytes(32).toString("base64url");
const phished = randomBytes(16).toString("base64url");
await plantFlow(phished, challenge, "done", signedIn, code);
await call("POST", "/auth/exchange", { body: { state: phished, verifier }, expect: 404 });
await call("POST", "/auth/exchange", { body: { state: phished, verifier, code }, expect: 404 });
const finished = randomBytes(16).toString("base64url");
await plantFlow(finished, challenge, "done", signedIn, code);
const { data: exchanged } = await call("POST", "/auth/exchange", { body: { state: finished, verifier, code } });
assert.equal(exchanged.profile.uid, signedIn.profile.uid);
await call("POST", "/auth/exchange", { body: { state: finished, verifier, code }, expect: 404 });
const done = await call("GET", "/auth/done?error=<script>", {});
assert.doesNotMatch(done.data, /<script>/);

// Rate limits: the sixth sign-up from one address in an hour is refused
const flood = { "X-Forwarded-For": `10.9.${Math.floor(Math.random() * 255)}.9` };
for (let index = 0; index < 5; index += 1) {
    await call("POST", "/auth/sign-up", {
        body: { email: `flood-${index}-${email}`, password: "correct horse" },
        headers: flood,
    });
}
await call("POST", "/auth/sign-up", {
    body: { email: `flood-x-${email}`, password: "correct horse" },
    expect: 429,
    headers: flood,
});

// Sign-out revokes the session: the refresh token, and the ID token too
await call("POST", "/auth/sign-out", { token, expect: 204 });
await call("POST", "/auth/refresh", { body: { refreshToken: signedIn.refreshToken }, expect: 401 });
await call("GET", "/account", { token, expect: 401 });

// Only the last X-Forwarded-For entry (the one Google appends) counts: made-up entries in front
// of it don't give a fresh limit
const real = `10.7.${Math.floor(Math.random() * 255)}.7`;
const spoofed = () => ({ "X-Forwarded-For": `${randomBytes(2).join(".")}.1.1, ${real}` });
for (let attempt = 0; attempt < 20; attempt++) {
    await call("POST", "/auth/sign-in", {
        body: { email, password: "wrong password" },
        expect: 401,
        headers: spoofed(),
    });
}
await call("POST", "/auth/sign-in", { body: { email, password: "correct horse" }, expect: 429, headers: spoofed() });
// That address is limited, not the account: another address signs in fine
let { data: again } = await call("POST", "/auth/sign-in", {
    body: { email, password: "correct horse" },
    headers: ip,
});

// IPv6 counts per /64, so new addresses in one block share a limit
const block = `2001:db8:${randomBytes(2).toString("hex")}:1`;
for (let index = 0; index < 5; index += 1) {
    await call("POST", "/auth/sign-up", {
        body: { email: `v6-${index}-${email}`, password: "correct horse" },
        headers: { "X-Forwarded-For": `${block}::${index + 1}` },
    });
}
await call("POST", "/auth/sign-up", {
    body: { email: `v6-x-${email}`, password: "correct horse" },
    expect: 429,
    headers: { "X-Forwarded-For": `${block}:0:0:0:99` },
});

// Three reset emails an hour per inbox, from any address. The fourth is dropped without saying so (counted below).
const resetsFrom = () => ({ "X-Forwarded-For": `10.6.${randomBytes(2).join(".")}` });
await call("POST", "/auth/reset", { body: { email }, expect: 204, headers: resetsFrom() });
await call("POST", "/auth/reset", { body: { email }, expect: 204, headers: resetsFrom() });
await call("POST", "/auth/reset", { body: { email }, expect: 204, headers: resetsFrom() });

// Web pages can't call the API; the extension can
await call("POST", "/auth/sign-in", {
    body: { email, password: "correct horse" },
    expect: 403,
    headers: { ...ip, Origin: "https://example.com" },
});
await call("GET", "/account", { token: again.idToken, headers: { Origin: "chrome-extension://abcdefghijklmnop" } });

// Emailed links open our own page: looking at it changes nothing, sending the form does, once
const sentTo = (address, subject = "") =>
    inbox.filter(message => message.includes(`\nTo: ${address}\n`) && message.includes(`\nSubject: ${subject}`));
assert.equal(sentTo(email, "Verify").length, 1);
assert.equal(sentTo(email, "Reset").length, 3, "Resets up to the limit of 3 an inbox");
// The verification email can be asked for again, twice an hour
await call("POST", "/auth/verify-email", { expect: 401 });
await call("POST", "/auth/verify-email", { token: again.idToken, expect: 204 });
await call("POST", "/auth/verify-email", { token: again.idToken, expect: 204 });
await call("POST", "/auth/verify-email", { token: again.idToken, expect: 429 });
assert.equal(sentTo(email, "Verify").length, 3);
assert.equal(sentTo("nobody@example.com").length, 0, "No email without an account");
const emailed = mode => {
    const message = sentTo(email).findLast(one => one.includes(`mode=${mode}`));
    const link = new URL(message.match(/^https?:\S+$/m)[0]);
    assert.equal(link.origin + link.pathname, `${API}/auth/action`);
    return Object.fromEntries(link.searchParams);
};
const verify = emailed("verifyEmail");
assert.match((await call("GET", `/auth/action?${new URLSearchParams(verify)}`)).data, /Verify email/);
assert.equal((await call("GET", "/account", { token: again.idToken })).data.profile.emailVerified, false);
// Browsers send "Origin: null" from this page, because of its no-referrer policy
await call("POST", "/auth/action", { body: verify, headers: { ...ip, Origin: "null" } });
assert.equal((await call("GET", "/account", { token: again.idToken })).data.profile.emailVerified, true);
await call("POST", "/auth/verify-email", { token: again.idToken, expect: 204 });
assert.equal(sentTo(email, "Verify").length, 3, "Nothing to send once it's verified");
await call("GET", "/auth/action?mode=resetPassword&oobCode=%22%3E%3Cscript%3E", { expect: 400 });
await call("GET", "/auth/action?mode=constructor&oobCode=abcdefghijkl", { expect: 400 });
const reset = emailed("resetPassword");
await call("POST", "/auth/action", { body: { ...reset, password: "short" }, expect: 400, headers: ip });
// Firebase ends sessions to the second, so one from this same second would live on
await new Promise(resolve => setTimeout(resolve, 1000));
await call("POST", "/auth/action", { body: { ...reset, password: "a new password" }, headers: ip });
await call("POST", "/auth/action", { body: { ...reset, password: "another one" }, expect: 400, headers: ip });
// A changed password logs out every browser and says so by email
await call("GET", "/account", { token: again.idToken, expect: 401 });
assert.equal(sentTo(email, "Your Extra Domain Filters password was changed").length, 1);
await call("POST", "/auth/sign-in", { body: { email, password: "correct horse" }, expect: 401, headers: ip });
({ data: again } = await call("POST", "/auth/sign-in", { body: { email, password: "a new password" }, headers: ip }));

// A copy of everything stored, for the person it's about
await call("GET", "/account/export", { expect: 401 });
const { data: copy } = await call("GET", "/account/export", { token: again.idToken });
assert.equal(copy.account.email, email);
assert.deepEqual(copy.synced.savedSearches, [search]);
assert.equal(copy.synced.blacklist.length, 4);
assert.deepEqual(copy.synced.settings[0].fields, fields);
assert.equal(copy.sharedSearches[0].id, share.id);
assert.ok(!JSON.stringify(copy.activity).includes("@"), "The activity log names nobody");
for (const event of ["account.created", "email.verified", "password.changed", "sign_in", "data.exported"]) {
    assert.ok(
        copy.activity.some(entry => entry.event === event),
        event,
    );
}

// The owner's tools (scripts/admin.mjs), always against the emulators here
const admin = async (...args) =>
    (
        await promisify(execFile)(process.execPath, ["scripts/admin.mjs", ...args], {
            env: {
                ...process.env,
                FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
                FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
            },
        })
    ).stdout;
assert.match(await admin("find", email), /verified: true/);
await admin("lock", email);
await call("GET", "/account", { token: again.idToken, expect: 401 });
await call("POST", "/auth/sign-in", { body: { email, password: "a new password" }, expect: 403, headers: ip });
await admin("unlock", email);
({ data: again } = await call("POST", "/auth/sign-in", { body: { email, password: "a new password" }, headers: ip }));
assert.match(await admin("log", email), /account\.disabled.*owner/);
assert.match(await admin("report"), /sign_in\.failed/);
await admin("delete", `flood-0-${email}`, "--yes");
await assert.rejects(admin("find", `flood-0-${email}`), /no user record/i);

// Deleting the account removes it, its synced data and its share links, and confirms it by email
await call("DELETE", "/account", { token: again.idToken, expect: 204 });
assert.equal(sentTo(email, "Your Extra Domain Filters account was deleted").length, 1);
await call("GET", `/shares/${share.id}`, { expect: 404 });
await call("POST", "/auth/sign-in", { body: { email, password: "a new password" }, expect: 401, headers: ip });

mailServer.close();
console.log("API smoke test passed.");
