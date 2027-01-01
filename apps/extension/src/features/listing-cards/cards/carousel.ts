import { type ExclusionReason, type ListingSnapshot } from "../../../domain/matching";
import { PageContext } from "../../../platform/router";
import { createSvgIcon } from "../../../ui/elements";
import { getActivePopoverAnchor } from "../../../ui/popover";
import { attachTooltip, setTooltipText } from "../../../ui/tooltip";
import { createBlacklistAction, setBlacklistActionState } from "../actions/blacklistAction";
import { ensureProfileAction } from "../actions/profileAction";
import { toggleBundleBlacklist } from "../blacklist/bundle";
import { toggleBlacklist } from "../blacklist/toggle";
import { getExclusionRow, setHiddenRowState } from "../exclusion/row";
import { reveal } from "../exclusion/reveal";
import { removeBlacklistUrls } from "../../../domain/blacklist/store";
import {
    CAROUSEL_CHILD_SELECTOR,
    findListingAnchor,
    getChildListingUrl,
    getListingSnapshot,
    TOPSPOT_CAROUSEL_SELECTOR,
} from "../dom/card";

export interface CarouselListingDecision {
    exclusionReason: ExclusionReason;
    snapshot: ListingSnapshot;
    url: string;
}

/** Slick keeps sliding the track; a hold puts its transform back while the carousel should
 * stand still. */
interface CarouselHold {
    observer: MutationObserver;
    /** Paused with its Pause button. */
    paused: boolean;
    track: HTMLElement;
    transform: string;
}

interface CarouselActionHostState {
    host: HTMLElement;
    observer: MutationObserver;
    stop(): void;
}

interface CarouselHydrationState {
    frame: number | undefined;
    memberCount: number;
    observer: MutationObserver;
    options: { enableBlacklist: boolean; enablePause: boolean };
}

// This targets the Slick carousel library's own DOM structure (.slick-track, .slick-slide,
// .slick-current) and English-language aria-label text ("Previous"/"Next" property), since
// Domain doesn't expose a stable data-testid for carousel navigation. If Domain swaps carousel
// libraries, changes button copy, or serves a non-English locale, this feature silently stops
// working rather than erroring — there's no reliable way to detect that from here.
const carouselHolds = new Map<HTMLElement, CarouselHold>();
const carouselActionHosts = new Map<HTMLElement, CarouselActionHostState>();
const carouselHydrationObservers = new Map<HTMLElement, CarouselHydrationState>();
const slideVisibility = new Map<HTMLElement, IntersectionObserver>();

/**
 * Slides that aren't on screen can't be reached by keyboard (or read out): they're inert. What
 * counts is what's showing in the carousel's frame, not Slick's "active" class, which moves on
 * while the carousel is held still.
 */
function syncSlideVisibility(carouselCard: HTMLElement, signal: AbortSignal): void {
    const frame = carouselCard.querySelector<HTMLElement>(".slick-list");
    if (!frame) return;
    let observer = slideVisibility.get(carouselCard);
    if (observer?.root !== frame) {
        observer?.disconnect();
        const created = new IntersectionObserver(
            entries => {
                for (const entry of entries) (entry.target as HTMLElement).inert = entry.intersectionRatio < 0.5;
            },
            { root: frame, threshold: 0.5 },
        );
        observer = created;
        slideVisibility.set(carouselCard, created);
        signal.addEventListener(
            "abort",
            () => {
                created.disconnect();
                if (slideVisibility.get(carouselCard) === created) slideVisibility.delete(carouselCard);
            },
            { once: true },
        );
    }
    // Observing a slide twice does nothing; new slides (Domain re-renders them) are picked up.
    for (const slide of findSlickSlides(carouselCard)) observer.observe(slide);
}

function removeCarouselActionHost(carouselCard: HTMLElement): void {
    const state = carouselActionHosts.get(carouselCard);
    if (!state) return;

    state.stop();
    state.host.remove();
    carouselActionHosts.delete(carouselCard);
}

function removeCarouselHydrationObserver(carouselCard: HTMLElement): void {
    const state = carouselHydrationObservers.get(carouselCard);
    if (!state) return;

    state.observer.disconnect();
    if (state.frame !== undefined) cancelAnimationFrame(state.frame);
    carouselHydrationObservers.delete(carouselCard);
}

