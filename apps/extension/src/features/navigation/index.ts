import { onBodyMutations } from "../../dom/bodyMutations";
import { markOwned } from "../../dom/ownership";
import { waitForHydration } from "../../dom/wait";
import type { PageContext } from "../../platform/router";
import {
    findNavigationMenus,
    findStickyNavigationBar,
    isInverseHeader,
    observeNavigationMenu,
} from "../../site-dom/navigation";

const boundMenus = new WeakMap<HTMLElement, AbortSignal>();
// Keyed by menu identity (its label), not element: Domain re-creates the trigger, chevron and
// sometimes the whole dropdown on open/close, which made every close look like a new menu.
const menuVisualStates = new Map<string, { chevron: SVGElement; open: boolean }>();

function setData(element: HTMLElement | SVGElement, key: string, value: string): void {
    if (element.dataset[key] !== value) element.dataset[key] = value;
}

export function enableNavigationChevronAnimation(context: PageContext): void {
    const syncCarrier = (carrier: HTMLElement): void => {
        const current = findNavigationMenus().find(binding => binding.carrier === carrier);
        if (!current) return;
        const open = current.isOpen();
        const previous = menuVisualStates.get(current.identity);
        setData(current.chevron, "edfNavigationChevron", "true");
        menuVisualStates.set(current.identity, { chevron: current.chevron, open });

        if (previous && previous.chevron !== current.chevron && previous.open !== open) {
            // A replacement chevron would first paint at its resting angle. Pin it to the old
            // angle for one frame, then release it so the transition runs to the new state.
            current.chevron.style.transition = "none";
            current.chevron.style.transform = `rotate(${previous.open ? 180 : 0}deg)`;
            requestAnimationFrame(() => {
                if (context.signal.aborted) return;
                current.chevron.style.removeProperty("transition");
                current.chevron.style.removeProperty("transform");
                setData(current.carrier, "edfNavigationOpen", String(open));
            });
            return;
        }
        setData(current.carrier, "edfNavigationOpen", String(open));
    };
    const bind = (): void => {
        for (const binding of findNavigationMenus()) {
            syncCarrier(binding.carrier);

            const existingSignal = boundMenus.get(binding.carrier);
            if (existingSignal && !existingSignal.aborted) continue;
            boundMenus.set(binding.carrier, context.signal);
            observeNavigationMenu(binding, () => syncCarrier(binding.carrier), context.signal);
            requestAnimationFrame(() => {
                if (!context.signal.aborted && binding.carrier.isConnected) {
                    setData(binding.carrier, "edfNavigationReady", "true");
                }
            });
            context.scope.add(() => {
                if (boundMenus.get(binding.carrier) === context.signal) {
                    boundMenus.delete(binding.carrier);
                }
                menuVisualStates.delete(binding.identity);
                delete binding.carrier.dataset.edfNavigationOpen;
                delete binding.carrier.dataset.edfNavigationReady;
                binding.carrier
                    .querySelectorAll<SVGElement>('[data-edf-navigation-chevron="true"]')
                    .forEach(chevron => delete chevron.dataset.edfNavigationChevron);
            });
        }
    };

    bind();
    onBodyMutations(bind, context.signal);
}

