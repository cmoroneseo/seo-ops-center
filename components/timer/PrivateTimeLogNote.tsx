export function PrivateTimeLogNote({ note }: { note?: string | null }) {
    if (!note) return null;

    return (
        <p className="mt-1 text-xs text-muted-foreground">
            <span className="font-medium">Private note</span>
            {' · Stays in SEO Ops and is never sent to Basecamp.'}
            <span className="block whitespace-pre-wrap wrap-anywhere">{note}</span>
        </p>
    );
}
