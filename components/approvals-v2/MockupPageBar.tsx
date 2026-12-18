'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ClaudeBundleError, flattenClaudeZip } from '@/lib/approvals-v2/claude-bundle';
import { titleFromFilename } from '@/lib/approvals-v2/mockup';
import { MockupPageSwitcher } from './MockupPageSwitcher';

type Page = { id: string; title: string };
type Target = { requestId: string; itemId: string; expectedVersionId: string };

const endpoint = '/api/approval-requests/mockups/pages';

async function postPage(body: object) {
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'Could not save these pages.');
  return result as { signedUrl?: string; objectKey?: string; title?: string };
}

async function preparePageFile(file: File) {
  const zip = file.name.toLowerCase().endsWith('.zip') || file.type === 'application/zip' || file.type === 'application/x-zip-compressed';
  if (zip) {
    if (file.size > 40 * 1024 * 1024) throw new Error('Each export must be 40 MB or smaller.');
    try {
      const flat = flattenClaudeZip(new Uint8Array(await file.arrayBuffer()));
      const bytes = new TextEncoder().encode(flat.html);
      if (bytes.byteLength <= 0 || bytes.byteLength > 20 * 1024 * 1024) {
        throw new Error('That page is larger than 20 MB after images and fonts are included.');
      }
      return { bytes, title: flat.title || titleFromFilename(file.name), size: bytes.byteLength };
    } catch (cause) {
      if (cause instanceof ClaudeBundleError) throw new Error(cause.message);
      throw cause;
    }
  }
  if (!file.name.toLowerCase().endsWith('.html') || file.size <= 0 || file.size > 20 * 1024 * 1024) {
    throw new Error('Each page must be an HTML file or a Claude Design .zip export, 20 MB or smaller.');
  }
  return { bytes: await file.arrayBuffer(), title: titleFromFilename(file.name), size: file.size };
}

