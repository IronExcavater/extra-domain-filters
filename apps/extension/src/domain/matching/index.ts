import type { BlacklistEntry, FilterSettings, Settings } from "../../state/settings";

import { findBlacklistedProfile, type BlacklistProfile } from "../blacklist/profiles";
import { normalizeListingUrl } from "../listings/url";

export type { BlacklistEntry } from "../../state/settings";

export interface PreferenceRule {
    id: string;
    label: string;
    pattern: RegExp;
}

const PREFERENCES = [
    {
        id: "gym",
        label: "Gym",
        pattern: /\bgym\b|fitness.{0,10}cent(er|re)/i,
    },
    {
        id: "pool",
        label: "Pool",
        // Not "Liverpool" or "Blackpool".
        pattern: /\bpool|swimming|jacuzzi|hot.{0,10}tub/i,
    },
    {
        id: "spa",
        label: "Spa",
        pattern: /\bspas?\b|sauna|steam.{0,10}room/i,
    },
    {
        id: "dishwasher",
        label: "Dishwasher",
        pattern: /dishwasher/i,
    },
    {
        id: "washing",
        label: "Washing & Dryer",
        pattern: /dryer|washing.{0,10}machine/i,
    },
    {
        id: "glazing",
        label: "Double Glazed Windows",
        pattern: /double.{0,10}glaz|glazed.{0,10}window|soundproof/i,
    },
    {
        id: "electric-stove",
        label: "Electric Stove",
        pattern: /(electric|induction).{0,10}(stove|cook\s?top)/i,
    },
] satisfies PreferenceRule[];

/** A could-have the user can tick in the filters: a built-in (its id is a PREFERENCES id) or their own. */
export interface CouldHaveOption {
    id: string;
    label: string;
}

/** The starting list, and what "Reset" goes back to. */
export const DEFAULT_COULD_HAVES: readonly CouldHaveOption[] = PREFERENCES.map(({ id, label }) => ({ id, label }));

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;
const CUSTOM_PREFIX = "custom:";
const phraseRules = new Map<string, PreferenceRule>();

function tidyLabel(text: string): string {
    const label = text.trim().replace(/\s+/g, " ");
    return label.charAt(0).toUpperCase() + label.slice(1);
}

/** A user's could-have, from what they typed. Undefined when there is nothing to add. */
export function createCouldHave(text: string): CouldHaveOption | undefined {
    const label = tidyLabel(text).slice(0, 60);
    if (!label) return undefined;
    return { id: `${CUSTOM_PREFIX}${label.toLowerCase()}`, label };
}

/** Custom ids carry their phrase, so a shared link can rebuild the option it names. */
export function couldHaveFromId(id: string): CouldHaveOption | undefined {
    const builtIn = DEFAULT_COULD_HAVES.find(option => option.id === id);
    if (builtIn) return { ...builtIn };
    return id.startsWith(CUSTOM_PREFIX) ? createCouldHave(id.slice(CUSTOM_PREFIX.length)) : undefined;
}

/**
 * Finds any of the phrases, ignoring case, from a word start: "unit" finds "units" but not
 * "community".
 */
function phrasePattern(phrases: readonly string[]): RegExp {
    const body = phrases.map(phrase => phrase.replace(REGEX_SPECIAL, "\\$&").replace(/\s+/g, "\\s+")).join("|");
    return new RegExp(`(?<!\\w)(?:${body})`, "i");
}

/**
 * A typed could-have matches its phrase case-insensitively from a word start, so "pool"
 * won't match "whirlpool". "Ocean view / sea view" matches either phrase.
 */
function phraseRule(option: CouldHaveOption): PreferenceRule {
    const cached = phraseRules.get(option.id);
    if (cached && cached.label === option.label) return cached;
    const phrases = option.label
        .split("/")
        .map(part => part.trim())
        .filter(Boolean);
    const rule = { id: option.id, label: option.label, pattern: phrasePattern(phrases) };
    phraseRules.set(option.id, rule);
    return rule;
}

function getCouldHaveRule(option: CouldHaveOption): PreferenceRule {
    const builtIn = PREFERENCES.find(preference => preference.id === option.id);
    return builtIn ? { ...builtIn, label: option.label } : phraseRule(option);
}

