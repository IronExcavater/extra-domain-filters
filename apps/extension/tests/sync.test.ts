import { describe, expect, it } from "vitest";

import { isDeleted, mergeClockedFields, mergeSyncRecord, type SyncRecord } from "../src/domain/sync/merge";
import { mergeSyncRecordMaps, normalizeSyncRecordState, normalizeSyncRecord } from "../src/domain/sync/records";

const clock = (timestamp: number, counter = 0, deviceId = "a") => ({ counter, deviceId, timestamp });
const record = (value: string, updated = clock(1), deleted?: ReturnType<typeof clock>): SyncRecord<string> => ({
    id: "1",
    value,
    updated,
    deleted,
});

describe("merging two devices", () => {
    it("keeps the later change to each setting", () => {
        const local = { theme: { clock: clock(2), value: "dark" }, only: { clock: clock(1), value: 1 } };
        const remote = { theme: { clock: clock(1), value: "light" }, other: { clock: clock(1), value: 2 } };
        expect(mergeClockedFields(local, remote)).toEqual({ ...remote, ...local });
    });

    it("gives the same answer on both devices", () => {
        const pairs: Array<[SyncRecord<string>, SyncRecord<string>]> = [
            [record("x", clock(1)), record("y", clock(2))],
            [record("x", clock(1, 1)), record("y", clock(1, 2))],
            [record("x", clock(1, 1, "a")), record("y", clock(1, 1, "b"))],
            [record("x", clock(1), clock(5)), record("y", clock(4))],
        ];
        for (const [one, other] of pairs) expect(mergeSyncRecord(one, other)).toBe(mergeSyncRecord(other, one));
    });

    it("keeps a delete unless a later edit brings the record back", () => {
        const deleted = record("x", clock(1), clock(2));
        expect(isDeleted(mergeSyncRecord(deleted, record("y", clock(1, 5))))).toBe(true);
        expect(isDeleted(mergeSyncRecord(deleted, record("y", clock(3))))).toBe(false);
    });

    it("keeps records that only one device has", () => {
        const merged = mergeSyncRecordMaps({ 1: record("x") }, { 2: { ...record("y"), id: "2" } });
        expect(Object.keys(merged)).toEqual(["1", "2"]);
    });
});

it("drops stored records that are damaged", () => {
    const text = (value: unknown) => (typeof value === "string" ? value : undefined);
    const state = normalizeSyncRecordState(
        { records: { good: record("x"), noClock: { id: "2", value: "y" }, junk: 7 }, lastSyncedAt: "soon" },
        value => normalizeSyncRecord(value, text),
    );
    expect(Object.keys(state.records)).toEqual(["1"]);
    expect(state.lastSyncedAt).toBeUndefined();
});
