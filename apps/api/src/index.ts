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
// Where this API is reached from outside: Hosting's /api rewrite, or the emulator's URL in .env.local.
const PUBLIC_API_URL = defineString("PUBLIC_API_URL", { default: "https://extra-domain-filters.web.app/api" });

type Handler = (request: Request, response: Response, params: string[]) => Promise<unknown>;

const key = () => API_KEY.value();
const url = () => PUBLIC_API_URL.value();

// [method, path pattern, handler]. A handler's return value is sent as JSON; undefined is 204.
const ROUTES: Array<[string, RegExp, Handler]> = [
    ["POST", /^\/auth\/sign-up$/, request => auth.signUp(request, key())],
    ["POST", /^\/auth\/sign-in$/, request => auth.signIn(request, key())],
    ["POST", /^\/auth\/reset$/, request => auth.resetPassword(request, key())],
    ["POST", /^\/auth\/refresh$/, request => auth.refreshSession(request, key())],
    ["POST", /^\/auth\/sign-out$/, request => auth.signOut(request)],
    ["GET", /^\/auth\/start$/, (request, response) => auth.startProviderSignIn(request, response, key(), url())],
    ["GET", /^\/auth\/callback$/, (request, response) => auth.finishProviderSignIn(request, response, key(), url())],
    ["POST", /^\/auth\/callback$/, (request, response) => auth.finishProviderSignIn(request, response, key(), url())],
    ["GET", /^\/auth\/done$/, async (request, response) => auth.donePage(request, response)],
    ["POST", /^\/auth\/exchange$/, request => auth.exchangeProviderSignIn(request)],
    ["GET", /^\/account$/, request => auth.account(request)],
    ["GET", /^\/sync\/settings$/, request => data.readSettings(request)],
    ["PUT", /^\/sync\/settings$/, request => data.writeSettings(request)],
    ["GET", /^\/sync\/(\w+)$/, (request, _, [name]) => data.readRecords(request, data.collectionName(name))],
    ["PUT", /^\/sync\/(\w+)$/, (request, _, [name]) => data.writeRecords(request, data.collectionName(name))],
    ["POST", /^\/shares$/, request => data.createShare(request)],
    ["GET", /^\/shares\/([^/]+)$/, (_, __, [id]) => data.readShare(id)],
    ["POST", /^\/telemetry$/, request => data.writeTelemetry(request)],
];

export const api = onRequest(
    { region: "australia-southeast1", secrets: [API_KEY], maxInstances: 10, memory: "256MiB", timeoutSeconds: 30 },
    async (request, response) => {
        response.setHeader("Cache-Control", "no-store");
        // Hosting sends /api/…; the function's own URL and the emulator send the rest.
        const path = request.path.replace(/^\/api(?=\/)/, "");
        try {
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
