'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { openPageQuestionCounts } from '@/lib/approvals-v2/mockup-anchors.mjs';
import { loadVisitedPages, nextMockupPageId, rememberVisitedPage } from '@/lib/approvals-v2/mockup-frame';
import type { PublicMockupQuestion } from '@/lib/approvals-v2/mockup-questions';
import { mockupReviewProgress } from '@/lib/approvals-v2/mockup-review-progress';

export type { PublicMockupQuestion };
import { MockupPageSwitcher } from './MockupPageSwitcher';
import { MockupReviewTour } from './MockupReviewTour';
import { MockupStage, type MockupQuestionState } from './MockupStage';
import { browserLocalStorage, buildMockupReviewTourSteps, readTourSeen, shouldAutoStartMockupTour, writeTourSeen } from './mockup-review-tour';

export interface PublicMockupView {
  itemType: 'mockup';
  state: 'active' | 'expired' | 'revoked';
  clientName: string;
  title: string;
  expiresAt: string | null;
  items: {
    id: string;
    status: 'pending' | 'approved' | 'changes_requested';
    locked: boolean;
    version: { id: string; versionNo: number; payload: { pages?: { id: string; title: string }[] } };
    decision?: { decision: string; comment: string | null } | null;
  }[];
  questions?: PublicMockupQuestion[];
}

const field = 'h-11 w-full rounded-xl border border-black/10 bg-white px-3 text-base text-[#1A1A1A] outline-none transition-colors focus:border-[#104CFA]';