export function disposeDetachedCarouselControls(): void {
    for (const carouselCard of frozenTracks.keys()) {
        if (!carouselCard.isConnected) freezeCarousel(carouselCard, false);
    }
    for (const [carouselCard, state] of carouselHolds) {
        if (carouselCard.isConnected) continue;

        state.observer.disconnect();
        carouselHolds.delete(carouselCard);
    }

    for (const carouselCard of carouselActionHosts.keys()) {
        if (carouselCard.isConnected) continue;
        removeCarouselActionHost(carouselCard);
    }
    for (const carouselCard of carouselHydrationObservers.keys()) {
        if (carouselCard.isConnected) continue;
        removeCarouselHydrationObserver(carouselCard);
    }
    for (const [carouselCard, observer] of slideVisibility) {
        if (carouselCard.isConnected) continue;
        observer.disconnect();
        slideVisibility.delete(carouselCard);
    }
}

export function disposeCarouselControls(): void {
    for (const observer of frozenTracks.values()) observer.disconnect();
    frozenTracks.clear();
    for (const state of carouselHolds.values()) state.observer.disconnect();
    carouselHolds.clear();
    for (const carouselCard of carouselActionHosts.keys()) removeCarouselActionHost(carouselCard);
    for (const carouselCard of carouselHydrationObservers.keys()) {
        removeCarouselHydrationObserver(carouselCard);
    }
    for (const observer of slideVisibility.values()) observer.disconnect();
    slideVisibility.clear();
}

function renderPauseIcon(icon: SVGElement, paused: boolean): void {
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.replaceChildren();
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("fill", "currentColor");
    path.setAttribute("d", paused ? "M8 5v14l11-7z" : "M7 5h4v14H7zm6 0h4v14h-4z");
    icon.append(path);
}

function setPauseIcon(button: HTMLButtonElement, paused: boolean): void {
    const icon = button.querySelector<SVGSVGElement>("svg");
    if (!icon) return;

    renderPauseIcon(icon, paused);
    button.dataset.paused = String(paused);
}

function createPauseButton(signal: AbortSignal): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "edf-featured-carousel-action";
    button.ariaLabel = "Pause featured carousel";
    button.append(createSvgIcon(icon => renderPauseIcon(icon, false)));
    attachTooltip(button, "Pause featured carousel", { signal });
    return button;
}

/** Someone is using the card: the pointer is on it, focus is in it, or a menu opened from it
 * (they open over the page, outside the card) is still open. */
function isCarouselInUse(carouselCard: HTMLElement): boolean {
    const anchor = getActivePopoverAnchor();
    return carouselCard.matches(":hover, :focus-within") || (anchor !== undefined && carouselCard.contains(anchor));
}

/** Holds the featured carousel still while it's paused or in use; it moves on by itself again after. */
function ensureCarouselHold(carouselCard: HTMLElement, signal: AbortSignal): CarouselHold | undefined {
    const track = carouselCard.querySelector<HTMLElement>(".slick-track");
    const existing = carouselHolds.get(carouselCard);
    if (!track || existing?.track === track) return existing;
    existing?.observer.disconnect();

    const state: CarouselHold = {
        observer: new MutationObserver(() => {
            if (!state.paused && !isCarouselInUse(carouselCard)) {
                state.transform = track.style.transform;
                return;
            }
            if (track.style.transform !== state.transform) track.style.transform = state.transform;
        }),
        paused: existing?.paused ?? false,
        track,
        transform: track.style.transform,
    };
    carouselHolds.set(carouselCard, state);
    state.observer.observe(track, { attributes: true, attributeFilter: ["style"] });
    signal.addEventListener(
        "abort",
        () => {
            state.observer.disconnect();
            if (carouselHolds.get(carouselCard) === state) carouselHolds.delete(carouselCard);
        },
        { once: true },
    );
    return state;
}

function bindCarouselPauseControl(
    carouselCard: HTMLElement,
    controls: HTMLElement,
    memberCount: number,
    signal: AbortSignal,
): void {
    const existing = controls.querySelector<HTMLButtonElement>('[data-testid="listing-card-carousel-pause"]');
    const button = existing ?? createPauseButton(signal);
    const hold = ensureCarouselHold(carouselCard, signal);

    button.dataset.testid = "listing-card-carousel-pause";
    button.hidden = memberCount <= 1 || !hold;
    if (!existing) controls.append(button);
    if (existing || !hold) return;

    setPauseIcon(button, hold.paused);
    button.addEventListener(
        "click",
        event => {
            event.preventDefault();
            event.stopPropagation();
            const state = carouselHolds.get(carouselCard);
            if (!state) return;
            state.paused = !state.paused;
            if (!state.paused) state.transform = state.track.style.transform;
            setPauseIcon(button, state.paused);
            const label = state.paused ? "Play featured carousel" : "Pause featured carousel";
            button.ariaLabel = label;
            setTooltipText(button, label);
        },
        { signal },
    );
}

