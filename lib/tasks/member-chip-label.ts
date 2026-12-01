export function memberChipLabel(name: string): string {
    const label = name.trim();
    return /^\S+@\S+$/.test(label) ? label.split('@')[0] : label || 'Team member';
}
