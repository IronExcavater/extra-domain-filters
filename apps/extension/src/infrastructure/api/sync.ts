import type { SyncRecord } from "../../domain/sync/merge";
import { api } from "./client";

type CollectionName = "blacklist" | "savedSearches";

export async function readSyncCollection<T>(
    name: CollectionName,
    normalize: (value: unknown) => SyncRecord<T> | undefined,
): Promise<Record<string, SyncRecord<T>>> {
    const { records } = await api<{ records: unknown[] }>("GET", `/sync/${name}`);
    const result: Record<string, SyncRecord<T>> = {};
    for (const value of records) {
        const record = normalize(value);
        if (record) result[record.id] = record;
    }
    return result;
}

export async function writeSyncCollection<T>(
    name: CollectionName,
    records: Record<string, SyncRecord<T>>,
): Promise<void> {
    await api("PUT", `/sync/${name}`, { records: Object.values(records) });
}