function removeCarouselPauseControl(carouselCard: HTMLElement, controls: HTMLElement): void {
    controls.querySelector('[data-testid="listing-card-carousel-pause"]')?.remove();
    const state = carouselHolds.get(carouselCard);
    if (state) state.paused = false;
}

function findChildSlides(carouselCard: HTMLElement): HTMLElement[] {
    return [...carouselCard.querySelectorAll<HTMLElement>(CAROUSEL_CHILD_SELECTOR)];
}

function findSlickSlides(carouselCard: HTMLElement): HTMLElement[] {
    return [...carouselCard.querySelectorAll<HTMLElement>(".slick-slide")];
}

function getSlickSlideUrl(slide: HTMLElement): string | undefined {
    const anchor = findListingAnchor(slide);
    return anchor ? new URL(anchor.href, window.location.origin).href : undefined;
}

const PROPERTY_BUTTON_SELECTOR =
    ':scope > [data-testid="listing-card-blacklist"]:is([data-blacklist-scope="carousel-child"], [data-blacklist-scope="featured-single"])';

function getButtonSlide(carouselCard: HTMLElement, button: Element): HTMLElement {
    // A single featured listing is often rendered without Slick, so the card is the "slide".
    return button.closest<HTMLElement>(".slick-slide") ?? carouselCard;
}

function findCarouselShortlistButtons(carouselCard: HTMLElement): HTMLButtonElement[] {
    return [...carouselCard.querySelectorAll<HTMLButtonElement>('[data-testid^="listing-card-shortlist"]')].filter(
        button => findListingAnchor(getButtonSlide(carouselCard, button)) !== undefined,
    );
}

function countBoundCarouselPropertyButtons(carouselCard: HTMLElement): number {
    return findCarouselShortlistButtons(carouselCard).filter(button =>
        button.parentElement?.querySelector(PROPERTY_BUTTON_SELECTOR),
    ).length;
}

function bindCarouselPropertyButtons(
    carouselCard: HTMLElement,
    context: PageContext,
    enabled: boolean,
    single: boolean,
): void {
    if (!enabled) {
        carouselCard
            .querySelectorAll(
                '[data-testid="listing-card-blacklist"]:is([data-blacklist-scope="carousel-child"], [data-blacklist-scope="featured-single"])',
            )
            .forEach(button => button.remove());
        return;
    }

    // One featured listing behaves like a normal card (its own action, whole-card hiding);
    // several are children of the carousel, which owns hiding and the header action.
    const scope = single ? "featured-single" : "carousel-child";
    for (const shortlistButton of findCarouselShortlistButtons(carouselCard)) {
        const host = shortlistButton.parentElement;
        const slide = getButtonSlide(carouselCard, shortlistButton);
        const url = getSlickSlideUrl(slide);
        if (!host || !url) continue;
        const existing = host.querySelector<HTMLButtonElement>(PROPERTY_BUTTON_SELECTOR);
        if (existing) {
            if (existing.dataset.blacklistScope !== scope) existing.dataset.blacklistScope = scope;
            continue;
        }

        const button = createBlacklistAction({
            active: false,
            appearance: "card",
            onToggle: action => toggleBlacklist(slide, url, context, shortlistButton, action),
            signal: context.signal,
        });
        button.classList.add("edf-featured-property-blacklist-button");
        button.dataset.blacklistScope = scope;
        host.classList.add("edf-listing-card-button-container");
        shortlistButton.after(button);
    }
}

function findCarouselListingAnchors(carouselCard: HTMLElement, unique = true): HTMLAnchorElement[] {
    const seen = new Set<string>();
    const primarySlideAnchors = [...carouselCard.querySelectorAll<HTMLElement>(".slick-slide:not(.slick-cloned)")]
        .map(findListingAnchor)
        .filter((anchor): anchor is HTMLAnchorElement => anchor !== undefined);
    const candidates =
        primarySlideAnchors.length > 0
            ? primarySlideAnchors
            : [...carouselCard.querySelectorAll<HTMLAnchorElement>("a[href]")];

    return candidates.filter(anchor => {
        if (anchor.matches('[data-testid="listing-card-view-more"]')) return false;

        const url = new URL(anchor.href, window.location.origin).href;
        if (unique && seen.has(url)) return false;

        seen.add(url);
        return true;
    });
}

