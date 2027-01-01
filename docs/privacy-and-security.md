# Privacy and security

What's kept about people, and what to do when someone asks about their data or something goes wrong.

## What's stored

| What                                                         | Where                       | Kept                                     |
| ------------------------------------------------------------ | --------------------------- | ---------------------------------------- |
| Email, name, sign-in method                                  | Firebase Authentication     | Until the account is deleted             |
| Settings, saved searches, blacklist                          | Firestore `users/<id>`      | Until the account is deleted             |
| Shared searches                                              | Firestore `sharedSearches`  | 7 days, or until the account is deleted  |
| Security log: what happened, when, and the random account id | Firestore `auditLog`        | 90 days, also after the account is gone  |
| Usage data, not linked to an account                         | Firestore `telemetry`       | 30 days                                  |
| Rate limits, under a keyed hash                              | Firestore `rateLimits`      | Up to a day, then usually one day more   |

The security log never holds an email, a name, an IP address or a password.

## What people can do themselves

In the extension, under **Preferences > Account**: download their data, delete their account, log out everywhere, and have the verification email sent again. A changed password or a deleted account is always confirmed by email.

## The owner tools

```sh
pnpm admin
```

lists the commands. They run on your computer with your own Google login, so only someone who owns the Firebase project can use them.

### Setting up the owner tools

Once per computer:

```sh
winget install Google.CloudSDK
```

Open a new terminal, then log in with the Google account that owns the project:

```sh
gcloud auth application-default login
gcloud auth application-default set-quota-project extra-domain-filters
```

`pnpm admin report` should now show how many accounts there are. On a shared or lost computer, take the login away with `gcloud auth application-default revoke`.

## When someone asks about their data

The privacy policy promises an answer within 30 days.

1. Check it's them: the request has to come from the account's own email address. If it doesn't, ask them to write from that one. Never ask for a password.
2. Do what they asked:

    | They want              | Run                         |
    | ---------------------- | --------------------------- |
    | A copy of their data   | `pnpm admin export <email>` |
    | Their account deleted  | `pnpm admin delete <email>` |
    | To know who logged in  | `pnpm admin log <email>`    |
    | Their account locked   | `pnpm admin lock <email>`   |

3. Reply to say it's done. After an export, delete the file.

## When something goes wrong

**One account was taken over**

1. `pnpm admin lock <email>` stops it and logs it out everywhere.
2. `pnpm admin log <email>` shows what happened.
3. Once the person has their email account back under control, `pnpm admin unlock <email>` and ask them to reset their password.

**Data may have leaked, or a key or token got out**

1. Write down when you noticed and what you know. Keep adding to it.
2. Replace what leaked, then deploy the API (`pnpm deploy:api`):
    - the server key: make a new one in Google Cloud Console, then `pnpm exec firebase functions:secrets:set IDENTITY_API_KEY`
    - the email token: make a new one in Cloudflare, then `pnpm exec firebase functions:secrets:set SMTP_URL`
3. `pnpm admin logout-all` ends every session, including stolen ones.
4. Work out who was affected and whether it could seriously harm them. Under Australia's [Notifiable Data Breaches scheme](https://www.oaic.gov.au/privacy/notifiable-data-breaches/quick-reference-guide-for-responding-to-data-breaches), organisations covered by the Privacy Act have 30 days at most to assess this, and must tell the regulator and the people affected if serious harm is likely. Many small businesses aren't covered, but telling people promptly is right either way. People in the EU or UK have their own rules with a shorter deadline, so get advice if any are affected.

## Once a month

1. `pnpm admin report`. Look for a jump in `sign_in.failed` or `password.reset_requested`.
2. Look through the **Security** tab of the GitHub repository.
3. Check that **Firestore > Time-to-live** in Google Cloud Console still lists `auditLog`, `authFlows`, `locks`, `rateLimits`, `sharedSearches` and `telemetry`.

This is a practical guide, not legal advice.