export function enableStickyHeader(context: PageContext): void {
    document.documentElement.dataset.edfStickyHeader = "true";
    let navigation: HTMLElement | undefined;
    let stickyHost: HTMLElement | undefined;
    let placeholder: HTMLSpanElement | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let layoutFrame: number | undefined;
    const secondaryBars = new Set<HTMLElement>();

    const clearSecondaryBars = (): void => {
        for (const bar of secondaryBars) delete bar.dataset.edfSecondaryStickyBar;
        secondaryBars.clear();
        delete document.documentElement.dataset.edfSecondarySticky;
    };
    const setSecondaryBars = (nextBars: Set<HTMLElement>): void => {
        for (const bar of secondaryBars) {
            if (!nextBars.has(bar)) delete bar.dataset.edfSecondaryStickyBar;
        }
        for (const bar of nextBars) {
            if (!secondaryBars.has(bar)) bar.dataset.edfSecondaryStickyBar = "true";
        }
        secondaryBars.clear();
        nextBars.forEach(bar => secondaryBars.add(bar));
        if (secondaryBars.size > 0) {
            if (document.documentElement.dataset.edfSecondarySticky !== "true") {
                document.documentElement.dataset.edfSecondarySticky = "true";
            }
        } else {
            delete document.documentElement.dataset.edfSecondarySticky;
        }
    };
    const findStickyAncestor = (element: Element): HTMLElement | undefined => {
        for (
            let candidate = element instanceof HTMLElement ? element : element.parentElement;
            candidate && candidate !== document.body;
            candidate = candidate.parentElement
        ) {
            if (candidate === stickyHost || candidate.closest('[data-edf-sticky-header-root="true"]')) {
                return undefined;
            }
            const position = getComputedStyle(candidate).position;
            if (position === "sticky" || position === "fixed") return candidate;
        }
        return undefined;
    };
    const syncLayout = (): void => {
        layoutFrame = undefined;
        if (!stickyHost) return;
        const height = Math.ceil(stickyHost.getBoundingClientRect().height);
        document.documentElement.style.setProperty("--edf-sticky-header-height", `${height}px`);
        if (placeholder && placeholder.style.height !== `${height}px`) placeholder.style.height = `${height}px`;

        const candidates = new Set<HTMLElement>();
        const agencyBar = document.querySelector<HTMLElement>('[data-testid="listing-details__agency-sticky-header"]');
        if (agencyBar) candidates.add(agencyBar);
        for (const seed of document.querySelectorAll<HTMLElement>('[role="tablist"], [data-testid*="sticky" i]')) {
            const bar = findStickyAncestor(seed);
            if (bar) candidates.add(bar);
        }
        const nextSecondaryBars = new Set<HTMLElement>();
        for (const bar of candidates) {
            const rect = bar.getBoundingClientRect();
            if (rect.width < Math.min(480, window.innerWidth * 0.55)) continue;
            nextSecondaryBars.add(bar);
        }
        setSecondaryBars(nextSecondaryBars);
    };
    const scheduleLayoutSync = (): void => {
        if (layoutFrame !== undefined) return;
        layoutFrame = requestAnimationFrame(syncLayout);
    };

    // Scrolled at all = stuck. Only styling (white bar, shadow) depends on it, never layout.
    const syncStuck = (): void => {
        if (!stickyHost || !navigation) return;
        const stuck = String(window.scrollY > 0);
        if (stickyHost.dataset.edfStuck === stuck) return;
        stickyHost.dataset.edfStuck = stuck;
        navigation.dataset.edfStuck = stuck;
    };

    const clear = (): void => {
        resizeObserver?.disconnect();
        placeholder?.remove();
        if (navigation) {
            delete navigation.dataset.edfStuck;
            delete navigation.dataset.edfStickyNavigation;
        }
        if (stickyHost) {
            delete stickyHost.dataset.edfStuck;
            delete stickyHost.dataset.edfStickyHeaderRoot;
            delete stickyHost.dataset.edfHeaderInverse;
        }
        resizeObserver = undefined;
        placeholder = undefined;
        navigation = undefined;
        stickyHost = undefined;
    };
    const reconcile = (): void => {
        const nextNavigation = findStickyNavigationBar();
        // Stick the outermost wrapper that holds only the header, so Domain's own centered
        // header keeps its max-width while the white bar and rule span the viewport. Older
        // templates without a full-width shell fall back to the semantic header.
        let nextHost: HTMLElement | undefined =
            nextNavigation?.closest<HTMLElement>('header[role="banner"]') ?? nextNavigation;
        const headerHeight = nextHost?.getBoundingClientRect().height ?? 0;
        const fullWidth = document.documentElement.clientWidth;
        for (let parent = nextHost?.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
            const rect = parent.getBoundingClientRect();
            if (rect.height > headerHeight + 8) break;
            nextHost = parent;
            if (rect.width >= fullWidth * 0.9) break;
        }
        if (!nextNavigation || !nextHost) return;
        if (nextNavigation === navigation && nextHost === stickyHost) {
            // The logo can render after binding. Only ever set: our stuck styles recolour it.
            if (!nextHost.dataset.edfHeaderInverse && isInverseHeader(nextHost)) {
                nextHost.dataset.edfHeaderInverse = "true";
            }
            return;
        }

        clear();
        navigation = nextNavigation;
        stickyHost = nextHost;
        // The header is fixed from the start and a same-height placeholder keeps its place in
        // flow. Becoming "stuck" then changes nothing about layout, so the page (and its
        // scrollbar) never jumps the way switching sticky → fixed mid-scroll did.
        const style = getComputedStyle(nextHost);
        const height = Math.ceil(
            nextHost.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom),
        );
        placeholder = markOwned(document.createElement("span"), "sticky-placeholder");
        placeholder.ariaHidden = "true";
        placeholder.style.cssText = `display:block;height:${height}px;margin:0;pointer-events:none;`;
        stickyHost.before(placeholder);
        navigation.dataset.edfStickyNavigation = "true";
        stickyHost.dataset.edfStickyHeaderRoot = "true";
        if (isInverseHeader(stickyHost)) stickyHost.dataset.edfHeaderInverse = "true";
        syncStuck();
        resizeObserver = new ResizeObserver(scheduleLayoutSync);
        resizeObserver.observe(stickyHost);
        scheduleLayoutSync();
    };

    // The placeholder goes into Domain's server-rendered header markup; adding it before React
    // hydrates makes React adopt it. At the top of the page the switch is invisible anyway.
    let hydrated = false;
    void waitForHydration(context.signal).then(
        () => {
            hydrated = true;
            reconcile();
        },
        () => undefined,
    );
    onBodyMutations(() => {
        if (!hydrated) return;
        reconcile();
        scheduleLayoutSync();
    }, context.signal);
    window.addEventListener("resize", scheduleLayoutSync, { passive: true, signal: context.signal });
    window.addEventListener("scroll", syncStuck, { passive: true, signal: context.signal });
    context.scope.add(() => {
        clear();
        clearSecondaryBars();
        if (layoutFrame !== undefined) cancelAnimationFrame(layoutFrame);
        document.documentElement.style.removeProperty("--edf-sticky-header-height");
        delete document.documentElement.dataset.edfStickyHeader;
    });
}
