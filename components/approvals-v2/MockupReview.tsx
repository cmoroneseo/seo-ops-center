'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Check, ChevronLeft, ClipboardList, LockKeyhole, MessageSquare, PanelsTopLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { mockupPayloadSchema } from '@/lib/approvals-v2/mockup';
import { AgencyComments } from './AgencyComments';
import { ReviewDialog } from './StaffReviewDialogs';
import { MockupUploadButton } from './MockupUploadButton';
import type { SaveStaffReview, StaffReviewData } from './StaffReviewTypes';

export function MockupReview({ data, refresh, saveReview }: {
  data: StaffReviewData;
  refresh: () => Promise<void>;
  saveReview: SaveStaffReview;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [comment, setComment] = useState('');
  const [commentError, setCommentError] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const { request } = data;
  const item = data.items[0];
  const latest = item?.version;
  const versions = data.versions.filter(version => version.item_id === item?.id);
  const version = versions.find(entry => entry.id === selectedId) ?? latest;
  const parsed = mockupPayloadSchema.safeParse(version?.payload);
  const docUrl = parsed.success ? parsed.data.docUrl : undefined;
  const latestPayload = mockupPayloadSchema.safeParse(latest?.payload);
  const canWrite = data.canWrite && !request.archived_at;
  const canReview = canWrite && !!version && version.id === latest?.id && !data.staffReviewUnavailable;
  const review = version?.id === latest?.id ? item?.staffReview
    : data.staffReviewHistory?.find(entry => entry.item_id === item?.id && entry.version_id === version?.id);
  const comments = data.comments?.filter(entry => entry.version_id === version?.id) ?? [];
  const viewerUrl = version ? `/approvals/${request.id}/mockup?version=${version.id}` : null;

  async function decide(decision: 'approved' | 'changes_requested', note?: string) {
    if (!item || !version || !canReview) return;
    setReviewBusy(true);
    setReviewError('');
    try {
      await saveReview({ itemId: item.id, versionId: version.id, decision, note });
      setNoteOpen(false);
    } catch (cause) {
      setReviewError(cause instanceof Error ? cause.message : 'Review could not be saved.');
    } finally {
      setReviewBusy(false);
    }
  }

  async function addComment() {
    if (!version || !comment.trim()) return;
    setCommentBusy(true);
    setCommentError('');
    try {
      const result = await fetch(`/api/approval-requests/${request.id}/comments`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId: version.id, body: comment }),
      });
      if (!result.ok) throw new Error((await result.json()).error || 'Comment could not be saved.');
      setComment('');
      await refresh();
    } catch (cause) {
      setCommentError(cause instanceof Error ? cause.message : 'Comment could not be saved.');
    } finally {
      setCommentBusy(false);
    }
  }

  return <div className="ar-view">
    <div className="ar-container pt-4">
      <Link href="/approvals" className="ar-crumb"><ChevronLeft size={15} aria-hidden />Approvals</Link>
      <header className="ar-page-header flex-wrap">
        <div>
          <h1>{request.title}</h1>
          <div className="mt-2 flex flex-wrap gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold"><LockKeyhole size={12} />Staff only</span>
            {request.clients && <Link className="rounded-full border px-2.5 py-1 text-xs font-semibold hover:underline" href={`/workspace/${request.client_id}`}>{request.clients.name}</Link>}
            {request.task_id && <Link className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold hover:underline" href={`/tasks?task=${request.task_id}`}>
              <ClipboardList size={13} />{request.task?.title ?? 'Linked task'}
            </Link>}
          </div>
        </div>
        {canWrite && item && latest && <MockupUploadButton
          key={latest.id}
          version={{ requestId: request.id, itemId: item.id, expectedVersionId: latest.id }}
          docUrl={latestPayload.success ? latestPayload.data.docUrl : undefined}
          onUploaded={async () => { setSelectedId(null); await refresh(); }}
        />}
      </header>
      <div className="ar-grid mt-4">
        <aside className="min-w-0 space-y-4">
          <section className="ar-card p-4">
            <h2 className="mb-3 text-sm font-semibold">Versions</h2>
            {versions.length > 0 && <ul className="space-y-1">
              {versions.map(entry => <li key={entry.id}>
                <button type="button" className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left ${entry.id === version?.id ? 'border-primary bg-primary/10' : 'border-transparent hover:bg-muted'}`}
                  aria-pressed={entry.id === version?.id} onClick={() => {
                    setSelectedId(entry.id === latest?.id ? null : entry.id);
                    setReviewError('');
                    setCommentError('');
                    setComment('');
                  }}>
                  <span className="font-semibold">Version {entry.version_no}</span>
                  <span className="text-xs text-muted-foreground">{entry.id === latest?.id ? 'Latest' : new Date(entry.created_at).toLocaleDateString()}</span>
                </button>
              </li>)}
            </ul>}
          </section>
          <section className="ar-card space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Staff decision</h2>
              <span className="rounded-full border px-2 py-0.5 text-xs font-medium">{review?.decision === 'approved' ? 'Approved' : review?.decision === 'changes_requested' ? 'Changes requested' : 'Pending'}</span>
            </div>
            {review && <div className="space-y-1 text-sm">
              <p className="text-xs text-muted-foreground">{review.reviewer_name ?? 'Staff reviewer'} · {new Date(review.created_at).toLocaleDateString()}</p>
              {review.note && <p className="whitespace-pre-wrap break-words">{review.note}</p>}
            </div>}
            {data.staffReviewUnavailable && <p role="alert" className="ar-error">Staff decisions could not be loaded.</p>}
            {reviewError && !noteOpen && <p role="alert" className="ar-error">{reviewError}</p>}
            {canReview && <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={reviewBusy} onClick={() => void decide('approved')}><Check size={15} />Approve</Button>
              <Button size="sm" variant="outline" disabled={reviewBusy} onClick={() => { setReviewError(''); setNoteOpen(true); }}>Request changes</Button>
            </div>}
          </section>
          {version && <div className="ar-card space-y-3 p-3">
            <AgencyComments key={version.id} requestId={request.id} comments={comments} currentImages={{}} canWrite={canWrite} refresh={() => void refresh().catch(() => setCommentError('Comments could not be refreshed.'))} staff />
            {canWrite && <form className="space-y-2 p-1" onSubmit={event => { event.preventDefault(); void addComment(); }}>
              <label className="block text-sm font-semibold">Add a comment
                <textarea rows={3} maxLength={4000} required className="mt-1 block w-full rounded-lg border border-input bg-background p-2 font-normal" value={comment} onChange={event => setComment(event.target.value)} />
              </label>
              <Button size="sm" variant="outline" disabled={commentBusy || !comment.trim()}><MessageSquare size={14} />Post comment</Button>
            </form>}
            {commentError && <p className="ar-error" role="alert">{commentError}</p>}
          </div>}
        </aside>
        <section className="ar-card -order-1 overflow-hidden min-[1081px]:order-none" aria-label="Design preview">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><PanelsTopLeft size={16} />Design preview</h2>
            <div className="flex flex-wrap gap-2">
              {docUrl && <Button size="sm" variant="ghost" asChild><a href={docUrl} target="_blank" rel="noopener noreferrer">Spec document<ArrowUpRight size={14} /></a></Button>}
              {viewerUrl && <Button size="sm" variant="ghost" asChild><a href={viewerUrl} target="_blank" rel="noopener noreferrer">Open viewer<ArrowUpRight size={14} /></a></Button>}
            </div>
          </div>
          {viewerUrl ? <iframe key={viewerUrl} src={viewerUrl} title="Mockup viewer" className="block h-[70dvh] min-h-[420px] w-full border-0" />
            : <p className="p-6 text-sm text-muted-foreground">No version is available.</p>}
        </section>
      </div>
    </div>
    {noteOpen && <ReviewDialog title="Request changes" description="Add a note for the team reviewing this version." onClose={() => { if (!reviewBusy) setNoteOpen(false); }}>
      <form className="ar-form" onSubmit={event => {
        event.preventDefault();
        const note = String(new FormData(event.currentTarget).get('note') ?? '').trim();
        if (!note) { setReviewError('Enter a note before requesting changes.'); return; }
        void decide('changes_requested', note);
      }}>
        <label>Change note<textarea name="note" required maxLength={4000} rows={4} /></label>
        {reviewError && <p role="alert" className="ar-error">{reviewError}</p>}
        <Button disabled={reviewBusy}>{reviewBusy ? 'Saving…' : 'Request changes'}</Button>
      </form>
    </ReviewDialog>}
  </div>;
}