function getAnchorListingElement(anchor: HTMLAnchorElement): HTMLElement {
    return (
        anchor.closest<HTMLElement>(
            `${CAROUSEL_CHILD_SELECTOR}, [data-testid="listing-card-container"], .slick-slide`,
        ) ?? anchor
    );
}

function syncCarouselControlForeground(host: HTMLElement, nativeControls: HTMLElement): void {
    // Mirror the sibling stepper's foreground so light/dark agency headers both work.
    const foreground = [...nativeControls.querySelectorAll<HTMLElement>("button")].find(
        control => !host.contains(control) && control.getClientRects().length > 0,
    );
    if (!foreground) return;
    const color = getComputedStyle(foreground).color;
    if (host.style.getPropertyValue("--edf-featured-fg") !== color) {
        host.style.setProperty("--edf-featured-fg", color);
    }
}

function mountCarouselActionHost(
    carouselCard: HTMLElement,
    host: HTMLElement,
    nativeControls: HTMLElement | undefined,
): void {
    // Keep the controls in the carousel's own layout. A body-level fixed portal followed the
    // viewport rather than the card and drifted whenever Domain made its search toolbar sticky.
    // Domain may replace this row during a slide reconciliation; the action-host observer mounts
    // the same node back into the new row without viewport-coordinate bookkeeping.
    if (!nativeControls) {
        if (host.parentElement !== carouselCard) carouselCard.append(host);
        host.hidden = true;
        return;
    }

    host.hidden = false;
    if (host.parentElement !== nativeControls || host !== nativeControls.firstElementChild) {
        nativeControls.prepend(host);
    }
    syncCarouselControlForeground(host, nativeControls);
}

function getCarouselActionHost(carouselCard: HTMLElement, signal: AbortSignal): HTMLElement {
    let state = carouselActionHosts.get(carouselCard);
    if (!state?.host.isConnected) {
        state?.stop();
        const host = document.createElement("div");
        host.className = "edf-featured-controls";
        host.dataset.testid = "listing-card-featured-controls";
        let frame: number | undefined;
        let settleTimer: number | undefined;
        const syncMount = (): void => {
            if (signal.aborted || !carouselCard.isConnected) {
                removeCarouselActionHost(carouselCard);
                return;
            }
            const previous = carouselCard.querySelector<HTMLButtonElement>(
                'button[aria-label="Previous property"], button[aria-label="Previous"]',
            );
            mountCarouselActionHost(carouselCard, host, previous?.parentElement ?? undefined);
        };
        const remount = (): void => {
            if (frame === undefined) {
                frame = requestAnimationFrame(() => {
                    frame = undefined;
                    syncMount();
                });
            }
            if (settleTimer !== undefined) window.clearTimeout(settleTimer);
            // Domain transitions the stepper foreground when the card changes theme. Re-sample
            // after that transition so an intermediate grey never becomes the persistent mode.
            settleTimer = window.setTimeout(() => {
                settleTimer = undefined;
                syncMount();
            }, 240);
        };
        const observer = new MutationObserver(remount);
        const stop = (): void => {
            observer.disconnect();
            if (frame !== undefined) cancelAnimationFrame(frame);
            if (settleTimer !== undefined) window.clearTimeout(settleTimer);
        };
        state = {
            host,
            observer,
            stop,
        };
        signal.addEventListener(
            "abort",
            () => {
                if (carouselActionHosts.get(carouselCard)?.host === host) {
                    removeCarouselActionHost(carouselCard);
                }
            },
            { once: true },
        );
        carouselActionHosts.set(carouselCard, state);
        observer.observe(carouselCard, {
            attributeFilter: ["aria-hidden", "class"],
            attributes: true,
            childList: true,
            subtree: true,
        });
        const previous = carouselCard.querySelector<HTMLButtonElement>(
            'button[aria-label="Previous property"], button[aria-label="Previous"]',
        );
        mountCarouselActionHost(carouselCard, host, previous?.parentElement ?? undefined);
    }
    const host = state.host;
    const previous = carouselCard.querySelector<HTMLButtonElement>(
        'button[aria-label="Previous property"], button[aria-label="Previous"]',
    );
    mountCarouselActionHost(carouselCard, host, previous?.parentElement ?? undefined);
    return host;
}

