'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, X } from 'lucide-react';
import type { PublicMockupQuestion } from '@/lib/approvals-v2/mockup-questions';

export type { PublicMockupQuestion };

const field = 'mt-2 min-h-28 w-full resize-y rounded-xl border border-black/10 bg-white px-3 py-2 text-base leading-6 text-[#1A1A1A] outline-none transition-colors [field-sizing:content] placeholder:text-[#71717a] focus:border-[#104CFA] focus-visible:ring-2 focus-visible:ring-[#104CFA]';

export function ClientQuestions({ questions, pages, locked, onJump, onSave }: {
  questions: PublicMockupQuestion[];
  pages: { id: string; title: string }[];
  locked: boolean;
  onJump: (pageId: string) => void;
  onSave: (questionId: string, kind: 'answer' | 'remove' | 'clear', body?: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>(() => Object.fromEntries(
    questions.map(question => [question.id, question.answer?.kind === 'answer' ? question.answer.body ?? '' : '']),
  ));
  const [rows, setRows] = useState(questions);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const remaining = rows.filter(question => !question.answer).length;
  if (!questions.length) return null;

  async function save(question: PublicMockupQuestion, kind: 'answer' | 'remove' | 'clear') {
    const body = drafts[question.id]?.trim() ?? '';
    if (kind === 'answer' && !body) {
      setError('Enter an answer, or say this is not needed.');
      return;
    }
    setSaving(question.id);
    setError('');
    try {
      await onSave(question.id, kind, kind === 'answer' ? body : undefined);
      setRows(current => current.map(row => row.id === question.id
        ? { ...row, answer: kind === 'clear' ? null : { kind, body: kind === 'answer' ? body : null } }
        : row));
      if (kind === 'clear') setDrafts(current => ({ ...current, [question.id]: '' }));
      setSaved(kind === 'clear' ? null : question.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That answer could not be saved.');
    } finally {
      setSaving(null);
    }
  }

  function jump(pageId: string) {
    onJump(pageId);
    setOpen(false);
  }

  const summary = remaining ? `${remaining} to answer` : 'All answered';

  return <>
    <section className="mb-3 shrink-0" aria-label="Questions for you">
      <button
        ref={triggerRef}
        type="button"
        data-tour="questions"
        data-questions-bar
        className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 text-left text-[#1A1A1A] shadow-[0_1px_1px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.04)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#104CFA]"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      >
        <span className="text-sm font-medium">Questions for you</span>
        <span className="inline-flex items-center gap-1.5 text-sm text-[#3F3F3A]">
          {summary}
          <ChevronDown size={16} aria-hidden className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
    </section>
    {open && typeof document !== 'undefined' && createPortal(
      <QuestionSheet
        titleId={titleId}
        rows={rows}
        pages={pages}
        drafts={drafts}
        locked={locked}
        saving={saving}
        saved={saved}
        error={error}
        onClose={() => { setOpen(false); triggerRef.current?.focus(); }}
        onDraft={(id, value) => setDrafts(current => ({ ...current, [id]: value }))}
        onJump={jump}
        onSave={save}
      />,
      document.body,
    )}
  </>;
}

function QuestionSheet({ titleId, rows, pages, drafts, locked, saving, saved, error, onClose, onDraft, onJump, onSave }: {
  titleId: string;
  rows: PublicMockupQuestion[];
  pages: { id: string; title: string }[];
  drafts: Record<string, string>;
  locked: boolean;
  saving: string | null;
  saved: string | null;
  error: string;
  onClose: () => void;
  onDraft: (id: string, value: string) => void;
  onJump: (pageId: string) => void;
  onSave: (question: PublicMockupQuestion, kind: 'answer' | 'remove' | 'clear') => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-8">
    <button type="button" className="absolute inset-0 bg-[#1A1A1A]/40" aria-label="Close questions" onClick={onClose} />
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="client-questions-sheet"
      className="relative flex max-h-[min(85dvh,44rem)] w-full flex-col rounded-t-3xl bg-white text-[#1A1A1A] shadow-[0_24px_80px_rgba(0,0,0,0.18)] sm:max-w-xl sm:rounded-3xl"
    >
      <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-4 sm:px-6">
        <h2 id={titleId} className="text-lg font-semibold tracking-tight">Questions for you</h2>
        <button ref={closeRef} type="button" onClick={onClose} className="inline-flex h-10 items-center gap-1 rounded-full px-3 text-sm font-medium text-[#1A1A1A] hover:bg-black/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#104CFA]">
          <X size={16} aria-hidden />Close
        </button>
      </div>
      <ul className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5">
        {locked && <li className="text-sm text-[#3F3F3A]">This review is finished, so these answers stay as you left them.</li>}
        {rows.map(question => {
          const title = pages.find(page => page.id === question.mockupPageId)?.title;
          const busy = saving === question.id;
          return <li key={question.id} className="space-y-2 border-b border-black/[0.06] pb-6 last:border-0">
            <p className="text-[15px] leading-6">{question.prompt}</p>
            {question.mockupPageId && title && <button type="button" className="text-sm font-medium text-[#104CFA]" onClick={() => onJump(question.mockupPageId!)}>
              On {title}
            </button>}
            {question.answer?.kind === 'remove' && <p className="text-sm text-[#3F3F3A]">We’ll leave this out.</p>}
            <label className="block text-sm font-medium">Your answer
              <textarea className={field} maxLength={2000} disabled={locked || busy} value={drafts[question.id] ?? ''}
                placeholder="Type your answer" onChange={event => onDraft(question.id, event.target.value)} />
            </label>
            {!locked && <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={busy} onClick={() => onSave(question, 'answer')}
                className="h-10 rounded-full bg-[#1A1A1A] px-4 text-sm font-medium text-white disabled:opacity-50">
                {busy ? 'Saving…' : 'Save answer'}
              </button>
              <button type="button" disabled={busy} onClick={() => onSave(question, 'remove')}
                className="h-10 rounded-full px-3 text-sm font-medium text-[#1A1A1A] disabled:opacity-50">
                Remove this / not needed
              </button>
              {question.answer && <button type="button" disabled={busy} onClick={() => onSave(question, 'clear')}
                className="h-10 rounded-full px-3 text-sm font-medium text-[#104CFA] disabled:opacity-50">
                {question.answer.kind === 'remove' ? 'Undo' : 'Clear answer'}
              </button>}
              {saved === question.id && <span className="inline-flex items-center gap-1 text-sm text-[#3F3F3A]"><Check size={14} aria-hidden />Saved</span>}
            </div>}
          </li>;
        })}
        {error && <li><p role="alert" className="text-sm text-red-700">{error}</p></li>}
      </ul>
    </div>
  </div>;
}