/** Older settings kept typed could-haves as one comma-separated string. */
export function parseCustomPreferences(text: string): CouldHaveOption[] {
    const seen = new Set<string>();
    return text.split(",").flatMap(part => {
        const option = createCouldHave(part);
        if (!option || seen.has(option.id)) return [];
        seen.add(option.id);
        return [option];
    });
}

/** Every could-have the user has ticked. */
export function getSelectedPreferences(filters: FilterSettings): PreferenceRule[] {
    if (!filters.enabled.couldHaves) return [];
    const selected = new Set(filters.couldHaveRuleIds);
    return filters.couldHaveOptions.filter(option => selected.has(option.id)).map(getCouldHaveRule);
}

export const STRATA_MAX = 2000;

export interface ListingSnapshot {
    url: string;
    title: string;
    text: string;
    displayAddress?: string;
    features?: {
        bathrooms?: string;
        bedrooms?: string;
        parking?: string;
    };
    price?: string;
    thumbnailUrl?: string;
    imageUrls?: string[];
    propertyType?: string;
    /** Domain agency id (the number ending its profile URL). */
    agencyId?: string;
    agencyName?: string;
    agentIds?: string[];
    agentNames?: string[];
}

export type ExclusionReason = "none" | "blacklisted" | "filtered";

export interface ListingMatch {
    /** A blacklisted agency/agent hides the listing like a filter (it can be shown anyway). */
    blacklistedProfile?: BlacklistProfile;
    exclusionReason: ExclusionReason;
    filterMatched: boolean;
    /** Why the filters hide it, in words ("Mentions “studio”", "Agency X is blacklisted"); empty when they don't. */
    filterReasons: string[];
    matchedPreferences: PreferenceRule[];
}

export interface ListingMatchPolicy {
    isFilteredListingRevealed?(url: string): boolean;
}

const AMOUNT = String.raw`(\d+(?:,\d{3})*(?:\.\d{1,2})?)`;
// "per quarter", "a year", "pq", "p.a.", "/q", "pcm": the first letter says which.
const PERIOD = String.raw`\s*(?:(?:per|an?|\/)?\s*(quarter|qtr|year|annum|annual|month|week)|(?:p[./]?|\/)\s*([qaymwc]))`;
// An amount needs a dollar sign or a period: "Strata Plan 82345" is a plan number, not a fee.
const STRATA_PATTERN = new RegExp(
    String.raw`(?<!\bno\s+)(?:strata|body corporate|owners corporation)[^$]{0,80}?` +
        String.raw`(?:\$\s*${AMOUNT}(?:${PERIOD})?|\b${AMOUNT}${PERIOD})`,
    "i",
);
const PERIODS_PER_QUARTER: Record<string, number> = { a: 1 / 4, c: 3, m: 3, q: 1, w: 13, y: 1 / 4 };
/** More than this a quarter is the sale price ("Low strata! Offers over $850,000"), not a fee. */
const STRATA_PLAUSIBLE_MAX = 25_000;

function hasUrl(entry: BlacklistEntry, url: string): boolean {
    return normalizeListingUrl(entry.url) === normalizeListingUrl(url);
}

export function isBlacklisted(entries: readonly BlacklistEntry[], url: string): boolean {
    return entries.some(entry => hasUrl(entry, url) && !entry.removedAt);
}

export function addBlacklistEntry(entries: readonly BlacklistEntry[], listing: ListingSnapshot): BlacklistEntry[] {
    const existing = entries.find(entry => hasUrl(entry, listing.url));
    if (existing) {
        return entries.map(entry =>
            hasUrl(entry, listing.url)
                ? {
                      ...entry,
                      removedAt: undefined,
                      displayAddress: listing.displayAddress ?? entry.displayAddress,
                      thumbnailUrl: listing.thumbnailUrl ?? entry.thumbnailUrl,
                      listing: { ...entry.listing, ...listing },
                  }
                : entry,
        );
    }

    const entry: BlacklistEntry = {
        url: listing.url,
        addedAt: Date.now(),
        displayAddress: listing.displayAddress ?? listing.title,
        thumbnailUrl: listing.thumbnailUrl,
        listing,
    };

    return [...entries, entry];
}

