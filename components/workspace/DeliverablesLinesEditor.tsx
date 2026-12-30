'use client';

import { Plus, Trash2 } from 'lucide-react';
import { newDeliverableLine, normalizeDeliverableLine } from '@/lib/deliverables-plan/setup';
import { deliverableCadenceLabels, deliverableLineLabels, validateDeliverablePlanLines, type DeliverablePlanLine } from '@/lib/deliverables-plan/types';

const control = 'mt-1 h-10 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-sm font-normal text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

export function DeliverablesLinesEditor({ lines, onChange }: {
    lines: DeliverablePlanLine[];
    onChange: (lines: DeliverablePlanLine[]) => void;
}) {
    function update(id: string, patch: Partial<Omit<DeliverablePlanLine, 'id'>>) {
        onChange(lines.map(line => line.id === id ? { ...line, ...patch } : line));
    }

    return (
        <section className="@container space-y-3" aria-label="Promised deliverables">
            <h3 className="text-sm font-semibold">Promised deliverables</h3>
            {lines.map((line, index) => (
                <fieldset key={line.id} className="min-w-0 rounded-xl border p-3">
                    <legend className="sr-only">Deliverable {index + 1}</legend>
                    <div className="mb-2 flex items-center justify-between">
                        <span className="text-xs font-medium text-muted-foreground">Line {index + 1}</span>
                        {lines.length > 1 && (
                            <button type="button" aria-label={`Remove line ${index + 1}`}
                                className="inline-flex items-center gap-1 rounded p-1 text-xs text-muted-foreground hover:text-destructive"
                                onClick={() => onChange(lines.filter(item => item.id !== line.id))}>
                                <Trash2 className="h-3.5 w-3.5" /> Remove
                            </button>
                        )}
                    </div>
                    <div className="grid grid-cols-[1fr_1.5fr] gap-3 text-xs font-medium @min-[540px]:grid-cols-[1.5fr_1.5fr_5rem_1fr]">
                        <label className="col-span-2 min-w-0 @min-[540px]:col-span-1">Type
                            <select className={control} value={line.type} onChange={e => update(line.id, { type: e.target.value as DeliverablePlanLine['type'] })}>
                                {Object.entries(deliverableLineLabels).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
                            </select>
                        </label>
                        <label className="col-span-2 min-w-0 @min-[540px]:col-span-1">Label {line.type === 'other' ? '*' : '(optional)'}
                            <input className={control} value={line.label ?? ''} required={line.type === 'other'} maxLength={120}
                                placeholder={line.type === 'other' ? 'Name this deliverable' : deliverableLineLabels[line.type]}
                                onChange={e => update(line.id, { label: e.target.value })} />
                        </label>
                        <label className="min-w-0">Quantity
                            <input className={control} type="number" required min={1} max={999} step={1}
                                value={Number.isFinite(line.quantity) ? line.quantity : ''}
                                onChange={e => update(line.id, { quantity: e.target.valueAsNumber })} />
                        </label>
                        <label className="min-w-0">Cadence
                            <select className={control} value={line.cadence} onChange={e => update(line.id, { cadence: e.target.value as DeliverablePlanLine['cadence'] })}>
                                {Object.entries(deliverableCadenceLabels).map(([cadence, label]) => <option key={cadence} value={cadence}>{label}</option>)}
                            </select>
                        </label>
                    </div>
                    <LineError line={line} />
                </fieldset>
            ))}
            <button type="button" disabled={lines.length >= 50} onClick={() => onChange([...lines, newDeliverableLine()])}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50">
                <Plus className="h-4 w-4" /> Add line
            </button>
        </section>
    );
}

function LineError({ line }: { line: DeliverablePlanLine }) {
    const error = validateDeliverablePlanLines([normalizeDeliverableLine(line)]);
    return error ? <p className="mt-2 text-xs text-destructive">{error}</p> : null;
}
