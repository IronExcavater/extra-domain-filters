import { describe, expect, it } from "vitest";

import {
    addBlacklistEntry,
    couldHaveFromId,
    createCouldHave,
    isBlacklisted,
    matchListing,
    parseCustomPreferences,
    removeBlacklistEntry,
    STRATA_MAX,
    type ListingSnapshot,
} from "../src/domain/matching";
import { createProfile } from "../src/domain/blacklist/profiles";
import type { FilterSettings, Settings } from "../src/state/settings";

const listing = (text: string, more: Partial<ListingSnapshot> = {}): ListingSnapshot => ({
    url: "https://www.domain.com.au/1-test-street-2017",
    title: "1 Test Street",
    text,
    ...more,
});

function reasons(text: string, filters: Partial<FilterSettings>, more?: Partial<ListingSnapshot>): string[] {
    return matchListing(listing(text, more), settings(filters), []).filterReasons;
}

function settings(filters: Partial<FilterSettings>): Settings {
    return {
        filters: {
            excludeKeywords: [],
            strataMaxDollars: STRATA_MAX,
            couldHaveOptions: [],
            couldHaveRuleIds: [],
            excludePropertyKeywords: [],
            excludeWhenNoCouldHaveMatch: false,
            enabled: { couldHaves: true, excludeKeywords: true, propertyTypes: true, strataFees: true },
            ...filters,
        },
    } as Settings;
}

describe("excluded keywords", () => {
    it.each(["A unit by the park", "Two UNITS left", "Top (unit) floor"])("finds the word in %j", text => {
        expect(reasons(text, { excludeKeywords: ["unit"] })).toEqual(["Mentions “unit”"]);
    });

    it.each(["Great community feel", "A rare opportunity"])("ignores letters inside another word in %j", text => {
        expect(reasons(text, { excludeKeywords: ["unit"] })).toEqual([]);
    });

    it("matches symbols literally, allows any spacing and skips blanks", () => {
        expect(reasons("Now $1.5m", { excludeKeywords: [" ", "$1.5m"] })).toEqual(["Mentions “$1.5m”"]);
        expect(reasons("Now $1x5m", { excludeKeywords: ["$1.5m"] })).toEqual([]);
        expect(reasons("needs  full\nrenovation", { excludeKeywords: ["full renovation"] })).toHaveLength(1);
    });
});

describe("could-haves", () => {
    const has = (id: string, text: string) => {
        const option = couldHaveFromId(id)!;
        const filters = { couldHaveOptions: [option], couldHaveRuleIds: [id] };
        return matchListing(listing(text), settings(filters), []).matchedPreferences.length === 1;
    };

    it("finds a pool, not a suburb", () => {
        expect(has("pool", "Resort-style pool and gym")).toBe(true);
        expect(has("pool", "Swimming Pool")).toBe(true);
        expect(has("pool", "Poolside living")).toBe(true);
        expect(has("pool", "12 Liverpool Street, Liverpool NSW")).toBe(false);
    });

    it("matches either side of a slash in a typed phrase", () => {
        const { id } = createCouldHave("ocean view / sea view")!;
        expect(has(id, "Sea  views from every room")).toBe(true);
        expect(has(id, "Park views")).toBe(false);
    });

    it("hides a listing with none of them only when asked to", () => {
        const filters = { couldHaveOptions: [couldHaveFromId("gym")!], couldHaveRuleIds: ["gym"] };
        expect(reasons("Quiet street", filters)).toEqual([]);
        expect(reasons("Quiet street", { ...filters, excludeWhenNoCouldHaveMatch: true })).toHaveLength(1);
    });

    it("splits old comma-separated text without duplicates", () => {
        expect(parseCustomPreferences("balcony, , Balcony,  rooftop  deck").map(one => one.label)).toEqual([
            "Balcony",
            "Rooftop deck",
        ]);
    });
});

