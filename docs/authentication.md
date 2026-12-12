# Authentication setup

Every sign-in method ends in one Firebase Authentication account, but the extension never talks to Firebase. It calls the API in `apps/api` (a Firebase Function behind Hosting at `https://extra-domain-filters.web.app/api`), and only the API holds the Identity Toolkit key. Firestore's rules deny every client; the API reads and writes with the Admin SDK.

| Method                    | How it works                                                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email/password            | The popup posts to `/api/auth/sign-up`, `/sign-in` or `/reset`; the API calls Identity Toolkit and returns the session.                                                                                                         |
| Google, Apple and Facebook | The extension opens a tab at `/api/auth/start`, which redirects to the provider. The provider returns to `/api/auth/callback`; the extension sees the tab reach `/api/auth/done` and exchanges a one-time verifier for the session. |

The extension keeps the ID and refresh tokens in local storage and refreshes through `/api/auth/refresh`. Sign-out revokes the refresh tokens.

## Local development

```sh
pnpm emulators
```

That builds the API and starts the Auth (9099), Firestore (8080) and Functions (5001) emulators. To point the extension at them, put this in `.env` and restart `pnpm dev`:

```env
VITE_API_URL=http://127.0.0.1:5001/extra-domain-filters/australia-southeast1/api
```

The emulator reads its key from `apps/api/.secret.local` (a placeholder; the Auth emulator accepts any key). With the emulators running, `pnpm --filter @extra-domain-filters/api smoke` calls every endpoint once. The Auth emulator can't do Google, Apple or Facebook sign-in, so test those against the real project.

## The server key

1. In Google Cloud Console > **APIs & Services > Credentials**, create an API key. Under **API restrictions**, allow only **Identity Toolkit API** and **Token Service API**. Leave application restrictions off: only the function calls it.
2. The project needs the Blaze plan for Functions and Secret Manager. Store the key:

    ```sh
    npx firebase-tools functions:secrets:set IDENTITY_API_KEY
    ```

3. Deploy the API and the Firestore rules, then the website (which carries the `/api` rewrite):

    ```sh
    pnpm deploy:api
    pnpm deploy:hosting
    ```

4. In Firestore, add TTL policies on the `expiresAt` field for the `authFlows`, `rateLimits`, `telemetry` and `sharedSearches` collections, so expired documents get deleted.
5. Once every store runs a build that uses the API, delete the old browser key (the one earlier builds and Hosting's `/__/firebase/init.json` expose), or restrict it to no APIs.

The key never leaves the function. Per-IP and overall rate limits on sign-up, sign-in, password reset and provider sign-in, plus per-user limits on shares and telemetry, cap what anyone can do through the API.

## Firebase baseline

1. Open **Authentication > Sign-in method** and enable **Email/Password**.
2. Configure a password policy of at least eight characters and enable email-enumeration protection.
3. Customize the verification and password-reset emails under **Authentication > Templates**. Sign-up sends the verification email.
4. Under **Authentication > Settings > Authorized domains**, keep `extra-domain-filters.web.app`: the provider callback lives there.

## Provider redirect URI

Google, Apple and Facebook all return to the API, not to Firebase's `/__/auth/handler`. Register this exact URI with each provider:

```text
https://extra-domain-filters.web.app/api/auth/callback
```

If the site moves to a custom domain, set `PUBLIC_API_URL` for the function (in `apps/api/.env`) and register the new callback.

## Google

1. Enable Google under **Authentication > Sign-in method**. Firebase creates a web OAuth client for it.
2. In Google Cloud Console > **APIs & Services > Credentials**, open that web client and add the redirect URI above under **Authorized redirect URIs**.

## Facebook

Facebook's App Secret is stored in Firebase Console only.

1. In [Meta for Developers](https://developers.facebook.com/apps/), create an app with **Facebook Login**. Give it a public name, contact email, privacy-policy URL, data-deletion URL and the app domain `extra-domain-filters.web.app`.
2. In **Facebook Login > Settings**, enable **Client OAuth Login** and **Web OAuth Login**, and add the redirect URI above to **Valid OAuth Redirect URIs**.
3. Copy the App ID and App Secret into **Authentication > Sign-in method > Facebook**.
4. While the app is in development mode, add each tester under the app's roles. Before going live, complete Meta's privacy, data-use and review requirements. The extension asks only for basic identity and email.

## Apple

Apple web sign-in uses a Services ID tied to a primary App ID. The private key is stored in Firebase Console only.

1. In [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/identifiers/list), enable **Sign in with Apple** on a primary App ID.
2. Create a **Services ID** with Sign in with Apple, tied to that App ID. Set the website domain to `extra-domain-filters.web.app` and the return URL to the redirect URI above.
3. Create a Sign in with Apple key. Record the Team ID, Key ID, Services ID and the private key (downloadable once).
4. Enter them in **Authentication > Sign-in method > Apple**.
5. Configure Apple's private email relay for the addresses that send verification and reset emails, so **Hide My Email** users get them.

Apple posts its response to the callback; the API handles both GET and POST.

## Troubleshooting

| Symptom                                        | Check                                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| "Couldn't reach the server"                    | `https://extra-domain-filters.web.app/api/account` should answer 401. If it 404s, deploy the API and hosting. |
| Every sign-in fails with a configuration error | The `IDENTITY_API_KEY` secret is missing, or its API restrictions leave out Identity Toolkit.                 |
| Provider is not enabled                        | Enable it under **Authentication > Sign-in method**.                                                         |
| The provider reports a redirect mismatch       | Compare its redirect URI with the one above, character for character.                                        |
| The sign-in tab stays open with an error       | It names the problem. Close it and try again; each attempt starts fresh.                                     |
