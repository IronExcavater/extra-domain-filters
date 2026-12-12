import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { Request } from "firebase-functions/https";

import { ApiError, badRequest, rateLimit, readString, requireUser } from "./http.js";
import { COLLECTIONS, isPlain, RECORD_ID, settingsFields, syncRecord, type CollectionName } from "./validate.js";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const BATCH_SIZE = 400;
const MAX_RECORDS = 10_000;
const SHARE_LIFETIME_MS = 7 * DAY;
const TELEMETRY_RETENTION_MS = 30 * DAY;

const db = () => getFirestore();
const settingsDoc = (uid: string) => db().doc(`users/${uid}/settings/preferences`);

export async function readSettings(request: Request) {
    const snapshot = await settingsDoc(await requireUser(request)).get();
    return { fields: snapshot.exists ? (snapshot.get("fields") ?? {}) : {} };
}

export async function writeSettings(request: Request): Promise<void> {
    const uid = await requireUser(request);
    const fields = settingsFields((request.body as { fields?: unknown }).fields);
    await settingsDoc(uid).set({ fields, schemaVersion: 1, updatedAt: Date.now() });
}

export function collectionName(value: string): CollectionName {
    if (!(value in COLLECTIONS)) throw new ApiError(404, "NOT_FOUND", "No such sync collection.");
    return value as CollectionName;
}

export async function readRecords(request: Request, name: CollectionName) {
    const snapshots = await db()
        .collection(`users/${await requireUser(request)}/${name}`)
        .get();
    return { records: snapshots.docs.map(snapshot => snapshot.data()) };
}

export async function writeRecords(request: Request, name: CollectionName): Promise<void> {
    const uid = await requireUser(request);
    const input = (request.body as { records?: unknown }).records;
    if (!Array.isArray(input) || input.length > MAX_RECORDS) throw badRequest(`Send up to ${MAX_RECORDS} records.`);
    const records = input.map(record => syncRecord(record, name));
    const collection = db().collection(`users/${uid}/${name}`);
    for (let offset = 0; offset < records.length; offset += BATCH_SIZE) {
        const batch = db().batch();
        for (const record of records.slice(offset, offset + BATCH_SIZE)) {
            batch.set(collection.doc(record.id as string), record);
        }
        await batch.commit();
    }
}

export async function createShare(request: Request) {
    const uid = await requireUser(request);
    const params = readString(request.body, "params", 8000);
    await rateLimit(`share:${uid}`, 30, HOUR);
    const reference = db().collection("sharedSearches").doc();
    const createdAt = Date.now();
    const expiresAt = createdAt + SHARE_LIFETIME_MS;
    await reference.set({
        id: reference.id,
        ownerId: uid,
        params,
        schemaVersion: 1,
        createdAt: Timestamp.fromMillis(createdAt),
        expiresAt: Timestamp.fromMillis(expiresAt),
    });
    return { id: reference.id, params, createdAt, expiresAt };
}

/** Anyone with a share link may open it until it expires; no sign-in needed. */
export async function readShare(id: string) {
    const snapshot = RECORD_ID.test(id) ? await db().collection("sharedSearches").doc(id).get() : undefined;
    const expiresAt = (snapshot?.get("expiresAt") as Timestamp | undefined)?.toMillis();
    if (!snapshot?.exists || expiresAt === undefined || expiresAt <= Date.now()) {
        throw new ApiError(404, "NOT_FOUND", "This share link has expired.");
    }
    return {
        id,
        params: snapshot.get("params") as string,
        createdAt: (snapshot.get("createdAt") as Timestamp).toMillis(),
        expiresAt,
    };
}

export async function writeTelemetry(request: Request): Promise<void> {
    const uid = await requireUser(request);
    const deviceId = readString(request.body, "deviceId", 128);
    const events = (request.body as { events?: unknown }).events;
    if (!Array.isArray(events) || events.length > BATCH_SIZE) throw badRequest(`Send up to ${BATCH_SIZE} events.`);
    await rateLimit(`telemetry:${uid}`, 60, HOUR);

    const batch = db().batch();
    const latest = Date.now() + TELEMETRY_RETENTION_MS;
    for (const event of events) {
        if (
            !isPlain(event) ||
            typeof event.id !== "string" ||
            !RECORD_ID.test(event.id) ||
            !Number.isSafeInteger(event.createdAt) ||
            !isPlain(event.input) ||
            JSON.stringify(event.input).length > 4000
        ) {
            throw badRequest("A telemetry event is malformed.");
        }
        const createdAt = event.createdAt as number;
        batch.set(db().collection("telemetry").doc(event.id), {
            id: event.id,
            createdAt,
            deviceId,
            input: event.input,
            expiresAt: Timestamp.fromMillis(Math.min(createdAt + TELEMETRY_RETENTION_MS, latest)),
        });
    }
    await batch.commit();
}
