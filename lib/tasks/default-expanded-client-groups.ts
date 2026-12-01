export function defaultExpandedClientGroups(groupNames: readonly string[]): Set<string> {
    return new Set(groupNames.slice(0, 1));
}
