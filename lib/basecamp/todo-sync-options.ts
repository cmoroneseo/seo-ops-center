import type { TodoSyncOptions } from './todo-sync';

export function basecampTodoSyncOptions(): TodoSyncOptions {
    return { clearAppDueDateWhenBasecampHasNone: process.env.BASECAMP_NULL_DUE_CLEARS_APP_DATE === 'true' };
}
