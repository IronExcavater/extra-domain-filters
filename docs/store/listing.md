# Store listing

The text and answers for each store. Upload the matching `extra-domain-filters-<version>-<browser>.zip` from `apps/extension/.output` (`pnpm --filter @extra-domain-filters/extension zip:all`).

| Field          | Value                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------- |
| Name           | Extra Domain Filters                                                                         |
| Summary        | Hide the listings you don't want and spot the ones you do. Extra filters, a blacklist and better saved searches for domain.com.au. |
| Category       | Shopping (Firefox: Shopping; Opera: Shopping; App Store: Lifestyle)                          |
| Language       | English                                                                                      |
| Website        | https://extradomainfilters.com/                                                        |
| Support        | https://extradomainfilters.com/support/                                                |
| Privacy policy | https://extradomainfilters.com/privacy/                                                |
| Screenshots    | `screenshot-1` to `screenshot-4`, in order                                                   |
| Promo images   | `promo-small-440x280.png`, `promo-marquee-1400x560.png`                                      |

## Description

```text
✦ Stop scrolling past homes you'd never live in ✦
Extra Domain Filters adds the filters domain.com.au is missing, right inside its own filter panel. Hide what you don't want, spot what you do, and get to your shortlist sooner.

🏊 SPOT THE EXTRAS
Want a pool, a dishwasher or double glazing? Tick it, or add your own. Listings that mention it are tagged on their photo and get a gold pin on the map.

🚫 SKIP THE DEALBREAKERS
Exclude words like "studio" or "tenanted", and listings that mention them in their description are hidden.

💰 CAP THE STRATA
Set the most you'd pay a quarter. Listings above it are hidden.

🏠 PROPERTY TYPES THAT STICK
Untick townhouses and they stay hidden, even when one is tagged as a house.

🗑️ HIDE IT ONCE, FOR GOOD
Bin a listing, an agent or a whole agency. You can always see what's hidden and why, and bring it back.

🔔 SAVED SEARCHES, YOUR WAY
Save a search without the emails, share it with your extra filters included, and add notes to the homes you shortlist.

▶ HOW IT WORKS
1. Add the extension and open a search on domain.com.au.
2. Open Filters. The new ones sit under Domain's own.
3. Pick what matters to you, and the listings update.

✅ GOOD TO KNOW
• Free, with no ads
• No account needed. Sign in only if you want the same setup in every browser
• Runs only on domain.com.au
• Your data is never sold, and you can download or delete it any time
• Open source: https://github.com/IronExcavater/extra-domain-filters

💬 Questions or ideas? https://extradomainfilters.com/support/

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

## Microsoft Edge

Free to join at [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/public/login): sign in with a Microsoft or GitHub account and choose **Individual** (country and account type can't be changed later). Review takes up to seven business days.

Use the description, privacy answers and reviewer notes above, `logo-300x300.png`, all four screenshots and both promo images. Search terms (at most 7, and 21 words in all): `domain.com.au`, `property filters`, `real estate`, `house hunting`, `strata fees`, `hide listings`, `saved searches`.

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
