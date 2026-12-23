import PQueue from "p-queue";

import { getDeviceId } from "../domain/sync/device";
import type { TelemetryEvent, TelemetryEventInput } from "../domain/telemetry/model";
import { api, isSignedIn, onSignedIn } from "../infrastructure/api/client";
import { canShareUsage } from "../platform/dataConsent";
import { createStorageRepository } from "../platform/repository";
import { onStorageChange } from "../platform/storage";
import { getSettings, type Settings } from "../state/settings";

const MAX_QUEUED_EVENTS = 250;
// The API takes up to 400 events a call.
const BATCH_SIZE = 400;
const telemetryRepository = createStorageRepository<TelemetryEvent[]>({
    key: "telemetryQueue",
    version: 1,
    createDefault: () => [],
    normalize: value => (Array.isArray(value) ? (value as TelemetryEvent[]) : []),
});

const flushQueue = new PQueue({ concurrency: 1 });

function isEnabled(event: TelemetryEventInput, settings: Settings): boolean {
    return event.name === "diagnostic" ? settings.telemetry.diagnosticsEnabled : settings.telemetry.analyticsEnabled;
}

export async function trackTelemetry(event: TelemetryEventInput): Promise<void> {
    const settings = await getSettings();
    if (!isEnabled(event, settings)) return;

    await telemetryRepository.update(events =>
        [...events, { id: crypto.randomUUID(), createdAt: Date.now(), input: event }].slice(-MAX_QUEUED_EVENTS),
    );
    await requestTelemetryFlush();
}

async function flush(): Promise<void> {
    const [signedIn, settings, events] = await Promise.all([isSignedIn(), getSettings(), telemetryRepository.get()]);
    if (!signedIn || events.length === 0 || !(await canShareUsage())) return;

    const allowed = events.filter(event => isEnabled(event.input, settings));
    if (allowed.length === 0) {
        await telemetryRepository.clear();
        return;
    }

    const deviceId = await getDeviceId();
    for (let offset = 0; offset < allowed.length; offset += BATCH_SIZE) {
        await api("POST", "/telemetry", { deviceId, events: allowed.slice(offset, offset + BATCH_SIZE) });
    }

    const uploaded = new Set(allowed.map(event => event.id));
    await telemetryRepository.update(events => events.filter(event => !uploaded.has(event.id)));
}

function requestTelemetryFlush(): Promise<void> {
    return flushQueue.add(() => flush());
}

export function startTelemetry(): void {
    onStorageChange<Settings>("settings", next => {
        if (!next) return;
        if (!next.telemetry.analyticsEnabled && !next.telemetry.diagnosticsEnabled) {
            void telemetryRepository.clear();
        }
    });

    onSignedIn(() => void requestTelemetryFlush());
}