describe("strata fees", () => {
    it.each([
        ["Strata: $1,250 per quarter", "$1,250"],
        ["Strata levies approx. $1,250.40 pq", "$1,250"],
        ["Strata 1250 per quarter", "$1,250"],
        ["Body corporate $6,000 per annum", "$1,500"],
        ["Owners corporation fees: $500 per month", "$1,500"],
        ["Strata $100 per week", "$1,300"],
        ["Strata $1,250 a great price", "$1,250"],
        ["Strata $6,000 p.a.", "$1,500"],
        ["Strata $1,250/q", "$1,250"],
        ["Strata Plan 82345. Strata levies $1,250 pq", "$1,250"],
    ])("reads %j as %s a quarter", (text, amount) => {
        expect(reasons(text, { strataMaxDollars: 1000 })).toEqual([
            `Strata ${amount} a quarter, over your $1,000 limit`,
        ]);
    });

    it.each([
        "Strata Plan 82345",
        "Strata: $900 per quarter",
        "Strata $3,600 pa",
        "Strata block of 2400 sqm",
        "No strata fees, $5,000 rebate",
        "Low strata! Offers over $850,000",
    ])("does not hide %j", text => {
        expect(reasons(text, { strataMaxDollars: 1000 })).toEqual([]);
    });

    it("is off at the top of the slider", () => {
        expect(reasons("Strata $9,000 pq", { strataMaxDollars: STRATA_MAX })).toEqual([]);
    });
});

describe("excluded property types", () => {
    const excludeApartments = { excludePropertyKeywords: ["apartment / unit / flat"] };

    it("goes by Domain's tag", () => {
        expect(reasons("", excludeApartments, { propertyType: "Apartment" })).toHaveLength(1);
        expect(reasons("", excludeApartments, { propertyType: "House" })).toEqual([]);
    });

    it("catches a wrong tag from the description, but not an address or an extra", () => {
        const house = { propertyType: "House" };
        expect(reasons("A 2 bedroom apartment", excludeApartments, house)).toHaveLength(1);
        expect(reasons("Unit 3, Smith Street", excludeApartments, house)).toEqual([]);
        expect(reasons("3 bedroom house plus a 2 bedroom unit", excludeApartments, house)).toEqual([]);
    });
});

describe("a filter that is switched off", () => {
    it("hides nothing, whatever it is set to", () => {
        const gym = createCouldHave("gym")!;
        const filters = {
            excludeKeywords: ["studio"],
            strataMaxDollars: 500,
            excludePropertyKeywords: ["apartment / unit / flat"],
            couldHaveOptions: [gym],
            couldHaveRuleIds: [gym.id],
            excludeWhenNoCouldHaveMatch: true,
        };
        const text = "A studio. Strata $900 per quarter";
        const apartment = { propertyType: "Apartment" };
        expect(reasons(text, filters, apartment)).toHaveLength(4);
        const enabled = { couldHaves: false, excludeKeywords: false, propertyTypes: false, strataFees: false };
        expect(reasons(text, { ...filters, enabled }, apartment)).toEqual([]);
    });
});

describe("blacklist", () => {
    it("hides, restores and ignores a trailing slash", () => {
        const one = listing("");
        const hidden = addBlacklistEntry([], one);
        expect(isBlacklisted(hidden, `${one.url}/`)).toBe(true);
        expect(matchListing(one, settings({}), hidden).exclusionReason).toBe("blacklisted");
        const restored = removeBlacklistEntry(hidden, one.url);
        expect(isBlacklisted(restored, one.url)).toBe(false);
        expect(addBlacklistEntry(restored, one)).toHaveLength(1);
    });

    it("hides every listing of an agency, until the user shows one", () => {
        const profile = createProfile("agency", "Ray White Yamba", "14981");
        const entries = addBlacklistEntry([], { url: profile.url, title: profile.name, text: "" });
        const one = listing("", { agencyId: "14981" });
        expect(matchListing(one, settings({}), entries).exclusionReason).toBe("filtered");
        expect(
            matchListing(one, settings({}), entries, { isFilteredListingRevealed: () => true }).exclusionReason,
        ).toBe("none");
        expect(matchListing(listing("", { agencyId: "2" }), settings({}), entries).exclusionReason).toBe("none");
    });
});
