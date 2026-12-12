// What may be written, ported from the Firestore rules that guarded direct client writes.
// Each check returns a clean copy (only known keys) or throws.
import { badRequest } from "./http.js";

type Plain = Record<string, unknown>;

export const isPlain = (value: unknown): value is Plain =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const isInt = (value: unknown): value is number => Number.isSafeInteger(value);
const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

export const RECORD_ID = /^[A-Za-z0-9_-]{1,128}$/;

function onlyKeys(value: Plain, allowed: readonly string[], what: string): void {
    const extra = Object.keys(value).filter(key => !allowed.includes(key));
    if (extra.length > 0) throw badRequest(`${what} has unknown fields: ${extra.join(", ")}.`);
}

function clock(value: unknown): Plain {
    if (!isPlain(value)) throw badRequest("A sync clock is missing.");
    onlyKeys(value, ["counter", "deviceId", "timestamp"], "A sync clock");
    if (!isInt(value.counter) || !isText(value.deviceId, 128) || !isInt(value.timestamp)) {
        throw badRequest("A sync clock is malformed.");
    }
    return { counter: value.counter, deviceId: value.deviceId, timestamp: value.timestamp };
}

function blacklistValue(value: Plain): Plain {
    onlyKeys(value, ["addedAt", "url"], "A blacklist entry");
    if (!isInt(value.addedAt) || !isText(value.url, 2048)) throw badRequest("A blacklist entry is malformed.");
    return { addedAt: value.addedAt, url: value.url };
}

const SEARCH_KEYS = [
    "createdAt",
    "domainId",
    "filterParams",
    "id",
    "newListingCount",
    "notificationFrequency",
    "title",
    "updatedAt",
    "url",
] as const;

function savedSearchValue(value: Plain, id: string): Plain {
    onlyKeys(value, SEARCH_KEYS, "A saved search");
    const valid =
        value.id === id &&
        isInt(value.createdAt) &&
        isInt(value.updatedAt) &&
        isText(value.filterParams, 8000) &&
        isText(value.title, 500) &&
        isText(value.url, 8000) &&
        ["daily", "none", "weekly"].includes(value.notificationFrequency as string) &&
        (value.newListingCount === undefined || (isInt(value.newListingCount) && value.newListingCount >= 0)) &&
        (value.domainId === undefined || isText(value.domainId, 128));
    if (!valid) throw badRequest("A saved search is malformed.");
    return Object.fromEntries(SEARCH_KEYS.filter(key => value[key] !== undefined).map(key => [key, value[key]]));
}

export const COLLECTIONS = {
    blacklist: (value: Plain) => blacklistValue(value),
    savedSearches: (value: Plain, id: string) => savedSearchValue(value, id),
} as const;

export type CollectionName = keyof typeof COLLECTIONS;

export function syncRecord(value: unknown, name: CollectionName): Plain {
    if (!isPlain(value)) throw badRequest("A sync record is malformed.");
    onlyKeys(value, ["deleted", "id", "updated", "value"], "A sync record");
    if (typeof value.id !== "string" || !RECORD_ID.test(value.id) || !isPlain(value.value)) {
        throw badRequest("A sync record is malformed.");
    }
    return {
        id: value.id,
        updated: clock(value.updated),
        ...(value.deleted === undefined ? {} : { deleted: clock(value.deleted) }),
        value: COLLECTIONS[name](value.value, value.id),
    };
}

/** Settings are clocked fields; their values are the extension's own settings, kept as given. */
export function settingsFields(value: unknown): Plain {
    if (!isPlain(value)) throw badRequest("Settings must be an object.");
    if (JSON.stringify(value).length > 200_000) throw badRequest("Settings are too large.");
    for (const field of Object.values(value)) {
        if (!isPlain(field) || !("value" in field)) throw badRequest("A settings field is malformed.");
        clock(field.clock);
    }
    return value;
}