export function getCarouselMembers(carouselCard: HTMLElement): { url: string; snapshot: ListingSnapshot }[] {
    const childMembers = findChildSlides(carouselCard)
        .map(slide => {
            const url = getChildListingUrl(slide);
            return url
                ? { url, snapshot: getListingSnapshot(slide, url, { brandingFallback: carouselCard }) }
                : undefined;
        })
        .filter((entry): entry is { url: string; snapshot: ListingSnapshot } => entry !== undefined);

    const members =
        childMembers.length > 0
            ? childMembers
            : findCarouselListingAnchors(carouselCard).map(anchor => {
                  const url = new URL(anchor.href, window.location.origin).href;

                  return {
                      url,
                      snapshot: getListingSnapshot(getAnchorListingElement(anchor), url, {
                          brandingFallback: carouselCard,
                      }),
                  };
              });
    const seen = new Set<string>();

    return members.filter(({ url }) => {
        const normalized = url.replace(/\/+$/, "");
        if (seen.has(normalized)) return false;
        seen.add(normalized);
        return true;
    });
}

function observeCarouselHydration(
    carouselCard: HTMLElement,
    memberCount: number,
    context: PageContext,
    options: { enableBlacklist: boolean; enablePause: boolean },
): void {
    const existing = carouselHydrationObservers.get(carouselCard);
    if (existing) {
        existing.memberCount = memberCount;
        existing.options = options;
        return;
    }

    const state: CarouselHydrationState = {
        frame: undefined,
        memberCount,
        options,
        observer: new MutationObserver(() => {
            if (state.frame !== undefined) return;
            state.frame = requestAnimationFrame(() => {
                state.frame = undefined;
                if (!carouselCard.isConnected || context.signal.aborted) {
                    removeCarouselHydrationObserver(carouselCard);
                    return;
                }
                if (state.memberCount > 1) syncSlideVisibility(carouselCard, context.signal);

                const members = getCarouselMembers(carouselCard);
                const nextMemberCount = members.length;
                // Slides Domain draws later (and the clones Slick makes) get their agency/agent
                // bin here: page-wide passes skip the carousel's constant re-rendering.
                if (nextMemberCount > 1) {
                    bindCarouselProfileActions(
                        carouselCard,
                        members.map(member => ({ ...member, exclusionReason: "none" })),
                    );
                }
                const nativePropertyActions = findCarouselShortlistButtons(carouselCard).length;
                const boundPropertyActions = countBoundCarouselPropertyButtons(carouselCard);
                const host = carouselActionHosts.get(carouselCard)?.host;
                const needsAggregate =
                    state.options.enableBlacklist &&
                    nextMemberCount > 1 &&
                    !host?.querySelector(".edf-featured-blacklist-button");
                const pause = host?.querySelector<HTMLElement>('[data-testid="listing-card-carousel-pause"]');
                const needsPause =
                    state.options.enablePause &&
                    nextMemberCount > 1 &&
                    (!pause || (pause.hidden && carouselCard.querySelector(".slick-track") !== null));
                const needsPropertyActions =
                    state.options.enableBlacklist && boundPropertyActions !== nativePropertyActions;
                if (nextMemberCount === state.memberCount && !needsAggregate && !needsPause && !needsPropertyActions)
                    return;
                state.memberCount = nextMemberCount;
                bindCarouselCard(carouselCard, context, state.options);
            });
        }),
    };
    carouselHydrationObservers.set(carouselCard, state);
    state.observer.observe(carouselCard, {
        attributeFilter: ["aria-label", "class"],
        attributes: true,
        childList: true,
        subtree: true,
    });
    context.signal.addEventListener("abort", () => removeCarouselHydrationObserver(carouselCard), { once: true });
}

function setCarouselChildDecision(child: HTMLElement, decision: CarouselListingDecision | undefined): void {
    const excluded = decision !== undefined && decision.exclusionReason !== "none";
    const slide = child.closest<HTMLElement>(".slick-slide");

    for (const element of [child, slide]) {
        if (!element) continue;
        element.classList.toggle("edf-carousel-child-blacklisted", excluded);
        if (excluded) element.dataset.exclusionReason = decision.exclusionReason;
        else delete element.dataset.exclusionReason;
    }
}

