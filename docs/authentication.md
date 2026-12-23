# Authentication setup

Every sign-in method ends in one Firebase Authentication account, but the extension never talks to Firebase. It calls the API in `apps/api`, a Firebase Function the extension reaches at its own address, `https://api-545632371936.australia-southeast1.run.app`. Only the API holds the Identity Toolkit key. Firestore's rules deny every client; the API reads and writes with the Admin SDK.

| Method                     | How it works                                                                                                                                                                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email/password             | The popup posts to `/auth/sign-up`, `/auth/sign-in` or `/auth/reset`; the API creates the account (Admin SDK) or checks the password (Identity Toolkit) and returns the session.                                                                                     |
| Google, Apple and Facebook | The extension opens a tab at `/auth/start`, which redirects to the provider. The provider returns to `/auth/callback`; the extension sees the tab reach `/auth/done` and trades its secret verifier, plus a one-time code from that page's address, for the session. |

The extension keeps the ID and refresh tokens in its local storage and refreshes through `/auth/refresh`. Sign-out revokes every session for the account, and the API refuses revoked tokens. Preferences > Account > Delete account deletes the account and everything stored for it; it needs a sign-in from the last 15 minutes.

## Why the API isn't behind Hosting

The extension calls the function's run.app address directly. There, Google's front end appends the caller's real address as the last `X-Forwarded-For` entry, and a caller can only add entries before it, so rate limits can trust it. Behind a Hosting rewrite the last entry would be the CDN's, and the address the CDN passes on could be forged by calling the function directly. IPv6 addresses count per /64 block.

## Local development

```sh
pnpm emulators
```

That builds the API and starts the Auth (9099), Firestore (8080) and Functions (5001) emulators. To point the extension at them, put this in `.env` and restart `pnpm dev`:

```env
VITE_API_URL=http://127.0.0.1:5001/extra-domain-filters/australia-southeast1/api
```

The emulator reads its key from `apps/api/.secret.local` (a placeholder; the Auth emulator accepts any key). With the emulators running, `pnpm --filter @extra-domain-filters/api smoke` checks every endpoint and protection. The Auth emulator can't do Google, Apple or Facebook sign-in, so test those against the real project.

## Protections

- **The key** stays in Secret Manager and the function. It's restricted to Identity Toolkit and Token Service.
- **Firestore** denies every client. The API checks every value it stores (types, sizes, ids) and caps each account at 10,000 records per collection, with one write per collection at a time so parallel requests can't get past it.
- **Rate limits**, counted in Firestore under a keyed hash (so no address or email is stored):

    | What             | Limit                                                                               |
    | ---------------- | ----------------------------------------------------------------------------------- |
    | Sign-up          | 5 an hour per address, 300 an hour overall                                          |
    | Sign-in          | 20 every 10 minutes per address, plus Identity Toolkit's own brute-force protection |
    | Password reset   | 5 an hour per address, 3 an hour per inbox, 300 an hour overall                     |
    | Provider sign-in | 10 an hour per address, 100 an hour overall (Identity Toolkit allows 120)           |
    | Sync writes      | 600 an hour per account and collection                                              |
    | Share links      | 30 an hour per account                                                              |
    | Telemetry        | 60 batches an hour per account                                                      |

    Sign-in has no per-account limit on purpose: one would let anyone lock a person out with wrong passwords.

- **Provider sign-in** is bound to the browser that signed in: the session needs both the extension's verifier and the one-time code that only appears in that tab's address. Flows expire after 10 minutes and pay out once.
- **Web pages can't call the API**: a request with an `Origin` other than an extension's is refused (the provider pages are plain navigations).
- **Responses** are `no-store`, `nosniff` and `no-referrer`; the done page has a CSP that allows nothing but its own styles. The website sends a strict CSP and the usual security headers.

## Setup

1. **Blaze plan.** Functions and Secret Manager need it. Set a budget alert in Google Cloud Console > **Billing > Budgets & alerts** too.
2. **The server key.** In Google Cloud Console > **APIs & Services > Credentials**, create an API key. Under **API restrictions**, allow only **Identity Toolkit API** and **Token Service API**. Leave application restrictions off: only the function calls it. Then store it:

    ```sh
    npx firebase-tools functions:secrets:set IDENTITY_API_KEY
    ```

3. **Deploy** the API and the Firestore rules, then the website:

    ```sh
    pnpm deploy:api
    pnpm deploy:hosting
    ```

