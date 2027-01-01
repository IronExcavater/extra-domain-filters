// The extension's only backend. It holds the Firebase web API key (a secret here, never in
// the extension) and is the only thing that touches Firestore: the rules deny every client.
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { defineSecret, defineString } from "firebase-functions/params";
import { onRequest, type Request, type Response } from "firebase-functions/https";

import * as auth from "./auth.js";
import * as data from "./data.js";
import { ApiError } from "./http.js";

initializeApp();
getFirestore().settings({ ignoreUndefinedProperties: true });

const API_KEY = defineSecret("IDENTITY_API_KEY");
const SMTP_URL = defineSecret("SMTP_URL");
// Where this API is reached from outside: the function's own run.app URL (not a Hosting rewrite,
// so the caller's address can be trusted; see clientIp), or the emulator's URL in .env.local.
const PUBLIC_API_URL = defineString("PUBLIC_API_URL", {
    default: "https://api-545632371936.australia-southeast1.run.app",
});

const BROWSER_PAGES = /^\/auth\/(start|callback|done|action)$/;
const EXTENSION_ORIGIN = /^(chrome-extension|moz-extension|safari-web-extension):\/\/[\w.-]+$/;

type Handler = (request: Request, response: Response, params: string[]) => Promise<unknown>;

const key = () => API_KEY.value();
const url = () => PUBLIC_API_URL.value();
const mail = () => ({ apiUrl: url(), smtpUrl: SMTP_URL.value() });

// [method, path pattern, handler]. A handler's return value is sent as JSON; undefined is 204.
const ROUTES: Array<[string, RegExp, Handler]> = [
    ["POST", /^\/auth\/sign-up$/, request => auth.signUp(request, key(), mail())],
    ["POST", /^\/auth\/sign-in$/, request => auth.signIn(request, key())],
    ["POST", /^\/auth\/reset$/, request => auth.resetPassword(request, mail())],
    ["POST", /^\/auth\/refresh$/, request => auth.refreshSession(request, key())],
    ["POST", /^\/auth\/sign-out$/, request => auth.signOut(request)],
    ["GET", /^\/auth\/start$/, (request, response) => auth.startProviderSignIn(request, response, key(), url())],
    ["GET", /^\/auth\/callback$/, (request, response) => auth.finishProviderSignIn(request, response, key(), url())],
    ["POST", /^\/auth\/callback$/, (request, response) => auth.finishProviderSignIn(request, response, key(), url())],
    ["GET", /^\/auth\/done$/, async (request, response) => auth.donePage(request, response)],
    ["GET", /^\/auth\/action$/, (request, response) => auth.emailAction(request, response, key(), mail())],
    ["POST", /^\/auth\/action$/, (request, response) => auth.emailAction(request, response, key(), mail())],
    ["POST", /^\/auth\/verify-email$/, request => auth.resendVerification(request, mail())],
    ["POST", /^\/auth\/exchange$/, request => auth.exchangeProviderSignIn(request)],
    ["GET", /^\/account$/, request => auth.account(request)],
    ["DELETE", /^\/account$/, request => auth.deleteAccount(request, mail())],
    ["GET", /^\/account\/export$/, request => auth.downloadData(request)],
    ["GET", /^\/sync\/settings$/, request => data.readSettings(request)],
    ["PUT", /^\/sync\/settings$/, request => data.writeSettings(request)],
    ["GET", /^\/sync\/(\w+)$/, (request, _, [name]) => data.readRecords(request, data.collectionName(name))],
    ["PUT", /^\/sync\/(\w+)$/, (request, _, [name]) => data.writeRecords(request, data.collectionName(name))],
    ["POST", /^\/shares$/, request => data.createShare(request)],
    ["GET", /^\/shares\/([^/]+)$/, (_, __, [id]) => data.readShare(id)],
    ["POST", /^\/telemetry$/, request => data.writeTelemetry(request)],
];

export const api = onRequest(
    {
        region: "australia-southeast1",
        secrets: [API_KEY, SMTP_URL],
        maxInstances: 10,
        memory: "256MiB",
        timeoutSeconds: 30,
    },
    async (request, response) => {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
        const path = request.path;
        try {
            // Only the extension calls the JSON endpoints. A web page's request carries its own
            // origin; the provider pages (start, callback, done) are browser navigations.
            const origin = request.headers.origin;
            if (origin && !BROWSER_PAGES.test(path) && !EXTENSION_ORIGIN.test(origin)) {
                throw new ApiError(403, "FORBIDDEN", "This API is only for the Extra Domain Filters extension.");
            }
            for (const [method, pattern, handler] of ROUTES) {
                const match = pattern.exec(path);
                if (!match || method !== request.method) continue;
                const result = await handler(request, response, match.slice(1));
                if (response.headersSent) return;
                if (result === undefined) response.status(204).end();
                else response.status(200).json(result);
                return;
            }
            throw new ApiError(404, "NOT_FOUND", "No such endpoint.");
        } catch (error) {
            if (!(error instanceof ApiError)) console.error(error);
            const known = error instanceof ApiError ? error : new ApiError(500, "INTERNAL", "Something went wrong.");
            if (!response.headersSent) {
                response.status(known.status).json({ error: { code: known.code, message: known.message } });
            }
        }
    },
);