const frozenTracks = new Map<HTMLElement, MutationObserver>();
const carouselLayouts = new WeakMap<HTMLElement, string>();

/** Holds the slick track still while the featured card is hidden, so auto-advance is paused. */
function freezeCarousel(carouselCard: HTMLElement, frozen: boolean): void {
    const existing = frozenTracks.get(carouselCard);
    if (!frozen || !carouselCard.isConnected) {
        existing?.disconnect();
        frozenTracks.delete(carouselCard);
        return;
    }
    const track = carouselCard.querySelector<HTMLElement>(".slick-track");
    if (existing || !track) return;

    const transform = track.style.transform;
    const observer = new MutationObserver(() => {
        if (track.style.transform !== transform) track.style.transform = transform;
    });
    observer.observe(track, { attributeFilter: ["style"], attributes: true });
    frozenTracks.set(carouselCard, observer);
}

function setCarouselCollapsed(
    carouselCard: HTMLElement,
    decisions: readonly CarouselListingDecision[] | undefined,
): void {
    carouselCard.classList.toggle("edf-listing-card-excluded", decisions !== undefined);
    if (!decisions) {
        delete carouselCard.dataset.exclusionReason;
        return;
    }

    const blacklisted = decisions.filter(decision => decision.exclusionReason === "blacklisted").map(d => d.url);
    const filtered = decisions.filter(decision => decision.exclusionReason === "filtered").map(d => d.url);
    const reason = blacklisted.length > 0 ? "blacklisted" : "filtered";
    carouselCard.classList.add("edf-exclusion-kind-carousel");
    carouselCard.dataset.exclusionReason = reason;
    setHiddenRowState(getExclusionRow(carouselCard), {
        onAction: async () => {
            filtered.forEach(reveal);
            if (blacklisted.length > 0) await removeBlacklistUrls(blacklisted);
        },
        reason,
        title: `Featured properties (${decisions.length} properties)`,
        urls: decisions.map(decision => decision.url),
    });
}

export function updateCarouselCard(
    carouselCard: HTMLElement,
    decisions: readonly CarouselListingDecision[],
    showBlacklistedView: boolean,
): void {
    const blacklistedUrls = decisions
        .filter(decision => decision.exclusionReason === "blacklisted")
        .map(decision => decision.url);
    const decisionsByUrl = new Map(decisions.map(decision => [decision.url.replace(/\/+$/, ""), decision]));
    const button =
        carouselActionHosts
            .get(carouselCard)
            ?.host.querySelector<HTMLButtonElement>(".edf-featured-blacklist-button") ??
        carouselCard.querySelector<HTMLButtonElement>(".edf-featured-blacklist-button");

    if (button) {
        button.hidden = decisions.length === 0;
        setBlacklistActionState(button, {
            active: blacklistedUrls.length > 0,
            label: "Blacklist featured properties",
        });
    }

    const currentSlide = carouselCard.querySelector<HTMLElement>(".slick-slide.slick-current");
    let currentExcluded = false;
    const renderedSlides = findSlickSlides(carouselCard);
    const renderedChildren = findChildSlides(carouselCard);
    for (const child of renderedSlides.length > 0 ? renderedSlides : renderedChildren) {
        const slide = child.matches(".slick-slide") ? child : child.closest<HTMLElement>(".slick-slide");
        const url = child.matches(".slick-slide") ? getSlickSlideUrl(child) : getChildListingUrl(child);
        const decision = url ? decisionsByUrl.get(url.replace(/\/+$/, "")) : undefined;

        setCarouselChildDecision(child, decision);
        if (slide === currentSlide && decision && decision.exclusionReason !== "none") {
            currentExcluded = true;
        }
    }

    const allExcluded = decisions.length > 0 && decisions.every(decision => decision.exclusionReason !== "none");
    // In the normal filtered view the empty carousel disappears. With hidden rows enabled the
    // whole featured card collapses into one row (which can merge with neighbouring hidden
    // listings) instead of hiding its slides, which Domain re-renders on every auto-advance.
    carouselCard.hidden = allExcluded && !showBlacklistedView;
    setCarouselCollapsed(carouselCard, allExcluded && showBlacklistedView ? decisions : undefined);
    freezeCarousel(carouselCard, allExcluded);

    if (currentExcluded && !allExcluded) {
        carouselCard
            .querySelector<HTMLButtonElement>('button[aria-label="Next"], button[aria-label="Next property"]')
            ?.click();
    }

    // Slick only re-measures on resize. Nudge it when the hidden slides changed, never on every
    // pass: each resize re-renders the carousel, which schedules another pass.
    const layout = decisions.map(decision => decision.exclusionReason).join("|");
    const previousLayout = carouselLayouts.get(carouselCard);
    carouselLayouts.set(carouselCard, layout);
    const anyExcluded = decisions.some(decision => decision.exclusionReason !== "none");
    if (previousLayout === undefined ? anyExcluded : previousLayout !== layout) {
        window.dispatchEvent(new Event("resize"));
    }
}

