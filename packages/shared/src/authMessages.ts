import type { FederatedAuthProvider } from "./config/auth";

// Local copy of utils/types.ts's isPlainObject — kept here rather than imported
// so this cross-app file has no dependency on extension-only code.
function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface OffscreenAuthRequest {
    provider: FederatedAuthProvider;
    requestId: string;
    target: "offscreen-auth";
    type: "federated-auth:start";
}

export interface AuthPageRequest {
    provider: FederatedAuthProvider;
    requestId: string;
    type: "federated-auth:start";
}

/** Posted by the hosted auth page once it can take requests, so a missing page fails fast. */
export interface AuthBridgeReady {
    type: "federated-auth:ready";
}

export type AuthResponse =
    | { credential: Record<string, unknown>; ok: true; requestId: string }
    | { code?: string; message: string; ok: false; requestId: string };

export function isFederatedAuthProvider(value: unknown): value is FederatedAuthProvider {
    return value === "apple" || value === "facebook" || value === "google";
}

function isRequest(value: unknown): value is AuthPageRequest {
    return (
        isPlainObject(value) &&
        value.type === "federated-auth:start" &&
        typeof value.requestId === "string" &&
        value.requestId.length > 0 &&
        isFederatedAuthProvider(value.provider)
    );
}

export function isOffscreenAuthRequest(value: unknown): value is OffscreenAuthRequest {
    return isRequest(value) && (value as OffscreenAuthRequest).target === "offscreen-auth";
}

export function isAuthPageRequest(value: unknown): value is AuthPageRequest {
    return isRequest(value) && !("target" in value);
}

export function isAuthResponse(value: unknown): value is AuthResponse {
    if (
        !isPlainObject(value) ||
        typeof value.ok !== "boolean" ||
        typeof value.requestId !== "string" ||
        value.requestId.length === 0
    )
        return false;
    return value.ok
        ? isPlainObject(value.credential)
        : typeof value.message === "string" && (value.code === undefined || typeof value.code === "string");
}

export function isAuthBridgeReady(value: unknown): value is AuthBridgeReady {
    return isPlainObject(value) && value.type === "federated-auth:ready";
}

/**
 * The hosted sign-in page's answer when it runs in a tab (`?flow=tab`), which every browser can
 * open. The page posts it to its own window; the extension's content script on that page
 * relays it to the background, which matches `state` to the tab it opened.
 */
export interface TabAuthResult {
    response: AuthResponse;
    type: "federated-auth:tab-result";
}

export function isTabAuthResult(value: unknown): value is TabAuthResult {
    return isPlainObject(value) && value.type === "federated-auth:tab-result" && isAuthResponse(value.response);
}
