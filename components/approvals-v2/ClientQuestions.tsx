'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import type { PublicMockupQuestion } from '@/lib/approvals-v2/mockup-questions';

export type { PublicMockupQuestion };

const field = 'mt-2 min-h-24 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-base text-[#1A1A1A] outline-none transition-colors focus:border-[#104CFA]';

export function ClientQuestions({ questions, pages, locked, onJump, onSave }: {
  questions: PublicMockupQuestion[];
  pages: { id: string; title: string }[];
  locked: boolean;
  onJump: (pageId: string) => void;
  onSave: (questionId: string, kind: 'answer' | 'remove', body?: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(questions.some(question => !question.answer));
  const [drafts, setDrafts] = useState<Record<string, string>>(() => Object.fromEntries(
    questions.map(question => [question.id, question.answer?.kind === 'answer' ? question.answer.body ?? '' : '']),
  ));
  const [rows, setRows] = useState(questions);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState('');
  const remaining = rows.filter(question => !question.answer).length;
  if (!questions.length) return null;

  async function save(question: PublicMockupQuestion, kind: 'answer' | 'remove') {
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
        ? { ...row, answer: { kind, body: kind === 'answer' ? body : null } }
        : row));
      setSaved(question.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That answer could not be saved.');
    } finally {
      setSaving(null);
    }
  }

  return <section data-tour="questions" className="mb-3 shrink-0 overflow-hidden rounded-2xl bg-white text-[#1A1A1A] shadow-[0_1px_1px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.04)]" aria-label="Questions for you">
    <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span className="text-sm font-medium">Questions for you</span>
      <span className="text-sm text-[#3F3F3A]">{remaining ? `${remaining} to answer` : 'Saved'}</span>
    </button>
    {open && <ul className="max-h-[min(42dvh,28rem)] space-y-4 overflow-y-auto border-t border-black/[0.06] px-4 py-4">
      {locked && <li className="text-sm text-[#3F3F3A]">This review is finished, so these answers stay as you left them.</li>}
      {rows.map(question => {
        const title = pages.find(page => page.id === question.mockupPageId)?.title;
        return <li key={question.id} className="space-y-2">
          <p className="text-[15px] leading-6">{question.prompt}</p>
          {question.mockupPageId && title && <button type="button" className="text-sm font-medium text-[#104CFA]" onClick={() => onJump(question.mockupPageId!)}>
            On {title}
          </button>}
          {question.answer?.kind === 'remove' && <p className="text-sm text-[#3F3F3A]">We’ll leave this out.</p>}
          <label className="block text-sm font-medium">Your answer
            <textarea className={field} maxLength={2000} disabled={locked || saving === question.id} value={drafts[question.id] ?? ''}
              placeholder="Type your answer" onChange={event => setDrafts(current => ({ ...current, [question.id]: event.target.value }))} />
          </label>
          {!locked && <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={saving === question.id} onClick={() => void save(question, 'answer')}
              className="h-10 rounded-full bg-[#1A1A1A] px-4 text-sm font-medium text-white disabled:opacity-50">
              {saving === question.id ? 'Saving…' : 'Save answer'}
            </button>
            <button type="button" disabled={saving === question.id} onClick={() => void save(question, 'remove')}
              className="h-10 rounded-full px-3 text-sm font-medium text-[#1A1A1A] disabled:opacity-50">
              Remove this / not needed
            </button>
            {saved === question.id && <span className="inline-flex items-center gap-1 text-sm text-[#3F3F3A]"><Check size={14} aria-hidden />Saved</span>}
          </div>}
        </li>;
      })}
      {error && <li><p role="alert" className="text-sm text-red-700">{error}</p></li>}
    </ul>}
  </section>;
}
