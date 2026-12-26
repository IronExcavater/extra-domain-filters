# Store listing

The text and answers for each store. Upload the matching `extra-domain-filters-<version>-<browser>.zip` from `apps/extension/.output` (`pnpm --filter @extra-domain-filters/extension zip:all`).

| Field          | Value                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------- |
| Name           | Extra Domain Filters                                                                         |
| Summary        | Extra filters, a blacklist and better saved searches for house hunting on domain.com.au.     |
| Category       | Shopping (Firefox: Shopping; Opera: Shopping; App Store: Lifestyle)                          |
| Language       | English                                                                                      |
| Website        | https://extra-domain-filters.web.app/                                                        |
| Support        | https://extra-domain-filters.web.app/support/                                                |
| Privacy policy | https://extra-domain-filters.web.app/privacy/                                                |
| Screenshots    | `screenshot-1` to `screenshot-4`, in order                                                   |
| Promo images   | `promo-small-440x280.png`, `promo-marquee-1400x560.png`                                      |

## Description

```text
The filters domain.com.au doesn't have, right inside its own filter panel.

COULD-HAVES
Tick the extras you'd like, such as a pool, a dishwasher or double glazing, or add your own. Listings that mention one are tagged on their photo and get a gold pin on the map.

HIDE WHAT YOU DON'T WANT
• Exclude keywords: hide listings whose description mentions words like "studio" or "tenanted".
• Strata fees: hide listings above your quarterly maximum.
• Property types: a type you untick stays hidden, even when a listing is tagged as something else.
• Blacklist: hide a listing, an agent or a whole agency. One summary at the end of the results shows what's hidden and why, with a button to bring it back.

BETTER SAVED SEARCHES
• Keep a search saved without the emails.
• See each search's filters at a glance.
• Share a search with a link that keeps your extra filters.
• Add notes to shortlisted listings.

SYNC, IF YOU WANT IT
Everything works without an account. Sign in with Google, Apple or email to keep your filters, blacklist and saved searches the same in every browser.

Extra Domain Filters is an independent project. It is not affiliated with or endorsed by Domain.
```

## Chrome Web Store: privacy practices

**Single purpose**

```text
Adds extra filters, a blacklist and saved-search tools to property searches on domain.com.au.
```

**Permission reasons**

- `storage`

    ```text
    Keeps the user's filters, blacklist, saved searches, notes and settings on their device.
    ```

- `unlimitedStorage`

    ```text
    Listing details needed for filtering (such as description keywords and strata fees) are cached on the device so each listing isn't requested again. With many listings and a long blacklist this can pass the default storage limit.
    ```

- `alarms`

    ```text
    Continues looking up listing details in the background, spaced out, after the browser has stopped the service worker.
    ```

- Host permissions

    ```text
    domain.com.au: the only site the extension changes. It adds the filters, hides listings and reads listing details there. auth.domain.com.au: only to notice that the user is signed out of Domain, so saved searches can't be synced yet. The run.app address is the extension's own server, used for optional sign-in, sync, shared searches and usage data.
    ```

**Remote code:** No.

**Data collected** (tick these, and leave the rest):

- Personally identifiable information: name and email, only with an account.
- Authentication information: email sign-in, only with an account.
- Web history: addresses of saved searches and hidden listings on domain.com.au, only with an account.
- User activity: which features are used, only with an account, and it can be turned off.

## Notes for reviewers

```text
No account or payment is needed to test. Open https://www.domain.com.au/sale/sydney-nsw-2000/ and open Filters: the extra filters are in Domain's own panel. The bin on a listing card hides that listing. The toolbar popup has the same filters, the blacklist and saved searches.

An account is optional and only used for sync. Firefox asks for data consent when someone signs in; without it no account or usage data is sent.

Source: https://github.com/IronExcavater/extra-domain-filters. To build the Firefox package from the sources zip (Node 26.14 or later, pnpm 11): pnpm install, then pnpm --filter @extra-domain-filters/extension build:firefox. The result is in apps/extension/.output/firefox-mv3.
```

## Opera

Opera takes at most three screenshots, each at most 800×600, so use `screenshot-1` to `screenshot-3` scaled to 800×500. The icon must be exactly 64×64. Opera asks for pictures taken in Opera.

## Safari

On a Mac with Xcode:

```sh
pnpm install
pnpm --filter @extra-domain-filters/extension build:safari
xcrun safari-web-extension-converter apps/extension/.output/safari-mv3 --app-name "Extra Domain Filters" --bundle-identifier com.ironbyte.extradomainfilters
```

In Xcode, choose your team under **Signing & Capabilities** for the app and the extension, for each platform. Run it and turn the extension on in Safari's settings to test it. Then **Product > Archive > Distribute App > App Store Connect**.
