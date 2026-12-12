import PQueue from "p-queue";

import { nextLogicalClock, observeLogicalClocks } from "../domain/sync/device";
import { mergeClockedFields, normalizeLogicalClock, type ClockedFields } from "../domain/sync/merge";
import { clockSettings, materializeSettings, recordSettingsChanges } from "../domain/sync/settings";
import { api, isSignedIn, onSignedIn } from "../infrastructure/api/client";
import { createLogger } from "../platform/logging";
import { createStorageRepository } from "../platform/repository";
import { onStorageChange } from "../platform/storage";
import { DEFAULT_SETTINGS, getSettings, setSettings, type Settings } from "../state/settings";
import { isPlainObject } from "../utils/types";

interface SettingsSyncState {
    fields: ClockedFields;
    lastSyncedAt?: number;
}

const syncRepository = createStorageRepository<SettingsSyncState>({
    key: "settingsSync",
    version: 1,
    createDefault: () => ({ fields: {} }),
    normalize: value => {
        if (!isPlainObject(value)) return { fields: {} };
        return {
            fields: normalizeRemoteFields(value.fields),
            lastSyncedAt: typeof value.lastSyncedAt === "number" ? value.lastSyncedAt : undefined,
        };
    },
});

const logger = createLogger("Settings Sync");
let ignoredSettings = "";
const syncQueue = new PQueue({ concurrency: 1 });

function fingerprint(settings: Settings): string {
    return JSON.stringify(settings);
}

function normalizeRemoteFields(value: unknown): ClockedFields {
    if (!isPlainObject(value)) return {};
    const fields: ClockedFields = {};
    for (const [key, candidate] of Object.entries(value)) {
        if (!isPlainObject(candidate)) continue;
        const clock = normalizeLogicalClock(candidate.clock);
        if (clock) fields[key] = { clock, value: candidate.value };
    }
    return fields;
}

async function recordLocalChange(next: Settings, previous: Settings): Promise<void> {
    await syncRepository.update(async state => ({
        ...state,
        fields: recordSettingsChanges(state.fields, previous, next, await nextLogicalClock()),
    }));
}

async function synchronize(): Promise<void> {
    const settings = await getSettings();
    if (!(await isSignedIn()) || !settings.sync.enabled) return;

    let local = await syncRepository.get();
    if (Object.keys(local.fields).length === 0) {
        local = {
            fields: clockSettings(settings, await nextLogicalClock()),
        };
    }

    const remote = normalizeRemoteFields((await api<{ fields: unknown }>("GET", "/sync/settings")).fields);
    await observeLogicalClocks(Object.values(remote).map(field => field.clock));
    const merged = mergeClockedFields(local.fields, remote);
    const resolved = materializeSettings(merged, settings);

    if (fingerprint(resolved) !== fingerprint(settings)) {
        ignoredSettings = fingerprint(resolved);
        await setSettings(resolved);
    }

    await api("PUT", "/sync/settings", { fields: merged });
    await syncRepository.set({ fields: merged, lastSyncedAt: Date.now() });
}

function requestSettingsSync(): Promise<void> {
    return syncQueue.add(() => synchronize());
}

export function startSettingsSync(): void {
    onStorageChange<Settings>("settings", (next, previous) => {
        if (!next) return;
        if (ignoredSettings && fingerprint(next) === ignoredSettings) {
            ignoredSettings = "";
            return;
        }

        void recordLocalChange(next, previous ?? DEFAULT_SETTINGS)
            .then(requestSettingsSync)
            .catch(error => logger.warn("Settings sync failed", error));
    });

    onSignedIn(() => void requestSettingsSync());
}
