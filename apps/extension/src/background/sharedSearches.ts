import type { SharedSearch } from "../domain/searches/model";
import { api, ApiError, publicApi } from "../infrastructure/api/client";

export async function createSharedSearch(params: string): Promise<SharedSearch> {
    try {
        return await api<SharedSearch>("POST", "/shares", { params });
    } catch (error) {
        if (error instanceof ApiError && error.status === 401) throw new Error("Log in to create a hosted share link.");
        throw error;
    }
}

export async function getSharedSearch(id: string): Promise<SharedSearch | undefined> {
    try {
        return await publicApi<SharedSearch>("GET", `/shares/${encodeURIComponent(id)}`);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) return undefined;
        throw error;
    }
}
