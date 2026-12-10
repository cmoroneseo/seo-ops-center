'use client';

import { createContext, createElement, useContext, type ReactNode } from 'react';

const SharedClientKeywords = createContext<string | null>(null);

/**
 * Must be a real component: the workspace layout is a server component, and a
 * bare `Context.Provider` export cannot be rendered across the server/client
 * boundary (React error #306 crashes every client workspace page).
 */
export function ClientKeywordProvider({ value, children }: { value: string | null; children: ReactNode }) {
    return createElement(SharedClientKeywords.Provider, { value }, children);
}

export function useSharedClientKeywords(clientId: string): boolean {
    const allowlistedClientId = useContext(SharedClientKeywords);
    return allowlistedClientId !== null && allowlistedClientId.toLowerCase() === clientId.toLowerCase();
}