export function removeBlacklistEntry(entries: readonly BlacklistEntry[], url: string): BlacklistEntry[] {
    return entries.map(entry => (hasUrl(entry, url) ? { ...entry, removedAt: Date.now() } : entry));
}

export function getBlacklistListing(entry: BlacklistEntry): ListingSnapshot {
    if (entry.listing) {
        return {
            ...entry.listing,
            displayAddress: entry.listing.displayAddress ?? entry.displayAddress,
            thumbnailUrl: entry.listing.thumbnailUrl ?? entry.thumbnailUrl,
        };
    }
    return {
        url: entry.url,
        title: entry.displayAddress ?? entry.url,
        text: "",
        displayAddress: entry.displayAddress,
        thumbnailUrl: entry.thumbnailUrl,
    };
}

function findKeyword(text: string, keywords: readonly string[]): string | undefined {
    return keywords.map(keyword => keyword.trim()).find(keyword => keyword && phrasePattern([keyword]).test(text));
}

/** The listing's strata fee a quarter, when it is above the user's maximum. */
function strataOverMax(text: string, maximum: number): number | undefined {
    if (maximum >= STRATA_MAX) return undefined;

    const match = text.match(STRATA_PATTERN);
    if (!match) return undefined;

    const [, dollars, longPeriod, shortPeriod, plain, plainLongPeriod, plainShortPeriod] = match;
    const period = longPeriod ?? shortPeriod ?? plainLongPeriod ?? plainShortPeriod ?? "q";
    const amount = Number((dollars ?? plain).replaceAll(",", "")) * PERIODS_PER_QUARTER[period[0].toLowerCase()];

    return amount > maximum && amount <= STRATA_PLAUSIBLE_MAX ? amount : undefined;
}

/**
 * Words that name each Domain property type, for listings whose tag is wrong or missing
 * ("3 bedroom townhouse" tagged House). They only count in phrases that describe the whole
 * listing, a bedroom count or "for sale/rent/lease", never alone: addresses ("Unit 3", "Smith
 * Terrace") and extras ("with a granny flat") would otherwise hide the wrong listings.
 * ponytail: a word list, not a classifier; extend a group when a mis-tag slips through.
 */
const TYPE_WORDS: ReadonlyArray<readonly [type: RegExp, words: string]> = [
    [/apartment|unit|flat|studio|penthouse/, "apartments?|units?|flats?|studios?|penthouses?|condos?"],
    [/town ?house/, "town ?houses?|townhomes?"],
    [/villa/, "villas?"],
    [/duplex|semi/, "duplex(?:es)?|semi-detached"],
    [/terrace/, "terraces?"],
    [/(?:^|\W)house(?:$|\W)|free-?standing/, "houses?|cottages?|bungalows?"],
    [/(?:^|\W)land(?:$|\W)/, "land|blocks?"],
    [/acreage|rural|farm/, "acreages?|farms?"],
];

/** The type word in a phrase naming the whole listing ("3 bedroom townhouse", "unit for rent"). */
function findDescribedType(text: string, words: string): string | undefined {
    const pattern = new RegExp(
        String.raw`\b(?:\d+|one|two|three|four|five|six)[\s-]*(?:bed(?:room)?s?|br)\s+(?:[a-z-]+\s+)?(${words})\b` +
            String.raw`|\b(${words})\s+(?:for\s+(?:sale|rent|lease)|available\s+now)\b`,
        "i",
    );
    const match = text.match(pattern);
    return (match?.[1] ?? match?.[2])?.toLowerCase();
}

function withArticle(word: string): string {
    // "an apartment", but "a unit".
    return `${/^(?:[aeio]|u(?!ni))/i.test(word) ? "an" : "a"} ${word}`;
}

