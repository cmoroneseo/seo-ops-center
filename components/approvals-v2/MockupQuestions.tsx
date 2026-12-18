'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { MockupStaffQuestion } from '@/lib/approvals-v2/mockup-questions';

const field = 'w-full rounded-lg border border-black/10 bg-white px-2.5 py-2 text-sm leading-5 text-[#1A1A1A] outline-none [color-scheme:light] placeholder:text-[#71717a] focus:border-[#104CFA] focus-visible:ring-2 focus-visible:ring-[#104CFA]';
const area = `${field} min-h-20 resize-y [field-sizing:content]`;

export function MockupQuestions({ questions, pages, canWrite, unavailable, onChange }: {
  questions: MockupStaffQuestion[];
  pages: { id: string; title: string }[];
  canWrite: boolean;
  unavailable?: boolean;
  onChange: (body: Record<string, unknown>) => Promise<unknown>;
}) {
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [undoId, setUndoId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const shown = questions.filter(question => question.visibility === 'client').length;
  const undo = questions.find(question => question.id === undoId);

  async function run(body: Record<string, unknown>) {
    setBusy(String(body.action ?? 'save'));
    setError('');
    try {
      const result = await onChange(body);
      if (body.action === 'dismiss' && typeof body.questionId === 'string') setUndoId(body.questionId);
      if (body.action === 'include') setUndoId(current => current === body.questionId ? null : current);
      if (body.action === 'scan') {
        const inserted = result && typeof result === 'object' && 'inserted' in result ? Number(result.inserted) : 0;
        setNotice(inserted > 0
          ? `Added ${inserted} ${inserted === 1 ? 'question' : 'questions'}.`
          : 'No new blanks found.');
      }
      return result;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That question could not be saved.');
      return null;
    } finally {
      setBusy(null);
    }
  }

  return <section className="ar-card space-y-3 p-4 text-[#1A1A1A]" aria-label="Questions for the client">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">Questions for the client</h2>
      {shown > 0 && <span className="text-xs text-[#52525b]">{shown} on the link</span>}
    </div>
    {shown > 0 && <p className="text-sm text-[#52525b]">The client will see these on the review link.</p>}
    {unavailable && <p role="alert" className="ar-error">Questions could not be loaded.</p>}
    {undo && <p role="status" className="flex items-center justify-between gap-3 rounded-xl border border-[#104CFA]/20 bg-[#F4F7FF] px-3 py-2 text-sm text-[#1A1A1A]">
      <span>Hidden from the client.</span>
      <button type="button" disabled={!!busy} className="font-medium text-[#104CFA] disabled:opacity-50" onClick={() => void run({ action: 'include', questionId: undo.id })}>Undo</button>
    </p>}
    {questions.length > 0 && <ul className="space-y-3">
      {questions.map(question => <QuestionRow key={question.id} question={question} pages={pages} canWrite={canWrite} busy={busy} onChange={run} />)}
    </ul>}
    {!questions.length && !unavailable && <p className="text-sm text-[#52525b]">No placeholders found. Add a question if the client still needs to fill something in.</p>}
    {notice && <p role="status" className="text-sm text-[#3F3F3A]">{notice}</p>}
    {error && <p role="alert" className="ar-error">{error}</p>}
    {canWrite && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-3">
      <button type="button" disabled={!!busy} className="text-xs font-medium text-[#52525b] underline-offset-2 hover:underline disabled:opacity-50" onClick={() => void run({ action: 'scan' })}>
        {busy === 'scan' ? 'Scanning…' : 'Scan pages for blanks'}
      </button>
    </div>}
    {canWrite && <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = new FormData(form);
      const next = String(data.get('prompt') ?? '').trim();
      const page = String(data.get('page') ?? '');
      if (!next) { setError('Enter a question.'); return; }
      void run({ action: 'add', prompt: next, mockupPageId: page || null }).then(result => { if (result) form.reset(); });
    }}>
      <label className="block text-sm font-medium">Add a question
        <textarea name="prompt" required maxLength={500} rows={3} className={`${area} mt-1`} />
      </label>
      <label className="block text-sm font-medium">Page
        <select name="page" className={`${field} mt-1`}>
          <option value="">Whole packet</option>
          {pages.map(page => <option key={page.id} value={page.id}>{page.title}</option>)}
        </select>
      </label>
      <Button size="sm" type="submit" disabled={!!busy}>Add question</Button>
    </form>}
  </section>;
}

function QuestionRow({ question, pages, canWrite, busy, onChange }: {
  question: MockupStaffQuestion;
  pages: { id: string; title: string }[];
  canWrite: boolean;
  busy: string | null;
  onChange: (body: Record<string, unknown>) => Promise<unknown>;
}) {
  const [prompt, setPrompt] = useState(question.prompt);
  const title = pages.find(page => page.id === question.mockupPageId)?.title;
  const hidden = question.visibility === 'dismissed';
  const dirty = prompt.trim() !== question.prompt;
  return <li className={`space-y-2 rounded-xl border p-3 ${hidden ? 'border-transparent bg-black/[0.04] text-[#52525b]' : 'border-black/10 text-[#1A1A1A]'}`}>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52525b]">
      <span>{title ? `On ${title}` : 'Whole packet'}</span>
      {hidden && <span>Hidden from the client</span>}
      {question.addressedAt && <span>Addressed</span>}
    </div>
    {question.placeholder && <p className="font-mono text-xs text-[#52525b]">{question.placeholder}</p>}
    {question.context && <p className="text-xs text-[#52525b]">{question.context}</p>}
    {canWrite ? <textarea aria-label="Question wording" className={area} maxLength={500} value={prompt} onChange={event => setPrompt(event.target.value)} />
      : <p className="whitespace-pre-wrap text-sm leading-5 text-[#1A1A1A]">{question.prompt}</p>}
    {question.answer?.kind === 'answer' && <p className="rounded-xl border border-[#104CFA]/15 bg-[#F4F7FF] px-3 py-2 text-sm leading-5 text-[#1A1A1A]">
      <span className="mb-1 inline-flex rounded-full bg-[#104CFA]/10 px-2 py-0.5 text-xs font-semibold text-[#104CFA]">Client answer</span>
      <span className="block whitespace-pre-wrap">{question.answer.body}</span>
    </p>}
    {question.answer?.kind === 'remove' && <p className="text-sm text-[#1A1A1A]">The client asked to remove this.</p>}
    {canWrite && <div className="flex flex-wrap gap-2">
      {dirty && <Button size="sm" type="button" variant="outline" disabled={!!busy || !prompt.trim()} onClick={() => void onChange({ action: 'edit', questionId: question.id, prompt: prompt.trim() })}>Save wording</Button>}
      <Button size="sm" type="button" variant="ghost" disabled={!!busy} onClick={() => void onChange({ action: hidden ? 'include' : 'dismiss', questionId: question.id })}>
        {hidden ? 'Restore' : 'Hide'}
      </Button>
      {question.answer && <Button size="sm" type="button" variant="ghost" disabled={!!busy} onClick={() => void onChange({ action: 'clear', questionId: question.id })}>Clear answer</Button>}
      {question.answer && !question.addressedAt && <Button size="sm" type="button" variant="outline" disabled={!!busy} onClick={() => void onChange({ action: 'address', questionId: question.id })}>Mark addressed</Button>}
      {question.addressedAt && <Button size="sm" type="button" variant="ghost" disabled={!!busy} onClick={() => void onChange({ action: 'reopen', questionId: question.id })}>Reopen</Button>}
    </div>}
  </li>;
}
