import { browser } from "wxt/browser";
import { waitForElement } from "../dom/wait";
import { trackTelemetry } from "../domain/telemetry/client";
import { getSavedSearches } from "../domain/searches/savedSearches";
import { bindAccountMenuTrigger } from "../features/account";
import { enableNavigationChevronAnimation } from "../features/navigation";
import { createLifecycleScope } from "../platform/lifecycle";
import { createLogger } from "../platform/logging";
import { createRouter } from "../platform/router";
import { onStorageChange } from "../platform/storage";
import type { DomainPageResult } from "../site-dom/action";
import { domainAlertBridge, isDomainAlertApplyMessage } from "../site-dom/alerts";
import {
    findDomainSavedSearchAlertTrigger,
    findDomainSavedSearchEntry,
    isDomainSavedSearchRemoveMessage,
    isDomainSavedSearchSyncMessage,
    removeDomainSavedSearch,
    syncDomainSavedSearches,
} from "../site-dom/savedSearches";
import { getSettings, type Settings } from "../state/settings";
import { routes } from "./routes";

const logger = createLogger("Extra Domain Filters");
const router = createRouter(routes, logger);
const appScope = createLifecycleScope(undefined, "content-script");

browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (
        !isDomainAlertApplyMessage(message) &&
        !isDomainSavedSearchRemoveMessage(message) &&
        !isDomainSavedSearchSyncMessage(message)
    )
        return false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    const operation: Promise<DomainPageResult> = isDomainAlertApplyMessage(message)
        ? waitForElement(
              () =>
                  message.domainId
                      ? findDomainSavedSearchAlertTrigger(message.domainId)
                      : (document.querySelector<HTMLButtonElement>('button[name="property-alert"]') ?? undefined),
              controller.signal,
              {
                  timeoutMessage: "Domain's alert control is unavailable.",
                  timeoutMs: 10_000,
              },
          ).then(trigger =>
              domainAlertBridge.apply({
                  frequency: message.frequency,
                  signal: controller.signal,
                  trigger,
              }),
          )
        : isDomainSavedSearchRemoveMessage(message)
          ? waitForElement(() => findDomainSavedSearchEntry(message.domainId), controller.signal, {
                timeoutMessage: "Domain's saved search entry is unavailable.",
                timeoutMs: 10_000,
            }).then(async () => {
                await removeDomainSavedSearch(message.domainId, {
                    confirmAutomatically: true,
                    signal: controller.signal,
                });
                return { ok: true };
            })
          : waitForElement(
                () => document.querySelector<HTMLElement>("#savedSearches") ?? undefined,
                controller.signal,
                { timeoutMessage: "Domain's saved searches are unavailable.", timeoutMs: 10_000 },
            ).then(async () => {
                const searches = await syncDomainSavedSearches(await getSavedSearches());
                return { count: searches.length, ok: true };
            });
    void operation
        .then(sendResponse)
        .catch(error =>
            sendResponse({
                message: error instanceof Error ? error.message : "Could not update the Domain alert.",
                ok: false,
                reason: "unavailable",
            } satisfies DomainPageResult),
        )
        .finally(() => window.clearTimeout(timeout));
    return true;
});

console.info("[Extra Domain Filters] Content script bootstrap loaded");
logger.info("Content script loaded");
void trackTelemetry({
    name: "extension_started",
    version: browser.runtime.getManifest().version,
}).catch(error => logger.warn("Failed to track extension startup", error));

void (async () => {
    const [settings] = await Promise.all([
        getSettings(),
        waitForElement(() => document.body ?? undefined, appScope.signal, {
            root: document,
            timeoutMessage: "The page body was not created in time.",
            timeoutMs: 15_000,
        }),
    ]);
    if (!settings.flags.enableExtension || appScope.disposed) return;

    router.start(error => {
        logger.error("Unhandled routing error", error);
    });
    appScope.add(() => router.stop());
    enableNavigationChevronAnimation({
        get url() {
            return new URL(window.location.href);
        },
        signal: appScope.signal,
        scope: appScope,
        logger: logger.child("navigation"),
    });
    if (settings.flags.enableBlacklist) {
        const accountScope = appScope.child("account-menu");
        bindAccountMenuTrigger({
            get url() {
                return new URL(window.location.href);
            },
            signal: accountScope.signal,
            scope: accountScope,
            logger: logger.child("account"),
        });
    }
})().catch(error => logger.warn("Failed to start content script", error));

appScope.add(
    onStorageChange<Settings>("settings", (next, previous) => {
        if (!next || !previous || next.flags.enableExtension === previous.flags.enableExtension) return;
        document.documentElement.dataset.edfExtensionReload = "true";
        window.location.reload();
    }),
);

window.addEventListener("pagehide", () => appScope.dispose(), { once: true });