/** Why the listing counts as a type the user excluded, by its tag or by how it is described. */
function excludedTypeReason(listing: ListingSnapshot, excluded: readonly string[]): string | undefined {
    if (excluded.length === 0) return undefined;
    if (matchesExcludedPropertyType(listing.propertyType, excluded)) {
        return `${listing.propertyType}, a type you excluded`;
    }
    const text = `${listing.title}\n${listing.text}`;
    const tagged = listing.propertyType?.toLowerCase();
    const ownWords = tagged ? TYPE_WORDS.find(([type]) => type.test(tagged))?.[1] : undefined;
    // When the text also describes the tagged type ("3 bedroom house plus a 2 bedroom unit"),
    // the tag is right.
    if (ownWords && findDescribedType(text, ownWords)) return undefined;
    for (const keyword of excluded) {
        // "New apartments / off the plan" is a sub-type; its words also describe the parent.
        if (/\bnew\b|off the plan/.test(keyword)) continue;
        const words = TYPE_WORDS.find(([type]) => type.test(keyword))?.[1];
        const word = words ? findDescribedType(text, words) : undefined;
        if (word) return `Described as ${withArticle(word)}, a type you excluded`;
    }
    return undefined;
}

function matchesExcludedPropertyType(
    propertyType: string | undefined,
    excludePropertyKeywords: readonly string[],
): boolean {
    if (!propertyType || excludePropertyKeywords.length === 0) return false;

    const normalizedType = propertyType.trim().toLowerCase();
    const typeAliases = new Set(
        normalizedType
            .split(/\s*(?:&|\/|,|\band\b)\s*/i)
            .map(part => part.trim())
            .filter(Boolean),
    );

    return excludePropertyKeywords.some(keyword => {
        const normalizedKeyword = keyword.trim().toLowerCase();
        if (normalizedKeyword === normalizedType || typeAliases.has(normalizedKeyword)) return true;

        return normalizedKeyword
            .split(/\s*(?:&|\/|,|\band\b)\s*/i)
            .map(part => part.trim())
            .filter(Boolean)
            .some(part => part === normalizedType || typeAliases.has(part));
    });
}

function formatDollars(amount: number): string {
    return amount.toLocaleString("en-AU", { currency: "AUD", maximumFractionDigits: 0, style: "currency" });
}

export function matchListing(
    listing: ListingSnapshot,
    settings: Settings,
    blacklist: readonly BlacklistEntry[],
    policy: ListingMatchPolicy = {},
): ListingMatch {
    const text = `${listing.title}\n${listing.text}`;
    const filters = settings.filters;

    const selectedPreferences = getSelectedPreferences(filters);
    const matchedPreferences = selectedPreferences.filter(preference => preference.pattern.test(text));
    const excludesCouldHaveMismatch =
        filters.excludeWhenNoCouldHaveMatch && selectedPreferences.length > 0 && matchedPreferences.length === 0;
    const blacklistedProfile = findBlacklistedProfile(blacklist, listing);
    const keyword = filters.enabled.excludeKeywords ? findKeyword(text, filters.excludeKeywords) : undefined;
    const strata = filters.enabled.strataFees ? strataOverMax(text, filters.strataMaxDollars) : undefined;
    // Each reason reads on its own, as a summary chip or after "Filtered:" on a hidden card.
    const filterReasons = [
        blacklistedProfile &&
            `${blacklistedProfile.kind === "agency" ? "Agency" : "Agent"} ${blacklistedProfile.name} is blacklisted`,
        keyword && `Mentions “${keyword}”`,
        strata === undefined
            ? undefined
            : `Strata ${formatDollars(strata)} a quarter, over your ${formatDollars(filters.strataMaxDollars)} limit`,
        filters.enabled.propertyTypes ? excludedTypeReason(listing, filters.excludePropertyKeywords) : undefined,
        excludesCouldHaveMismatch ? "Has none of your could-haves" : undefined,
    ].filter((reason): reason is string => typeof reason === "string" && reason !== "");
    const filterMatched = filterReasons.length > 0;
    const exclusionReason: ExclusionReason = isBlacklisted(blacklist, listing.url)
        ? "blacklisted"
        : filterMatched && !policy.isFilteredListingRevealed?.(listing.url)
          ? "filtered"
          : "none";

    return {
        blacklistedProfile,
        exclusionReason,
        filterMatched,
        filterReasons,
        matchedPreferences,
    };
}
