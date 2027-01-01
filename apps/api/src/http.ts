import { createHmac } from "node:crypto";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import { FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import type { Request } from "firebase-functions/https";

export class ApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
    ) {
        super(message);
    }
}

export const badRequest = (message: string): ApiError => new ApiError(400, "BAD_REQUEST", message);

/**
 * The signed-in user, from `Authorization: Bearer <Firebase ID token>`. Revoked sessions (after
 * sign-out) and disabled accounts are refused, not just expired tokens.
 */
export async function requireToken(request: Request): Promise<DecodedIdToken> {
    const token = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!token) throw new ApiError(401, "UNAUTHENTICATED", "Log in first.");
    try {
        return await getAuth().verifyIdToken(token, true);
    } catch {
        throw new ApiError(401, "UNAUTHENTICATED", "Your session expired. Log in again.");
    }
}

export const requireUser = async (request: Request): Promise<string> => (await requireToken(request)).uid;

/**
 * The caller's address, for rate limits. The extension calls the function's own run.app URL,
 * where Google's front end appends the connecting address to X-Forwarded-For: a caller can add
 * entries before it but not after, so only the last one is trusted. IPv6 counts per /64, the
 * block one home or phone gets, so rotating addresses inside it doesn't reset a limit.
 */
export function clientIp(request: Request): string {
    const header = request.headers["x-forwarded-for"];
    const forwarded = (Array.isArray(header) ? header.join(",") : header)?.split(",").pop()?.trim();
    return addressBucket(forwarded || request.ip || "unknown");
}

function addressBucket(address: string): string {
    if (!address.includes(":")) return address;
    // IPv4 written as IPv6, like ::ffff:203.0.113.5.
    if (address.includes(".")) return address.slice(address.lastIndexOf(":") + 1);
    const [head = "", tail = ""] = address.split("%")[0]!.split("::");
    const start = head ? head.split(":") : [];
    const end = tail ? tail.split(":") : [];
    const groups = [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
    return `${groups
        .slice(0, 4)
        .map(group => parseInt(group, 16).toString(16))
        .join(":")}::/64`;
}

/**
 * A fixed window per key, counted in Firestore so every instance shares it.
 * ponytail: one document write per limited call; move to Redis if traffic ever makes that cost.
 */
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<void> {
    const reference = limitDocument(key);
    const allowed = await getFirestore().runTransaction(async transaction => {
        const snapshot = await transaction.get(reference);
        const now = Date.now();
        const start = snapshot.get("windowStart") as number | undefined;
        if (start === undefined || now - start >= windowMs) {
            transaction.set(reference, {
                count: 1,
                windowStart: now,
                expiresAt: Timestamp.fromMillis(now + windowMs),
            });
            return true;
        }
        if ((snapshot.get("count") as number) >= limit) return false;
        transaction.update(reference, { count: FieldValue.increment(1) });
        return true;
    });
    if (!allowed) throw tooMany();
}

const LOCK_MS = 60_000; // longer than the function's 30-second timeout, so a crash can't wedge it
const LOCK_TRIES = 20;

/** Runs one call per key at a time, across every instance; waits up to ~5 seconds for a turn. */
export async function withLock<T>(key: string, run: () => Promise<T>): Promise<T> {
    const reference = getFirestore().collection("locks").doc(hashKey(key));
    for (let attempt = 0; attempt < LOCK_TRIES; attempt += 1) {
        const acquired = await getFirestore().runTransaction(async transaction => {
            const snapshot = await transaction.get(reference);
            const now = Date.now();
            if (snapshot.exists && (snapshot.get("expiresAt") as Timestamp).toMillis() > now) return false;
            transaction.set(reference, { expiresAt: Timestamp.fromMillis(now + LOCK_MS) });
            return true;
        });
        if (acquired) {
            try {
                return await run();
            } finally {
                await reference.delete().catch(() => undefined);
            }
        }
        await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new ApiError(409, "BUSY", "Another sync is still running. Try again in a moment.");
}

// Keyed with the server's secret: a plain hash of an IPv4 address or an email can be reversed by
// trying them all.
const hashKey = (key: string): string =>
    createHmac("sha256", process.env.IDENTITY_API_KEY ?? "")
        .update(key)
        .digest("hex");
const limitDocument = (key: string) => getFirestore().collection("rateLimits").doc(hashKey(key));
const tooMany = () => new ApiError(429, "TOO_MANY_REQUESTS", "Too many attempts. Wait a while, then try again.");

export function readString(body: unknown, key: string, max: number, min = 1): string {
    const value = (body as Record<string, unknown> | undefined)?.[key];
    if (typeof value !== "string" || value.length < min || value.length > max) {
        throw badRequest(`${key} must be text of ${min} to ${max} characters.`);
    }
    return value;
}