export function MockupPageBar({ pages, pageId, onSelect, canManage, target, onSaved, questionCounts }: {
  pages: Page[];
  pageId: string;
  onSelect: (id: string) => void;
  canManage: boolean;
  target?: Target;
  onSaved: () => Promise<void>;
  questionCounts?: Record<string, number>;
}) {
  const signature = pages.map(page => `${page.id}\t${page.title}`).join('\n');
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const [local, setLocal] = useState(pages);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const saving = useRef(false);
  const cancelEdit = useRef(false);
  useEffect(() => { setLocal(pagesRef.current); }, [signature]);
  const active = local.find(page => page.id === pageId) ?? local[0];
  const index = local.findIndex(page => page.id === active?.id);

  async function commit(body: object, optimistic?: Page[]) {
    const previous = local;
    if (optimistic) setLocal(optimistic);
    setError('');
    setBusy('Saving…');
    try {
      await postPage(body);
      await onSaved();
    } catch (cause) {
      setLocal(previous);
      setError(cause instanceof Error ? cause.message : 'Could not save these pages.');
    } finally {
      setBusy('');
    }
  }

  async function rename(title: string) {
    if (!target || !active || saving.current) return;
    saving.current = true;
    setEditing(false);
    const trimmed = title.trim();
    if (!trimmed || trimmed === active.title) { saving.current = false; return; }
    await commit({ action: 'retitle', target, pageId: active.id, title: trimmed }, local.map(page => page.id === active.id ? { ...page, title: trimmed } : page));
    saving.current = false;
  }

  async function move(delta: number) {
    if (!target || index < 0) return;
    const next = index + delta;
    if (next < 0 || next >= local.length) return;
    const order = local.map(page => page.id);
    const [id] = order.splice(index, 1);
    order.splice(next, 0, id);
    const byId = new Map(local.map(page => [page.id, page]));
    await commit({ action: 'reorder', target, pageIds: order }, order.map(id => byId.get(id)!));
  }

  async function remove() {
    if (!target || !active || local.length < 2) return;
    const remaining = local.filter(page => page.id !== active.id);
    const neighbor = remaining[Math.max(0, index - 1)] ?? remaining[0];
    if (neighbor) onSelect(neighbor.id);
    setConfirming(false);
    await commit({ action: 'remove', target, pageId: active.id }, remaining);
  }

  async function add(file?: File) {
    if (!file || !target) return;
    setError('');
    setBusy('Adding page…');
    try {
      const prepared = await preparePageFile(file);
      const reserved = await postPage({
        action: 'reserve-page', target,
        file: { name: 'page.html', mime: 'text/html', size: prepared.size, title: prepared.title },
      });
      if (!reserved.signedUrl || !reserved.objectKey) throw new Error('That file could not be added.');
      const uploaded = await fetch(reserved.signedUrl, {
        method: 'PUT', headers: { 'Content-Type': 'text/html' }, body: prepared.bytes,
      });
      if (!uploaded.ok) throw new Error('That file could not be added.');
      await postPage({ action: 'append', target, title: reserved.title || prepared.title, htmlKey: reserved.objectKey });
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That file could not be added.');
    } finally {
      setBusy('');
    }
  }

  if (!active) return null;
  return <div className="flex min-w-0 flex-1 flex-col gap-2">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {local.length > 1 ? <MockupPageSwitcher pages={local} pageId={active.id} onSelect={onSelect} questionCounts={questionCounts} />
        : <h2 className="text-sm font-semibold">{active.title}</h2>}
      {canManage && local.length > 1 && <div className="flex items-center gap-1">
        <button type="button" aria-label="Move earlier" disabled={!!busy || index <= 0} onClick={() => void move(-1)}
          className="grid size-8 place-items-center rounded-full text-neutral-600 hover:bg-black/[0.05] hover:text-neutral-950 disabled:opacity-30"><ChevronLeft size={16} aria-hidden /></button>
        <button type="button" aria-label="Move later" disabled={!!busy || index < 0 || index >= local.length - 1} onClick={() => void move(1)}
          className="grid size-8 place-items-center rounded-full text-neutral-600 hover:bg-black/[0.05] hover:text-neutral-950 disabled:opacity-30"><ChevronRight size={16} aria-hidden /></button>
      </div>}
    </div>
    {canManage && target && <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      {editing ? <input aria-label="Page name" value={draft} maxLength={120} autoFocus
        className="h-9 min-w-0 rounded-full border border-[#104CFA] bg-white px-3 text-sm text-neutral-950 outline-none"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); void rename(draft); }
          if (event.key === 'Escape') { cancelEdit.current = true; setEditing(false); }
        }}
        onBlur={() => { if (cancelEdit.current) { cancelEdit.current = false; return; } void rename(draft); }} />
        : <button type="button" disabled={!!busy} className="font-medium text-[#104CFA] disabled:opacity-40" onClick={() => { setDraft(active.title); setEditing(true); setConfirming(false); }}>Rename</button>}
      {local.length > 1 && (confirming ? <span className="inline-flex flex-wrap items-center gap-2">
        <span>Remove this page?</span>
        <button type="button" disabled={!!busy} className="font-medium text-red-700" onClick={() => void remove()}>Remove</button>
        <button type="button" disabled={!!busy} className="text-neutral-600" onClick={() => setConfirming(false)}>Cancel</button>
      </span> : <button type="button" disabled={!!busy} className="text-neutral-600 hover:text-neutral-950 disabled:opacity-40" onClick={() => { setConfirming(true); setEditing(false); }}>Remove</button>)}
      <label className={`font-medium text-[#104CFA] ${busy ? 'pointer-events-none opacity-40' : 'cursor-pointer'}`}>
        Add page
        <input className="sr-only" type="file" accept=".html,.zip,text/html,application/zip" disabled={!!busy}
          onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void add(file); }} />
      </label>
      {busy && <span role="status" className="text-neutral-500">{busy}</span>}
    </div>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>;
}
