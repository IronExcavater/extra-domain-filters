// What can be done with one account's data: log what happens to it, hand out a copy, delete it.
// Shared by the API (people acting on their own account) and scripts/admin.mjs (the owner).
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

const AUDIT_RETENTION_MS = 90 * 24 * 60 * 60_000;

type AuditEvent =
    | "account.created"
    | "account.deleted"
    | "account.disabled"
    | "account.enabled"
    | "data.exported"
    | "email.restored"
    | "email.verified"
    | "password.changed"
    | "password.reset_requested"
    | "sessions.revoked"
    | "sign_in"
    | "sign_in.failed";

const auditLog = () => getFirestore().collection("auditLog");

/**
 * Records a security event. Only the random account id goes in: no email, name or address, so
 * what's left after an account is deleted says nothing about the person. Never fails the caller.
 */
export async function audit(event: AuditEvent, uid?: string, by: "owner" | "user" = "user"): Promise<void> {
    const now = Date.now();
    await auditLog()
        .add({
            at: Timestamp.fromMillis(now),
            by,
            event,
            expiresAt: Timestamp.fromMillis(now + AUDIT_RETENTION_MS),
            uid,
        })
        .catch((error: { code?: number }) => console.error("Audit entry lost", event, error.code));
}

const iso = (value: unknown): string | undefined =>
    value instanceof Timestamp ? value.toDate().toISOString() : undefined;

// ponytail: sorted here, not in the query, which would need an index; fine for 90 days of one account.
/** @public Used by scripts/admin.mjs through the compiled copy. */
export async function readAudit(uid: string) {
    const entries = await auditLog().where("uid", "==", uid).get();
    return entries.docs
        .map(entry => ({ at: iso(entry.get("at")) ?? "", event: entry.get("event"), by: entry.get("by") }))
        .sort((a, b) => a.at.localeCompare(b.at));
}

const ownedShares = (uid: string) => getFirestore().collection("sharedSearches").where("ownerId", "==", uid).get();

/** Everything stored for an account, as plain JSON. Telemetry isn't linked to accounts, so it can't be in here. */
export async function exportAccount(uid: string) {
    const [user, collections, shares, activity] = await Promise.all([
        getAuth().getUser(uid),
        // Whatever is there, so a collection added later isn't forgotten.
        getFirestore().doc(`users/${uid}`).listCollections(),
        ownedShares(uid),
        readAudit(uid),
    ]);
    const synced = await Promise.all(
        collections.map(async one => [one.id, (await one.get()).docs.map(record => record.data())] as const),
    );
    return {
        exportedAt: new Date().toISOString(),
        account: {
            id: user.uid,
            email: user.email,
            emailVerified: user.emailVerified,
            displayName: user.displayName,
            photoUrl: user.photoURL,
            createdAt: user.metadata.creationTime,
            lastSignInAt: user.metadata.lastSignInTime,
            signInMethods: user.providerData.map(({ providerId, uid: id, email, displayName }) => ({
                providerId,
                id,
                email,
                displayName,
            })),
        },
        synced: Object.fromEntries(synced),
        sharedSearches: shares.docs.map(share => ({
            id: share.id,
            params: share.get("params"),
            createdAt: iso(share.get("createdAt")),
            expiresAt: iso(share.get("expiresAt")),
        })),
        activity,
    };
}

/** Deletes an account and everything stored for it. */
export async function eraseAccount(uid: string, by: "owner" | "user" = "user"): Promise<void> {
    const db = getFirestore();
    // First, so another browser can't sync anything back while this runs.
    await getAuth().revokeRefreshTokens(uid);
    await db.recursiveDelete(db.doc(`users/${uid}`));
    const shares = await ownedShares(uid);
    const writer = db.bulkWriter();
    shares.docs.forEach(share => void writer.delete(share.ref));
    await writer.close();
    await getAuth().deleteUser(uid);
    await audit("account.deleted", uid, by);
}