/**
 * The agency/agent bin on each featured listing: on every slide that has its own branding strip
 * (clones too, which Slick shows while it loops), or else on the featured card's strip.
 */
export function bindCarouselProfileActions(
    carouselCard: HTMLElement,
    decisions: readonly CarouselListingDecision[],
): void {
    const listings = new Map(decisions.map(decision => [decision.url.replace(/\/+$/, ""), decision.snapshot]));
    const slides = findSlickSlides(carouselCard);
    let placed = false;
    for (const slide of slides.length > 0 ? slides : findChildSlides(carouselCard)) {
        if (!slide.querySelector('[data-testid="listing-card-branding"]')) continue;
        const url = slide.matches(".slick-slide") ? getSlickSlideUrl(slide) : getChildListingUrl(slide);
        const listing = url ? listings.get(url.replace(/\/+$/, "")) : undefined;
        if (!listing) continue;
        ensureProfileAction(slide, listing);
        placed = true;
    }
    if (!placed && decisions[0]) ensureProfileAction(carouselCard, decisions[0].snapshot);
}

export function bindCarouselCard(
    carouselCard: HTMLElement,
    context: PageContext,
    options: { enableBlacklist: boolean; enablePause: boolean },
): void {
    if (!carouselCard.matches(TOPSPOT_CAROUSEL_SELECTOR)) return;

    const members = getCarouselMembers(carouselCard);
    const memberCount = members.length;
    observeCarouselHydration(carouselCard, memberCount, context, options);
    bindCarouselPropertyButtons(carouselCard, context, options.enableBlacklist, memberCount <= 1);

    // A single featured property is a normal listing presented in a carousel-shaped shell.
    // Prefer its own card action. Do not create an aggregate portal at all once that action
    // exists; a body-level empty/fallback host is what previously left duplicate controls.
    if (memberCount <= 1) {
        const state = carouselActionHosts.get(carouselCard);
        if (state) {
            removeCarouselPauseControl(carouselCard, state.host);
            removeCarouselActionHost(carouselCard);
        }
        return;
    }

    ensureCarouselHold(carouselCard, context.signal);
    syncSlideVisibility(carouselCard, context.signal);
    const actionHost = getCarouselActionHost(carouselCard, context.signal);
    if (!options.enablePause) removeCarouselPauseControl(carouselCard, actionHost);

    if (!options.enableBlacklist) {
        actionHost.querySelector(".edf-featured-blacklist-button")?.remove();
        if (options.enablePause) {
            bindCarouselPauseControl(carouselCard, actionHost, memberCount, context.signal);
        } else if (actionHost.childElementCount === 0) {
            removeCarouselActionHost(carouselCard);
        }
        return;
    }

    const existingButton =
        actionHost.querySelector<HTMLButtonElement>(".edf-featured-blacklist-button") ??
        carouselCard.querySelector<HTMLButtonElement>(".edf-featured-blacklist-button");
    if (existingButton) {
        existingButton.hidden = false;
        if (existingButton.parentElement !== actionHost) actionHost.append(existingButton);
        if (options.enablePause) {
            bindCarouselPauseControl(carouselCard, actionHost, memberCount, context.signal);
        }
        return;
    }

    const button = createBlacklistAction({
        active: false,
        appearance: "carousel",
        label: "Blacklist featured properties",
        onToggle: () => toggleBundleBlacklist(getCarouselMembers(carouselCard)),
        signal: context.signal,
    });
    button.classList.add("edf-featured-blacklist-button");
    actionHost.append(button);
    if (options.enablePause) {
        bindCarouselPauseControl(carouselCard, actionHost, memberCount, context.signal);
    }
}
