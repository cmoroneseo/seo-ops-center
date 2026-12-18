'use client';

import { useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { MockupPageSwitcher } from './MockupPageSwitcher';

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
}

const field = 'h-11 w-full rounded-xl border border-black/10 bg-white px-3 text-base outline-none focus-visible:border-neutral-950';

export function PublicMockupReview({ token, view }: { token: string; view: PublicMockupView }) {
  const item = view.items[0];
  const pages = item?.version.payload.pages?.length ? item.version.payload.pages : [{ id: 'page', title: 'Design' }];
  const [pageId, setPageId] = useState(pages[0]?.id ?? 'page');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(item?.status === 'approved' || item?.status === 'changes_requested' ? item.status : '');
  const key = useRef(typeof crypto !== 'undefined' ? crypto.randomUUID() : 'mockup-review');
  if (view.state !== 'active' || !item) {
    return <main className="grid min-h-dvh place-items-center bg-[#F6F6F3] px-6 text-[#1A1A1A]">
      <div className="max-w-md text-center">
        <h1 className="text-3xl font-semibold tracking-tight">This link has expired</h1>
        <p className="mt-3 text-[#5C5C57]">Ask the team for a new one if you still need to review these pages.</p>
      </div>
    </main>;
  }
  const viewer = `/api/public/approvals/${encodeURIComponent(token)}/mockup?page=${encodeURIComponent(pageId)}`;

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

  return <main className="min-h-dvh bg-[#F6F6F3] text-[#1A1A1A]">
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-4 pb-36 pt-8 sm:px-8">
      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm text-[#5C5C57]">{view.clientName}</p>
          <h1 className="mt-1 text-[1.75rem] font-semibold tracking-tight">{view.title}</h1>
        </div>
        <MockupPageSwitcher pages={pages} pageId={pageId} onSelect={id => { setReady(false); setPageId(id); }} />
      </header>
      <div className="relative min-h-[68dvh] flex-1 overflow-hidden rounded-2xl bg-white shadow-[0_1px_1px_rgba(0,0,0,0.04),0_16px_40px_rgba(0,0,0,0.06)]">
        {!ready && <p className="absolute inset-0 grid place-items-center text-sm text-[#5C5C57]">Opening the design…</p>}
        <iframe key={viewer} src={viewer} title={pages.find(page => page.id === pageId)?.title ?? 'Design'} onLoad={() => setReady(true)}
          className={`block h-full min-h-[68dvh] w-full border-0 transition-opacity ${ready ? 'opacity-100' : 'opacity-0'}`} />
      </div>
    </div>
    <div className="fixed inset-x-0 bottom-0 border-t border-black/5 bg-[#F6F6F3]/95 px-4 py-4 backdrop-blur sm:px-8">
      <div className="mx-auto flex max-w-6xl flex-col gap-3">
        {done ? <p className="flex items-center gap-2 text-base font-medium"><Check size={18} aria-hidden />{done === 'approved' ? 'Approved. Thank you.' : 'Changes requested. The team has your note.'}</p> : <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="block min-w-0 flex-1 text-sm font-medium">Your name
              <input className={`${field} mt-1.5 sm:max-w-xs`} value={name} maxLength={120} autoComplete="name" onChange={event => setName(event.target.value)} />
            </label>
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => void submit('approved')} className="h-11 rounded-full bg-neutral-950 px-5 text-sm font-medium text-white disabled:opacity-50">Approve</button>
              <button type="button" disabled={busy} onClick={() => void submit('changes_requested')} className="h-11 rounded-full px-5 text-sm font-medium text-neutral-950 disabled:opacity-50">{asking ? 'Send' : 'Request changes'}</button>
            </div>
          </div>
          {asking && <label className="block text-sm font-medium">What should change? <span className="font-normal text-[#5C5C57]">Optional</span>
            <textarea className={`${field} mt-1.5 min-h-20 py-2`} rows={2} maxLength={4000} value={note} onChange={event => setNote(event.target.value)} />
          </label>}
        </>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    </div>
  </main>;
}
