'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useApprovalBack } from './useApprovalBack';
import { ArrowUpRight, Check, ChevronLeft, ClipboardList, Copy, PanelsTopLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { approvalLinkIsLive, archiveApprovalCopy } from '@/lib/approvals-v2/archive-copy';
import { openPageQuestionCounts } from '@/lib/approvals-v2/mockup-anchors.mjs';
import { mockupPages, mockupPayloadSchema } from '@/lib/approvals-v2/mockup';
import { MockupPageBar } from './MockupPageBar';
import { MockupStage, type MockupQuestionState } from './MockupStage';
import { ReviewDialog } from './StaffReviewDialogs';
import { MockupUploadButton } from './MockupUploadButton';
import type { SaveStaffReview, StaffReviewData } from './StaffReviewTypes';

export function MockupReview({ data, refresh, saveReview, act, shareUrl, busy, error, notice }: {
  data: StaffReviewData;
  refresh: () => Promise<void>;
  saveReview: SaveStaffReview;
  act?: (path: string) => Promise<boolean | undefined>;
  shareUrl?: string;
  busy?: boolean;
  error?: string;
  notice?: string;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pageId, setPageId] = useState('page');
  const [focusQuestion, setFocusQuestion] = useState<string | null>(null);
  const [liveQuestions, setLiveQuestions] = useState<MockupQuestionState[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const back = useApprovalBack(data.request.client_id);
  const { request } = data;
  const item = data.items[0];
  const latest = item?.version;
  const versions = data.versions.filter(version => version.item_id === item?.id);
  const version = versions.find(entry => entry.id === selectedId) ?? latest;
  const parsed = mockupPayloadSchema.safeParse(version?.payload);
  const pages = parsed.success ? mockupPages(parsed.data) : [];
  const activePage = pages.find(page => page.id === pageId) ?? pages[0];
  const docUrl = parsed.success ? parsed.data.docUrl : undefined;
  const latestPayload = mockupPayloadSchema.safeParse(latest?.payload);
  const canWrite = data.canWrite && !request.archived_at;
  const liveLink = approvalLinkIsLive(data.link?.state);
  const questions = data.mockupQuestions ?? [];
  const questionCounts = openPageQuestionCounts(pages, (liveQuestions ?? questions).map(question => ({
    mockupPageId: question.mockupPageId,
    addressed: 'addressed' in question ? question.addressed === true : !!('addressedAt' in question && question.addressedAt),
    visibility: 'visibility' in question ? question.visibility : 'client',
    answer: 'answer' in question ? question.answer : null,
  })));
  const canReview = canWrite && !!version && version.id === latest?.id && !data.staffReviewUnavailable;
  const review = version?.id === latest?.id ? item?.staffReview
    : data.staffReviewHistory?.find(entry => entry.item_id === item?.id && entry.version_id === version?.id);
  const viewerUrl = version && activePage ? `/approvals/${request.id}/mockup?version=${version.id}&page=${activePage.id}` : null;
  const shared = !!data.link && !data.link.revokedAt;
  const newer = item?.released_version_id && item.current_version_id !== item.released_version_id;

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

  return <div className="ar-view">
    <div className="ar-container pt-4">
      <Link href={back.href} className="ar-crumb"><ChevronLeft size={15} aria-hidden />{back.label}</Link>
      <header className="ar-page-header flex-wrap">
        <div>
          <h1>{request.title}</h1>
          {(error || notice) && <p role={error ? 'alert' : 'status'} className={error ? 'ar-error mt-2' : 'mt-2 text-sm text-muted-foreground'}>{error || notice}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <span className="inline-flex items-center rounded-full bg-black/[0.05] px-2.5 py-1 text-xs font-medium">{shared ? 'Shared' : 'Not shared'}</span>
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
      <div className="ar-grid mt-4 min-[1081px]:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="min-w-0 space-y-4">
          <section className="ar-card p-4">
            <h2 className="mb-3 text-sm font-semibold">Versions</h2>
            {versions.length > 0 && <ul className="space-y-1">
              {versions.map(entry => <li key={entry.id}>
                <button type="button" className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left ${entry.id === version?.id ? 'border-primary bg-primary/10' : 'border-transparent hover:bg-muted'}`}
                  aria-pressed={entry.id === version?.id} onClick={() => {
                    setSelectedId(entry.id === latest?.id ? null : entry.id);
                    setReviewError('');
                  }}>
                  <span className="font-semibold">Version {entry.version_no}</span>
                  <span className="text-xs text-muted-foreground">{entry.id === latest?.id ? 'Latest' : new Date(entry.created_at).toLocaleDateString()}</span>
                </button>
              </li>)}
            </ul>}
          </section>
          <section className="ar-card space-y-3 p-4">
            <h2 className="text-sm font-semibold">Client link</h2>
            <p className="text-sm text-muted-foreground">One link for every page. Nothing is emailed.</p>
            {shareUrl && <input aria-label="Review link" className="w-full rounded-lg border bg-background px-2 py-1.5 text-sm" readOnly value={shareUrl} onFocus={event => event.target.select()} />}
            {data.link?.expiresAt && shared && <p className="text-xs text-muted-foreground">Expires {new Date(data.link.expiresAt).toLocaleDateString()}</p>}
            {canWrite && act && <div className="flex flex-wrap gap-2">
              {!shared && <Button size="sm" disabled={busy || !data.canSend} onClick={() => void act(request.stage === 'draft' ? 'send' : 'link/issue')}>Create client link</Button>}
              {shared && shareUrl && <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(shareUrl).then(() => setCopied(true)).catch(() => setCopied(false))}><Copy size={14} />{copied ? 'Copied' : 'Copy'}</Button>}
              {shared && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act('link/extend')}>Extend</Button>}
              {shared && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act('link/revoke')}>Revoke</Button>}
              {newer && request.stage === 'sent' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act('release')}>Show this version</Button>}
            </div>}
            {!data.canSend && data.sendReason && <p className="text-xs text-muted-foreground">{data.sendReason}</p>}
            {questions.some(question => question.visibility === 'client' && !question.addressedAt) && <p className="text-sm text-muted-foreground">The client will see open questions on this link.</p>}
            {data.canWrite && <div className="border-t pt-3">
              {request.archived_at
                ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void act?.('unarchive')}>Restore</Button>
                : <Button size="sm" variant="ghost" disabled={busy} onClick={() => setArchiveOpen(true)}>Archive</Button>}
            </div>}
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
        </aside>
        <section className="ar-card -order-1 overflow-hidden min-[1081px]:order-none" aria-label="Design preview">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            {pages.length > 0 ? <MockupPageBar pages={pages} pageId={activePage?.id ?? pages[0].id} onSelect={setPageId}
              canManage={!!canWrite && !!item && !!latest && version?.id === latest.id}
              target={item && latest ? { requestId: request.id, itemId: item.id, expectedVersionId: latest.id } : undefined}
              questionCounts={questionCounts}
              onSaved={async () => { setSelectedId(null); await refresh(); }} />
              : <h2 className="flex items-center gap-2 text-sm font-semibold"><PanelsTopLeft size={16} />Design</h2>}
            <div className="flex flex-wrap gap-2">
              {docUrl && <Button size="sm" variant="ghost" asChild><a href={docUrl} target="_blank" rel="noopener noreferrer">Spec document<ArrowUpRight size={14} /></a></Button>}
              {viewerUrl && <Button size="sm" variant="ghost" asChild><a href={viewerUrl} target="_blank" rel="noopener noreferrer">Open viewer<ArrowUpRight size={14} /></a></Button>}
            </div>
          </div>
          {version && activePage ? <MockupStage key={version.id} pageIds={pages.map(page => page.id)} pageId={activePage.id}
            src={id => {
              const base = `/approvals/${request.id}/mockup?version=${version.id}&page=${id}`;
              return focusQuestion && id === activePage.id ? `${base}&focus=${encodeURIComponent(focusQuestion)}` : base;
            }} title={activePage.title}
            onOpenPage={(nextPage, questionId) => { setFocusQuestion(questionId); setPageId(nextPage); }}
            onQuestions={setLiveQuestions}
            className="h-[76dvh] min-h-[480px]" />
            : <p className="p-6 text-sm text-muted-foreground">No version is available.</p>}
        </section>
      </div>
    </div>
    {archiveOpen && <ReviewDialog title="Archive this approval" description={archiveApprovalCopy(liveLink)} onClose={() => { if (!busy) setArchiveOpen(false); }}>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => setArchiveOpen(false)}>Cancel</Button>
        <Button type="button" disabled={busy} onClick={() => { setArchiveOpen(false); void act?.('archive'); }}>Archive</Button>
      </div>
    </ReviewDialog>}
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