4. **Check the address.** The function's address must match the one built into the extension:

    ```sh
    curl -s https://api-545632371936.australia-southeast1.run.app/account
    ```

    should answer `{"error":{"code":"UNAUTHENTICATED",…}}`. If the deploy printed a different URL, put it in `packages/shared/src/config/api.ts` and as `PUBLIC_API_URL` in `apps/api/.env`, then rebuild and redeploy.

5. **TTL policies.** `pnpm deploy:api` sets them from `firebase/firestore.indexes.json`: Firestore deletes `authFlows`, `rateLimits`, `locks`, `telemetry` and `sharedSearches` documents once their `expiresAt` passes. Check them under **Firestore > Time-to-live**.
6. **The old key.** Once every store runs a version that uses the API, delete the old browser key in **APIs & Services > Credentials**. Until then, older installs still use it.

## Firebase Authentication

1. Open **Authentication > Sign-in method** and enable **Email/Password**.
2. Under **Authentication > Settings**, set a password policy of at least eight characters and turn on **Email enumeration protection**.
3. Under **Authentication > Settings > Authorized domains**, add `api-545632371936.australia-southeast1.run.app`: provider sign-in returns there.
4. Customize the verification and password-reset emails under **Authentication > Templates**. Sign-up sends the verification email.
5. On the same page choose **Customize action URL** and enter `https://api-545632371936.australia-southeast1.run.app/auth/action`. The API serves the pages those emails link to. Firebase's own page needs a public API key that can call Identity Toolkit, and this project has none, so its links fail with "Permission denied". If the console answers "An error occurred when updating action URL" (`EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`), Google has locked email customization on the project.

## Provider redirect URI

Google, Apple and Facebook all return to the API, not to Firebase's `/__/auth/handler`. Register this exact URI with each provider:

```text
https://api-545632371936.australia-southeast1.run.app/auth/callback
```

## Google

1. Enable Google under **Authentication > Sign-in method**. Firebase creates a web OAuth client for it.
2. In Google Cloud Console > **APIs & Services > Credentials**, open that web client and add the redirect URI above under **Authorized redirect URIs**.

## Facebook

Facebook's App Secret is stored in Firebase Console only.

1. In [Meta for Developers](https://developers.facebook.com/apps/), create an app with **Facebook Login**. Give it a public name, contact email, privacy-policy URL (`https://extra-domain-filters.web.app/privacy/`), data-deletion URL (`https://extra-domain-filters.web.app/data-deletion/`), and the app domains `extra-domain-filters.web.app` and `api-545632371936.australia-southeast1.run.app`.
2. In **Facebook Login > Settings**, enable **Client OAuth Login** and **Web OAuth Login**, turn on **Enforce HTTPS** and **Use Strict Mode for redirect URIs**, and add the redirect URI above to **Valid OAuth Redirect URIs**.
3. Copy the App ID and App Secret into **Authentication > Sign-in method > Facebook**.
4. While the app is in development mode, add each tester under the app's roles. Before going live, complete Meta's privacy, data-use and review requirements. The extension asks only for basic identity and email.

## Apple

Apple web sign-in uses a Services ID tied to a primary App ID. The private key is stored in Firebase Console only.

1. In [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/identifiers/list), enable **Sign in with Apple** on a primary App ID.
2. Create a **Services ID** with Sign in with Apple, tied to that App ID. Add `api-545632371936.australia-southeast1.run.app` under domains and the redirect URI above as the return URL.
3. Create a Sign in with Apple key. Record the Team ID, Key ID, Services ID and the private key (downloadable once).
4. Enter them in **Authentication > Sign-in method > Apple**.
5. Configure Apple's private email relay for the addresses that send verification and reset emails, so **Hide My Email** users get them.

Apple posts its response to the callback; the API handles both GET and POST.

## Troubleshooting

| Symptom                                        | Check                                                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| "Couldn't reach the server"                    | The `curl` in setup step 4 should answer `UNAUTHENTICATED`. If not, deploy the API or fix the address. |
| Every sign-in fails with a configuration error | The `IDENTITY_API_KEY` secret is missing, or its API restrictions leave out Identity Toolkit.          |
| Provider sign-in says the domain isn't allowed | Add the run.app domain under **Authorized domains**.                                                   |
| Provider is not enabled                        | Enable it under **Authentication > Sign-in method**.                                                   |
| The provider reports a redirect mismatch       | Compare its redirect URI with the one above, character for character.                                  |
| "Log out and back in, then delete"             | Deleting an account needs a sign-in from the last 15 minutes.                                          |
