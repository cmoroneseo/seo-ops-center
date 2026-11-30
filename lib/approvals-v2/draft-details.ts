/**
 * Builds the "Save draft details" patch. Questions are sent only when the list of
 * prompts actually changed, so a title or due-date edit never rewrites questions the
 * client may already have answered (A10 / S2).
 */
export function draftDetailsPatch(input: { title: unknown; dueAt: unknown; questions: unknown }, current: readonly { prompt: string }[]) {
    const prompts = String(input.questions ?? '').split('\n').map(line => line.trim()).filter(Boolean);
    const unchanged = prompts.length === current.length && prompts.every((prompt, index) => prompt === current[index].prompt.trim());
    return {
        title: input.title,
        dueAt: input.dueAt ? new Date(String(input.dueAt)).toISOString() : null,
        ...(unchanged ? {} : { questions: prompts.map(prompt => ({ prompt })) }),
    };
}
