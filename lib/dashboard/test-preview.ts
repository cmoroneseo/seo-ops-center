import type { TimelineItem } from '../change-log/types';

export function testPreview(items: readonly TimelineItem[]) {
    const running = items.filter(item => item.nextCheckOn)
        .sort((a, b) => a.nextCheckOn!.localeCompare(b.nextCheckOn!));
    const recent = items.filter(item => !item.nextCheckOn && item.headlineDays)
        .sort((a, b) => b.liveOn.localeCompare(a.liveOn));
    return { active: running.length, preview: [...running, ...recent].slice(0, 3) };
}
