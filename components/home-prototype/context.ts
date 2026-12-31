'use client';

import { createContext, useContext } from 'react';
import type { Task } from '@/lib/types';
import type { HomeClient, Period, Person, Role, SearchModel } from '@/lib/home-prototype/types';

export interface HomeActions {
    toggleTask: (taskId: string) => void;
    startTask: (taskId: string) => void;
    openTask: (taskId: string) => void;
    openClient: (clientId: string) => void;
    investigate: (clientId: string) => void;
    newTask: () => void;
    assignToMe: (taskId: string) => void;
    navigate: (href: string) => void;
}

export interface HomeState {
    role: Role;
    user: Person;
    today: string;
    period: Period;
    model: SearchModel;
    tasks: Task[];
    people: Person[];
    clients: HomeClient[];
    /** Completed in this session, shown under "Done today" so they can be reopened. */
    doneToday: string[];
    working: { taskId: string; since: number } | null;
}

export const HomeContext = createContext<{ state: HomeState; actions: HomeActions } | null>(null);

export function useHome() {
    const value = useContext(HomeContext);
    if (!value) throw new Error('useHome outside HomeContext');
    return value;
}
