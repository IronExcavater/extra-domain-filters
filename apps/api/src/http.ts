import { createHash } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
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

/** The signed-in user's ID, from `Authorization: Bearer <Firebase ID token>`. */
export async function requireUser(request: Request): Promise<string> {
    const token = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!token) throw new ApiError(401, "UNAUTHENTICATED", "Log in first.");
    try {
        return (await getAuth().verifyIdToken(token)).uid;
    } catch {
        throw new ApiError(401, "UNAUTHENTICATED", "Your session expired. Log in again.");
    }
}

/**
 * Hosting's CDN puts the caller's address in Fastly-Client-IP.
 * ponytail: a direct call to the function's own URL can forge it, so per-address limits are a
 * speed bump; the global caps in auth.ts are the ceiling. App Check would close it.
 */
export function clientIp(request: Request): string {
    const header = request.headers["fastly-client-ip"] ?? request.headers["x-forwarded-for"];
    return (Array.isArray(header) ? header[0] : header)?.split(",")[0]?.trim() || request.ip || "unknown";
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

/** Throws if rateLimit has already used up this key's window, without counting this call. */
export async function checkLimit(key: string, limit: number, windowMs: number): Promise<void> {
    const snapshot = await limitDocument(key).get();
    const start = snapshot.get("windowStart") as number | undefined;
    if (start !== undefined && Date.now() - start < windowMs && (snapshot.get("count") as number) >= limit) {
        throw tooMany();
    }
}

const limitDocument = (key: string) =>
    getFirestore().collection("rateLimits").doc(createHash("sha256").update(key).digest("hex"));
const tooMany = () => new ApiError(429, "TOO_MANY_REQUESTS", "Too many attempts. Wait a while, then try again.");

export function readString(body: unknown, key: string, max: number, min = 1): string {
    const value = (body as Record<string, unknown> | undefined)?.[key];
    if (typeof value !== "string" || value.length < min || value.length > max) {
        throw badRequest(`${key} must be text of ${min} to ${max} characters.`);
    }
    return value;
}
