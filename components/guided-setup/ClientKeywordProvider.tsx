'use client';

import { createContext, useContext } from 'react';

const SharedClientKeywords = createContext<string | null>(null);

export const ClientKeywordProvider = SharedClientKeywords.Provider;

export function useSharedClientKeywords(clientId: string): boolean {
    const allowlistedClientId = useContext(SharedClientKeywords);
    return allowlistedClientId !== null && allowlistedClientId.toLowerCase() === clientId.toLowerCase();
}
