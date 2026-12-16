interface ImportableTodo {
    id: number;
    completed: boolean;
}

/** To-dos a person can pick: open in Basecamp and not already imported into SEO Ops. */
export function importableTodos<T extends ImportableTodo>(todos: T[], alreadyImported: ReadonlySet<number>): T[] {
    return todos.filter(todo => !todo.completed && !alreadyImported.has(todo.id));
}

/** "3 tasks" when the count is known, nothing when Basecamp has not told us. */
export function taskCountLabel(count: number | null | undefined): string {
    if (typeof count !== 'number' || !Number.isFinite(count)) return '';
    return count + (count === 1 ? ' task' : ' tasks');
}
