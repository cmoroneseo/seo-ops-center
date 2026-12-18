'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { MockupStaffQuestion } from '@/lib/approvals-v2/mockup-questions';

export function MockupQuestions({ questions, pages, canWrite, unavailable, onChange }: {
  questions: MockupStaffQuestion[];
  pages: { id: string; title: string }[];
  canWrite: boolean;
  unavailable?: boolean;
  onChange: (body: Record<string, unknown>) => Promise<void>;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const shown = questions.filter(question => question.visibility === 'client').length;

  async function run(body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      await onChange(body);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That question could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="ar-card space-y-3 p-4" aria-label="Questions for the client">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">Questions for the client</h2>
      {shown > 0 && <span className="text-xs text-muted-foreground">{shown} on the link</span>}
    </div>
    {shown > 0 && <p className="text-sm text-muted-foreground">The client will see these on the review link.</p>}
    {unavailable && <p role="alert" className="ar-error">Questions could not be loaded.</p>}
    {questions.length > 0 && <ul className="space-y-3">
      {questions.map(question => <QuestionRow key={question.id} question={question} pages={pages} canWrite={canWrite} busy={busy} onChange={run} />)}
    </ul>}
    {!questions.length && !unavailable && <p className="text-sm text-muted-foreground">No placeholders found. Add a question if the client still needs to fill something in.</p>}
    {error && <p role="alert" className="ar-error">{error}</p>}
    {canWrite && <form className="space-y-2 border-t pt-3" onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = new FormData(form);
      const next = String(data.get('prompt') ?? '').trim();
      const page = String(data.get('page') ?? '');
      if (!next) { setError('Enter a question.'); return; }
      void run({ action: 'add', prompt: next, mockupPageId: page || null }).then(() => form.reset());
    }}>
      <label className="block text-sm font-medium">Add a question
        <textarea name="prompt" required maxLength={500} rows={2} className="mt-1 w-full rounded-lg border bg-background px-2 py-1.5 text-sm" />
      </label>
      <label className="block text-sm font-medium">Page
        <select name="page" className="mt-1 w-full rounded-lg border bg-background px-2 py-1.5 text-sm">
          <option value="">Whole packet</option>
          {pages.map(page => <option key={page.id} value={page.id}>{page.title}</option>)}
        </select>
      </label>
      <Button size="sm" type="submit" disabled={busy}>Add question</Button>
    </form>}
  </section>;
}

function QuestionRow({ question, pages, canWrite, busy, onChange }: {
  question: MockupStaffQuestion;
  pages: { id: string; title: string }[];
  canWrite: boolean;
  busy: boolean;
  onChange: (body: Record<string, unknown>) => Promise<void>;
}) {
  const [prompt, setPrompt] = useState(question.prompt);
  const title = pages.find(page => page.id === question.mockupPageId)?.title;
  const hidden = question.visibility === 'dismissed';
  const dirty = prompt.trim() !== question.prompt;
  return <li className={`space-y-2 rounded-xl border p-3 ${hidden ? 'border-transparent bg-muted/50 text-muted-foreground' : 'border-black/10'}`}>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span>{title ? `On ${title}` : 'Whole packet'}</span>
      {hidden && <span>Hidden from the client</span>}
      {question.addressedAt && <span>Addressed</span>}
    </div>
    {question.placeholder && <p className="font-mono text-xs text-muted-foreground">{question.placeholder}</p>}
    {question.context && <p className="text-xs text-muted-foreground">{question.context}</p>}
    {canWrite ? <textarea aria-label="Question wording" className="w-full rounded-lg border bg-background px-2 py-1.5 text-sm text-foreground" rows={2} maxLength={500} value={prompt} onChange={event => setPrompt(event.target.value)} />
      : <p className="text-sm text-foreground">{question.prompt}</p>}
    {question.answer?.kind === 'answer' && <p className="text-sm text-foreground"><span className="text-muted-foreground">Client: </span>{question.answer.body}</p>}
    {question.answer?.kind === 'remove' && <p className="text-sm text-foreground">The client asked to remove this.</p>}
    {canWrite && <div className="flex flex-wrap gap-2">
      {dirty && <Button size="sm" type="button" variant="outline" disabled={busy || !prompt.trim()} onClick={() => void onChange({ action: 'edit', questionId: question.id, prompt: prompt.trim() })}>Save wording</Button>}
      <Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => void onChange({ action: hidden ? 'include' : 'dismiss', questionId: question.id })}>
        {hidden ? 'Show to client' : 'Hide'}
      </Button>
      {question.answer && !question.addressedAt && <Button size="sm" type="button" variant="outline" disabled={busy} onClick={() => void onChange({ action: 'address', questionId: question.id })}>Mark addressed</Button>}
      {question.addressedAt && <Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => void onChange({ action: 'reopen', questionId: question.id })}>Reopen</Button>}
    </div>}
  </li>;
}
