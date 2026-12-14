import { savedSearchConsoleNote, type SavedSearchConsole } from '@/lib/campaign-workspace/freshness';

/**
 * Freshness line for saved-only Search Console data (owner redesign). Renders
 * nothing in Classic, which never sets `saved`. The literal neutrals are
 * remapped to theme tokens by the redesign stylesheet, so light and dark both work.
 */
export function SavedDataNote({ saved, today }: { saved?: SavedSearchConsole; today: string }) {
    const note = savedSearchConsoleNote(saved, today);
    if (!note) return null;
    return (
        <p data-saved-data={note.tone} className="mt-2 text-[12px] leading-5 text-[#52525b]">
            {note.text}
        </p>
    );
}
