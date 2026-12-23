# Contributing

Thanks for helping improve Extra Domain Filters. Report bugs and ideas on [GitHub Issues](https://github.com/IronExcavater/extra-domain-filters/issues), or open a pull request.

## Project layout

| Path              | What it is                                                       |
| ----------------- | ---------------------------------------------------------------- |
| `apps/extension`  | The browser extension, built with [WXT](https://wxt.dev)         |
| `apps/api`        | The API on Firebase Functions: accounts, sync, shares, telemetry |
| `apps/site`       | The public website: home, support, privacy, terms, data deletion |
| `packages/shared` | Config and message types shared by the apps                      |
| `packages/assets` | Icons, fonts and images                                          |
| `docs/store`      | Store screenshots and the page that frames them                  |

## Develop

1. Install Node (the version in `.node-version`) and [pnpm](https://pnpm.io), then run `pnpm install`.
2. Run `pnpm dev`. It starts the extension and the website together. The extension talks to the hosted API; to use a local one instead, see [The API](#the-api).
3. (Optional) Copy `.env.example` to `.env` to set `VITE_API_URL` or `VITE_LOG_LEVEL`.
4. In Chrome, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick `apps/extension/.output/chrome-mv3-dev`.

Dev builds show a grey toolbar icon, so you can tell them from the store build. Keep one `pnpm dev` running. The extension's dev server always uses port 3000, and a second one would rebuild the same folder while Chrome listens to the first. After changing `wxt.config.ts`, reload the extension at `chrome://extensions`.

For Firefox, run `pnpm --filter @extra-domain-filters/extension dev:firefox`.

## Build for each browser

Run these in `apps/extension`. Each build goes to `.output/<browser>-mv3`, and `zip` makes the store upload in `.output`.

| Browser | Build                | Store package                                             | Notes                                                                                                   |
| ------- | -------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Chrome  | `pnpm build`         | `pnpm zip`                                                |                                                                                                         |
| Edge    | `pnpm build:edge`    | `pnpm zip -b edge`                                        |                                                                                                         |
| Opera   | `pnpm build:opera`   | `pnpm zip -b opera`                                       |                                                                                                         |
| Firefox | `pnpm build:firefox` | `pnpm zip -b firefox`, then `pnpm zip:sources`            | `zip:sources` writes the sources zip Firefox Add-ons asks for: the committed workspace, so commit first |
| Safari  | `pnpm build:safari`  | `xcrun safari-web-extension-converter .output/safari-mv3` | Needs a Mac with Xcode; the converter makes the App Store project                                       |

`pnpm zip:all` packages every browser at once, sources zip included. Bump `version` in `apps/extension/package.json` first: a store refuses an update that isn't a higher version.

To release from CI instead, push a tag that matches the version, like `v1.1.0`. The CI workflow builds every browser and attaches the zips to a GitHub release. No keys or repository variables are needed: the extension holds none.

The icons come from `packages/assets/icons/brand/icon.svg`; WXT's auto-icons module draws each size at build time.

For Firefox's reviewers, the build steps from the sources zip are: Node (built with 26) and pnpm 11 (`packageManager` in `package.json`), `pnpm install --frozen-lockfile`, then `pnpm --filter @extra-domain-filters/extension build:firefox`. The build lands in `apps/extension/.output/firefox-mv3`.

For Edge and Opera, `pnpm dev:edge` and `pnpm dev:opera` build into `.output/edge-mv3-dev` and `.output/opera-mv3-dev`; load that folder in the browser's extensions page. Run one dev server at a time (they share port 3000).

### Store links

`packages/shared/src/config/links.ts` (`STORE_LINKS`) holds where each browser gets the extension. The README and the website read from there. Edge, Firefox and Opera point at a store search until their listings are live: swap in each listing's URL then.

## The API

`apps/api` is one Firebase Function, which the extension calls at its own run.app address (not through Hosting, so rate limits can trust the caller's address). The extension never talks to Firebase itself: the API holds the Identity Toolkit key, and Firestore's rules deny every client. [Authentication setup](docs/authentication.md) lists its protections.

- `pnpm emulators` builds the API and starts the Auth, Firestore and Functions emulators. Set `VITE_API_URL` in `.env` (see `.env.example`) and restart `pnpm dev` to point the extension at them.
- `pnpm test:api` starts the emulators, checks every endpoint and protection, and stops them. With `pnpm emulators` already running, use `pnpm --filter @extra-domain-filters/api smoke`. The emulators need Java 21 or later, and `IDENTITY_API_KEY=anything` in `apps/api/.secret.local`.
- `pnpm deploy:api` deploys the function and the Firestore rules. The key comes from Secret Manager: set it once with `npx firebase-tools functions:secrets:set IDENTITY_API_KEY`.

Google, Apple and Facebook sign-in open a tab at `/auth/start`; the provider returns to `/auth/callback`, and the extension picks the session up when the tab reaches `/auth/done`. [Authentication setup](docs/authentication.md) has the console steps.

## Checks

`pnpm check:all` runs the type check, oxlint (with a browser-support check against `.browserslistrc`), stylelint, Prettier and knip (unused files, exports and dependencies). Commits run lint-staged through husky, which fixes and formats the staged files. `pnpm fix:all` does the same for the whole repo.

`pnpm test` runs the unit tests for the matching and sync rules (`apps/extension/tests`). A change to either needs a test: a wrong match hides a home from someone.

After a build, `pnpm check:css` in `apps/extension` checks the built CSS against `.browserslistrc`, and `pnpm lint:firefox` runs the Firefox Add-ons linter. CI runs all of these on each pull request, and the PR title check wants a title like `fix(extension): keep the bin beside the logo`.

`pnpm clean` deletes build output and caches but keeps `node_modules`.

## Website

`pnpm deploy:hosting` builds the website and deploys it to Firebase Hosting. Log in once with `npx firebase-tools login` first. The live site is [extra-domain-filters.web.app](https://extra-domain-filters.web.app/), with support at [/support/](https://extra-domain-filters.web.app/support/).

## Store images

`docs/store` holds everything the store listings ask for, built from real popup captures:

| File                         | Size      | Use                                                                                                 |
| ---------------------------- | --------- | --------------------------------------------------------------------------------------------------- |
| `screenshot-*.png`           | 1280×800  | Store screenshots                                                                                   |
| `promo-small-440x280.png`    | 440×280   | Chrome Web Store small promo tile                                                                   |
| `promo-marquee-1400x560.png` | 1400×560  | Chrome Web Store marquee tile, README banner                                                        |
| `raw/*.png`                  | 1520×1200 | The popup captured at 2× (760×600 popup)                                                            |
| `web/*.webp`                 | 1520×1200 | Lighter copies the website uses; `filters-more` is the Filters page scrolled to keywords and strata |

The icon is `packages/assets/icons/brand/icon.svg`, everywhere. For a store that asks for a 128×128 PNG, use `apps/extension/.output/chrome-mv3/icons/128.png` from a build.

To make new ones:

1. Capture the popup at 2× into `docs/store/raw/`: open the popup page at a 1520×1200 viewport with `html { zoom: 2 }`, and hide its resize grips (`.edf-popup-resize-handle { visibility: hidden }`). Save a WebP copy of each into `docs/store/web/` for the website.
2. With `pnpm dev` running, open `http://localhost:3000/@fs/<repo>/docs/store/compose.html` with `?shot=<name>`, `?tile=small` or `?tile=marquee`, at the image's size, and save a screenshot. Headlines and callouts are in `compose.html`.
3. The stores want 24-bit PNGs without alpha: convert with `python -c "from PIL import Image; im = Image.open('x.png'); im.convert('RGB').save('x.png')"`.
4. The README shows copies with rounded corners: run `python docs/store/readme-images.py` to write them to `docs/store/readme/`.
