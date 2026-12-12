'use client';
import type { AnchoredItem } from '@/lib/approvals/comment-highlight';
import { useState, useMemo } from 'react';
import { FileText, ChevronLeft, ChevronRight, MessageSquare } from 'lucide-react';
import { ContentDocView } from '@/components/approvals/ContentDocView';
import type { PortalPayload } from '@/lib/approvals/portal-data';
import { APPROVAL_DOC_STATUS_LABELS as labels } from '@/lib/copy/labels';
import { ReviewHeader } from './ReviewHeader';
import { portalDate } from '@/lib/portal/dashboard';

export function SharedDocumentReader({
    clientName,
    batch,
    documents,
}: Pick<PortalPayload, 'clientName' | 'batch' | 'documents'>) {
    const [selected, choose] = useState(documents.length === 1 ? documents[0].id : '');
    const doc = documents.find((d) => d.id === selected);
    const [active, set] = useState<string | null>(null);
    const activeDoc = doc;
    // Highlights come from thread roots only — replies inherit the root's anchor, and
    // rendering one highlight per reply would stack the same span N times.
    const items: AnchoredItem[] = useMemo(() => {
        if (!activeDoc) return [];
        const comments = activeDoc.comments
            .filter((c) => !c.parentId && c.anchor)
            .map<AnchoredItem>((c) => ({
                id: c.id,
                anchor: c.anchor!,
                kind: 'comment',
                resolved: c.status === 'resolved',
            }));
        const suggestions = activeDoc.suggestions
            .filter((s) => s.status === 'pending')
            .map<AnchoredItem>((s) => ({ id: s.id, anchor: s.anchor, kind: 'suggestion' }));
        return [...comments, ...suggestions];
    }, [activeDoc]);

    const threads = useMemo(() => {
        if (!activeDoc) return [];
        const roots = activeDoc.comments.filter((c) => !c.parentId);
        return (
            roots
                .map((root) => ({
                    root,
                    replies: activeDoc.comments.filter((c) => c.parentId && c.threadRootId === root.id),
                }))
                // Sidebar order follows the document, not the clock — a reviewer reads top to
                // bottom, so a thread on paragraph 2 belongs above one on paragraph 9.
                .sort((a, b) => (a.root.anchor?.from ?? 0) - (b.root.anchor?.from ?? 0))
        );
    }, [activeDoc]);

    function highlight(id: string) {
        set(id);
        document.getElementById('thread-' + id)?.scrollIntoView({ block: 'nearest' });
    }
    return (
        <main className="reviewPilot">
            <ReviewHeader client={clientName} />
            <div>
                {doc && documents.length > 1 && (
                    <button className="reviewBack" onClick={() => choose('')}>
                        <ChevronLeft size={16} />
                        All documents
                    </button>
                )}
                <h1>Content review</h1>
                <p>{batch.name} · Read-only</p>
                {doc ? (
                    <div className="readLayout">
                        <article>
                            <div className="reviewMeta">
                                <FileText size={17} />
                                Version {doc.versionNo} · {doc.wordCount.toLocaleString('en-US')} words
                            </div>
                            <h2>{doc.title}</h2>
                            <ContentDocView
                                key={doc.versionId}
                                content={doc.content}
                                editable={false}
                                items={items}
                                activeId={active}
                                onActivate={highlight}
                            />
                        </article>
                        <aside>
                            <h2>Review status</h2>
                            <p>
                                {labels[doc.status]}
                                {doc.decidedByLabel && ' · ' + doc.decidedByLabel}
                                {doc.decidedAt && ' · ' + portalDate(doc.decidedAt)}
                            </p>
                            <p>This link is read-only. Contact your account manager to request changes.</p>
                            <h2>
                                <MessageSquare size={17} /> Comments
                            </h2>
                            {threads.map(({ root, replies }) => (
                                <button
                                    id={'thread-' + root.id}
                                    key={root.id}
                                    className="sharedThread"
                                    aria-pressed={active === root.id}
                                    onClick={() => set(root.id)}
                                >
                                    <strong>{root.authorLabel}</strong>
                                    <p>{root.body}</p>
                                    {replies.map((r) => (
                                        <span key={r.id}>
                                            <b>{r.authorLabel}</b> {r.body}
                                        </span>
                                    ))}
                                </button>
                            ))}
                            {!doc.comments.length && <p>No shared comments.</p>}
                        </aside>
                    </div>
                ) : (
                    <section aria-label="Pages overview">
                        <h2>{documents.length ? 'Shared documents' : 'Nothing to review yet'}</h2>
                        <ul>
                            {documents.map((d) => (
                                <li key={d.id}>
                                    <button
                                        onClick={() => {
                                            choose(d.id);
                                            window.scrollTo(0, 0);
                                        }}
                                    >
                                        <FileText className="reviewFile" size={20} />
                                        <strong>{d.title}</strong>
                                        <span>Version {d.versionNo}</span>
                                        <span>
                                            {labels[d.status]} <ChevronRight size={16} />
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
            </div>
        </main>
    );
}