export function PublicMockupReview({ token, view, initialPageId, questions = view.questions ?? [] }: {
  token: string;
  view: PublicMockupView;
  initialPageId?: string;
  questions?: PublicMockupQuestion[];
}) {
  const item = view.items[0];
  const pages = item?.version.payload.pages?.length ? item.version.payload.pages : [{ id: 'page', title: 'Design' }];
  const start = pages.some(page => page.id === initialPageId) ? initialPageId! : pages[0]?.id ?? 'page';
  const pageIds = pages.map(page => page.id);
  const [pageId, setPageId] = useState(start);
  const [visited, setVisited] = useState<string[]>([start]);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(item?.status === 'approved' || item?.status === 'changes_requested' ? item.status : '');
  const key = useRef(typeof crypto !== 'undefined' ? crypto.randomUUID() : 'review');
  const [tourOpen, setTourOpen] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [focusQuestion, setFocusQuestion] = useState<string | null>(null);
  const [liveQuestions, setLiveQuestions] = useState<MockupQuestionState[] | null>(null);
  const tourDismissed = useRef(false);
  const tourSteps = useMemo(
    () => buildMockupReviewTourSteps({ pageCount: pages.length, questionCount: questions.length }),
    [pages.length, questions.length],
  );

  useEffect(() => {
    if (!previewReady || tourDismissed.current) return;
    const status = item?.status === 'pending' || item?.status === 'approved' || item?.status === 'changes_requested' ? item.status : '';
    if (!shouldAutoStartMockupTour({ state: view.state, status, seen: readTourSeen(browserLocalStorage(), token) })) return;
    setTourOpen(true);
  }, [item?.status, previewReady, token, view.state]);

  function dismissTour() {
    tourDismissed.current = true;
    writeTourSeen(browserLocalStorage(), token);
    setTourOpen(false);
  }

  const seenKey = `mockup-review-seen:${token}`;
  const pageKey = pageIds.join('|');
  const skipSave = useRef(true);
  useEffect(() => {
    if (view.state !== 'active') return;
    let stored: string | null = null;
    try { stored = sessionStorage.getItem(seenKey); } catch { stored = null; }
    setVisited(loadVisitedPages(stored, pageKey.split('|'), start));
  }, [pageKey, seenKey, start, view.state]);
  useEffect(() => {
    if (skipSave.current) { skipSave.current = false; return; }
    if (view.state !== 'active') return;
    try { sessionStorage.setItem(seenKey, JSON.stringify(visited)); } catch { /* Private browsing can block storage. */ }
  }, [seenKey, visited, view.state]);

  useEffect(() => {
    if (view.state !== 'active') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('page') === pageId) return;
    url.searchParams.set('page', pageId);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [pageId, view.state]);

  if (view.state !== 'active' || !item) {
    return <main className="grid min-h-dvh place-items-center bg-[#F6F6F3] px-6 text-[#1A1A1A]">
      <div className="max-w-md text-center">
        <h1 className="text-3xl font-semibold tracking-tight">This link has expired</h1>
        <p className="mt-3 text-[#3F3F3A]">Ask the team for a new one if you still need to review these pages.</p>
      </div>
    </main>;
  }

  const viewer = (id: string) => {
    const base = `/api/public/approvals/${encodeURIComponent(token)}/mockup?page=${encodeURIComponent(id)}`;
    return focusQuestion && id === pageId ? `${base}&focus=${encodeURIComponent(focusQuestion)}` : base;
  };
  const pageTitle = pages.find(page => page.id === pageId)?.title ?? 'Design';
  const nextId = nextMockupPageId(pageIds, pageId);
  const reviewQuestions = liveQuestions ?? questions;
  const questionCounts = openPageQuestionCounts(pages, reviewQuestions.map(question => ({
    mockupPageId: question.mockupPageId,
    addressed: question.addressed === true,
    visibility: 'visibility' in question && question.visibility === 'dismissed' ? 'dismissed' : 'client',
    answer: question.answer ?? null,
  })));
  const progress = mockupReviewProgress({
    pageCount: pages.length,
    visitedCount: visited.length,
    questions: reviewQuestions,
  });

  function choose(id: string) {
    if (id === pageId || !pageIds.includes(id)) return;
    setPageId(id);
    setVisited(current => rememberVisitedPage(current, id, pageIds));
  }

  async function submit(decision: 'approved' | 'changes_requested') {
    const respondentName = name.trim();
    if (!respondentName) { setError('Enter your name.'); return; }
    if (decision === 'changes_requested' && !asking) { setAsking(true); setError(''); return; }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/public/approvals/${encodeURIComponent(token)}/submit`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemType: 'mockup', respondentName, idempotencyKey: key.current,
          displayedVersionIds: [item.version.id], answers: [],
          decisions: [{ itemId: item.id, versionId: item.version.id, decision, comment: note.trim() || undefined }],
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'Could not send your response.');
      setDone(decision);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send your response.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="h-dvh overflow-hidden bg-[#F6F6F3] text-[#1A1A1A]">
    <div inert={tourOpen || undefined} className={`mx-auto flex h-full max-w-[1440px] flex-col px-4 pt-4 sm:px-8 sm:pt-8 ${asking ? 'pb-64 sm:pb-52' : 'pb-32 sm:pb-24'}`}>
      <header className="mb-3 flex shrink-0 flex-col gap-3 sm:mb-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <p className="text-sm text-[#3F3F3A]">{view.clientName}</p>
          <h1 className="mt-0.5 text-balance text-xl font-semibold tracking-tight sm:mt-1 sm:text-[1.75rem]">{view.title}</h1>
          <button type="button" onClick={() => setTourOpen(true)} className="mt-1 inline-flex h-8 items-center rounded-full px-2.5 text-sm font-medium text-[#3F3F3A] hover:bg-black/[0.05] hover:text-[#1A1A1A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#104CFA]">
            How to review
          </button>
        </div>
        <MockupPageSwitcher pages={pages} pageId={pageId} onSelect={choose} visited={visited} anchor="pages" questionCounts={questionCounts} />
      </header>
      <div className="mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 sm:mb-3">
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.percent}
          aria-label={progress.summary}
          className="h-1.5 min-w-[8rem] flex-1 overflow-hidden rounded-full bg-black/[0.08]"
        >
          <div
            className={`h-full rounded-full transition-[width,background-color] duration-300 ease-out ${progress.complete ? 'bg-emerald-600' : 'bg-[#104CFA]'}`}
            style={{ width: `${progress.percent}%` }}
          />
        </div>
        <p className={`min-w-0 text-xs sm:text-sm ${progress.complete ? 'font-medium text-emerald-700' : 'text-[#3F3F3A]'}`}>{progress.summary}</p>
      </div>
      <div data-tour="annotate" className="relative min-h-0 flex-1 overflow-hidden rounded-2xl bg-white shadow-[0_1px_1px_rgba(0,0,0,0.04),0_16px_40px_rgba(0,0,0,0.06)]">
        <MockupStage pageIds={pages.map(page => page.id)} pageId={pageId} src={viewer} title={pageTitle} className="h-full"
          onReady={() => setPreviewReady(true)}
          onOpenPage={(nextPage, questionId) => { setFocusQuestion(questionId); choose(nextPage); }}
          onQuestions={setLiveQuestions} />
      </div>
    </div>
    <div data-tour="decision" inert={tourOpen || undefined} className="fixed inset-x-0 bottom-0 border-t border-black/[0.08] bg-[#F6F6F3]/95 px-4 py-2.5 backdrop-blur sm:px-8 sm:py-3.5">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-2.5">
        {nextId && <div className="flex justify-end">
          <button type="button" onClick={() => choose(nextId)} className="inline-flex h-10 items-center gap-1 rounded-full px-3 text-sm font-medium text-[#104CFA] hover:bg-[#104CFA]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#104CFA]">
            Next page<ChevronRight size={16} aria-hidden />
          </button>
        </div>}
        {done ? <p className="flex items-center gap-2 text-base font-medium"><Check size={18} aria-hidden />{done === 'approved' ? 'Approved. Thank you.' : 'Changes requested. The team has your note.'}</p> : <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <label className="flex min-w-0 flex-1 items-center gap-3 text-sm font-medium">
              <span className="shrink-0">Your name</span>
              <input className="h-11 min-w-0 flex-1 rounded-xl border border-black/10 bg-white px-3 text-base text-[#1A1A1A] outline-none transition-colors focus:border-[#104CFA] sm:max-w-sm" value={name} maxLength={120} autoComplete="name" onChange={event => setName(event.target.value)} />
            </label>
            <div className="flex shrink-0 gap-2">
              <button type="button" disabled={busy} onClick={() => void submit('approved')} className="h-11 flex-1 rounded-full bg-neutral-950 px-5 text-sm font-medium text-white disabled:opacity-50 sm:flex-none">Approve</button>
              <button type="button" disabled={busy} onClick={() => void submit('changes_requested')} className="h-11 flex-1 rounded-full px-5 text-sm font-medium text-neutral-950 disabled:opacity-50 sm:flex-none">{asking ? 'Send' : 'Request changes'}</button>
            </div>
          </div>
          {asking && <label className="block text-sm font-medium">What should change? <span className="font-normal text-[#3F3F3A]">Optional</span>
            <textarea className={`${field} mt-1.5 min-h-20 py-2`} rows={2} maxLength={4000} value={note} onChange={event => setNote(event.target.value)} />
          </label>}
        </>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    </div>
    <MockupReviewTour open={tourOpen} steps={tourSteps} onClose={dismissTour} />
  </main>;
}
