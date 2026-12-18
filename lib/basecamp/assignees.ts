export function personIdsOf(assignees: Array<{ id: number | string }> | null | undefined): number[] {
    const ids: number[] = [];
    for (const assignee of assignees ?? []) {
        const id = Number(assignee?.id);
        if (Number.isSafeInteger(id) && id > 0) ids.push(id);
    }
    return ids;
}

export function mappedAssigneeIds(
    assignees: Array<{ id: number | string }> | null | undefined,
    assigneesByPerson: Map<number, string>,
): string[] {
    return Array.from(new Set(
        (assignees ?? [])
            .map(assignee => assigneesByPerson.get(Number(assignee?.id)))
            .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ));
}
