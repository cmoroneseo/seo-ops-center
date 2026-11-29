'use client';

// Block renderers for the report canvas. Rendered on white "paper" pages that
// double as the print/PDF output, so colors are a fixed light palette rather
// than theme variables.

import React, { useEffect, useRef, useState } from 'react';
import { Upload, X, Loader2, GripVertical, AlignLeft, AlignCenter, AlignRight } from 'lucide-react';
import {
    LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid,
    Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { ClientProject } from '@/lib/types';
import type { ClientRoadmap } from '@/lib/reports/roadmap';
import {
    METRIC_DEFS, REPORT_SECTIONS, formatMetric, formatMetricCaption,
    isModeledMetricKey, monthLabel, ReportSourceKey,
} from '@/lib/reports/sections';
import { Block } from '@/lib/reports/blocks';
import { rankTrackerViewResult, type RankTrackerViewResult } from '@/lib/reports/rank-tracker-view';
import { GtmEventsReportBlock } from './GtmEventsReportBlock';
import { RoadmapReportBlock } from './RoadmapReportBlock';
import { TrackedKeywordsReportBlock } from './TrackedKeywordsReportBlock';
import type { TrackedKeywordReportSnapshot } from '@/lib/keyword-tracking/report-snapshot';
import { MoMDelta } from './MoMDelta';
import { createClient } from '@/lib/supabase/client';
import { campaignScreenshotPath } from '@/lib/supabase/storage-paths';

const ACCENT = '#ef4444';
const CHART_COLORS = ['#ef4444', '#3b82f6', '#f59e0b', '#10b981'];

export type MetricMap = Partial<Record<ReportSourceKey, Record<string, any>>>;
export type HistoryMap = Partial<Record<ReportSourceKey, { month: string; data: Record<string, any> }[]>>;

export interface ReportContext {
    reportId: string;
    client: ClientProject | null;
    reportMonth: string;
    executiveSummary: string;
    recommendations: string;
    metrics: { current: MetricMap; previous: MetricMap; updatedAt?: Partial<Record<ReportSourceKey, string | null>> };
    history: HistoryMap;
    hideEmpty: boolean;
    /** Portal, read-only client preview, and print. Hides staff-only blocks. */
    clientFacing?: boolean;
    /** Editing callbacks — undefined in read-only/print contexts. */
    onEditText?: (blockId: string, patch: Record<string, any>) => void;
    onEditField?: (field: 'executive_summary' | 'recommendations', value: string) => void;
    /**
     * Live roadmap supplied by the server (approved reports and the public link).
     * When `roadmapFromServer` is set, the block does not fetch from the browser.
     */
    roadmap?: ClientRoadmap | null;
    roadmapFromServer?: boolean;
    /** Published reports render the tracked-keyword block from this frozen payload. */
    reportStatus?: 'draft' | 'published';
    organizationId?: string;
    trackingSnapshot?: TrackedKeywordReportSnapshot | null;
}

const METRIC_LABELS: Record<string, string> = Object.fromEntries(
    Object.values(METRIC_DEFS).flat().map(m => [m.key, m.label]),
);

function shortMonth(month: string): string {
    return new Date(month + '-15').toLocaleString('default', { month: 'short', year: '2-digit' });
}

function ordinal(n: number): string {
    const v = n % 100;
    if (v >= 11 && v <= 13) return `${n}th`;
    switch (n % 10) {
        case 1: return `${n}st`;
        case 2: return `${n}nd`;
        case 3: return `${n}rd`;
        default: return `${n}th`;
    }
}

/** 'YYYY-MM' + day-of-month -> "Jun 1st". */
function monthDayOrdinal(month: string, day: number): string {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1, day);
    const monthAbbr = d.toLocaleString('default', { month: 'short' });
    return `${monthAbbr} ${ordinal(day)}`;
}

function lastDayOfMonth(month: string): number {
    const [y, m] = month.split('-').map(Number);
    return new Date(y, m, 0).getDate();
}

/** 'YYYY-MM-DD' -> "Jun 1st". */
function fullDateOrdinal(dateStr: string): string {
    const [y, m, d] = dateStr.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const monthAbbr = date.toLocaleString('default', { month: 'short' });
    return `${monthAbbr} ${ordinal(d)}`;
}

function staffOnlyHidden(ctx: ReportContext): boolean {
    return ctx.clientFacing === true || ctx.client?.id === 'portal-client';
}

function finiteOrNull(value: unknown): number | null {
    if (value == null || value === '') return null;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
}

function MetricCaption({ source, ctx }: { source: ReportSourceKey; ctx: ReportContext }) {
    return (
        <p className="text-[11px] mb-3" style={{ color: '#6b7280' }}>
            {formatMetricCaption(source, ctx.reportMonth, ctx.metrics.updatedAt?.[source])}
        </p>
    );
}

function EmptyNote({ text }: { text: string }) {
    return <p className="text-sm italic" style={{ color: '#9ca3af' }}>{text}</p>;
}

/** Two-letter monogram, preferring words that start with a letter — "12 Volt
 *  Power" should read "VP", not "1V". Falls back to the naive first-letters
 *  if nothing in the name starts with a letter at all. */
function clientInitials(name: string): string {
    const words = name.split(' ').filter(Boolean);
    const letterWords = words.filter(w => /[a-zA-Z]/.test(w[0]));
    const source = letterWords.length > 0 ? letterWords : words;
    return source.map(w => w[0]).join('').slice(0, 2).toUpperCase();
}

// ─── Formatting blocks ────────────────────────────────────────────────────────

export function CoverBlock({ block, ctx }: { block: Block; ctx: ReportContext }) {
    const { client, reportMonth } = ctx;
    const editable = !!ctx.onEditText;
    const set = (patch: Record<string, any>) => ctx.onEditText?.(block.id, patch);

    if (!client) {
        return (
            <div className="flex flex-col justify-between" style={{ minHeight: 420 }}>
                <div className="h-2 rounded-full" style={{ background: ACCENT, opacity: 0.3 }} />
                <div className="flex flex-col items-center text-center gap-5 py-10">
                    <div className="h-20 w-20 rounded-2xl border-2 border-dashed flex items-center justify-center" style={{ borderColor: '#d1d5db' }} />
                    <div>
                        <h1 className="text-2xl font-semibold" style={{ color: '#9ca3af' }}>No client selected</h1>
                        <p className="text-sm mt-2" style={{ color: '#9ca3af' }}>Pick a client in Settings to populate this cover.</p>
                        <p className="text-base font-medium mt-1" style={{ color: ACCENT }}>{monthLabel(reportMonth)}</p>
                    </div>
                </div>
                <div />
            </div>
        );
    }

    const title = block.props.title || client.clientName;
    const subtitle = block.props.subtitle || 'SEO Performance Report';
    const preparedBy = block.props.preparedBy || client.accountManager || 'Marketing Empire Group';
    const hideLogo = block.props.hideLogo === true;
    const initials = clientInitials(client.clientName);

    return (
        <div>
            {editable && block.props.settingsOpen && (
                <div className="print-hidden mb-4 p-3 rounded-lg border grid grid-cols-2 gap-3" style={{ borderColor: '#e5e7eb', background: '#f9fafb' }}>
                    <label className="text-xs" style={{ color: '#374151' }}>
                        Title
                        <input
                            value={block.props.title ?? ''} onChange={e => set({ title: e.target.value })}
                            placeholder={client.clientName}
                            className="mt-1 w-full text-sm border rounded px-2 py-1" style={{ borderColor: '#e5e7eb' }}
                        />
                    </label>
                    <label className="text-xs" style={{ color: '#374151' }}>
                        Subtitle
                        <input
                            value={block.props.subtitle ?? ''} onChange={e => set({ subtitle: e.target.value })}
                            placeholder="SEO Performance Report"
                            className="mt-1 w-full text-sm border rounded px-2 py-1" style={{ borderColor: '#e5e7eb' }}
                        />
                    </label>
                    <label className="text-xs col-span-2" style={{ color: '#374151' }}>
                        Prepared by
                        <input
                            value={block.props.preparedBy ?? ''} onChange={e => set({ preparedBy: e.target.value })}
                            placeholder={client.accountManager || 'Marketing Empire Group'}
                            className="mt-1 w-full text-sm border rounded px-2 py-1" style={{ borderColor: '#e5e7eb' }}
                        />
                    </label>
                    <label className="col-span-2 flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: '#374151' }}>
                        <input type="checkbox" checked={hideLogo} onChange={e => set({ hideLogo: e.target.checked })} />
                        Hide logo / placeholder (client has no logo loaded)
                    </label>
                </div>
            )}
            <div className="flex flex-col justify-between" style={{ minHeight: 420 }}>
                <div className="h-2 rounded-full" style={{ background: ACCENT }} />
                <div className="flex flex-col items-center text-center gap-5 py-10">
                    {!hideLogo && (
                        client.logoUrl
                            ? <img src={client.logoUrl} alt="" className="h-20 w-20 rounded-2xl object-cover" />
                            : <div className="h-20 w-20 rounded-2xl flex items-center justify-center text-2xl font-bold text-white" style={{ background: ACCENT }}>{initials}</div>
                    )}
                    <div>
                        <h1 className="text-3xl font-bold" style={{ color: '#111827' }}>{title}</h1>
                        <p className="text-lg mt-2" style={{ color: '#6b7280' }}>{subtitle}</p>
                        <p className="text-base font-medium mt-1" style={{ color: ACCENT }}>{monthLabel(reportMonth)}</p>
                    </div>
                </div>
                <div className="text-xs text-center" style={{ color: '#9ca3af' }}>
                    Prepared by {preparedBy}
                </div>
            </div>
        </div>
    );
}

export function TitleBlock({ block, ctx }: { block: Block; ctx: ReportContext }) {
    if (!ctx.onEditText) {
        return <h2 className="text-2xl font-bold border-b-2 pb-2" style={{ color: '#111827', borderColor: ACCENT }}>{block.props.text || 'Section Title'}</h2>;
    }
    return (
        <input
            value={block.props.text ?? ''}
            onChange={e => ctx.onEditText!(block.id, { text: e.target.value })}
            placeholder="Section Title"
            className="w-full text-2xl font-bold border-0 border-b-2 pb-2 bg-transparent focus:outline-none"
            style={{ color: '#111827', borderColor: ACCENT }}
        />
    );
}

export function TextBlock({ block, ctx }: { block: Block; ctx: ReportContext }) {
    const field = block.props.field as 'executive_summary' | 'recommendations' | null;
    const value = field === 'executive_summary' ? ctx.executiveSummary
        : field === 'recommendations' ? ctx.recommendations
        : (block.props.content ?? '');
    const label = block.props.label as string | null;

    const body = ctx.onEditText ? (
        <textarea
            value={value}
            onChange={e => field && ctx.onEditField
                ? ctx.onEditField(field, e.target.value)
                : ctx.onEditText!(block.id, { content: e.target.value })}
            rows={Math.max(3, value.split('\n').length + 1)}
            placeholder="Type something here…"
            className="w-full text-sm leading-relaxed bg-transparent border border-transparent hover:border-gray-200 focus:border-gray-300 rounded-lg p-2 -m-2 focus:outline-none resize-y"
            style={{ color: '#374151' }}
        />
    ) : (
        <p className="text-sm leading-relaxed whitespace-pre-wrap" style={{ color: '#374151' }}>{value || ' '}</p>
    );

    return (
        <div>
            {label && <h3 className="text-base font-semibold mb-2" style={{ color: ACCENT }}>{label}</h3>}
            {body}
        </div>
    );
}

export function ImageBlock({ block, ctx }: { block: Block; ctx: ReportContext }) {
    const { url, caption } = block.props;
    return (
        <div>
            {ctx.onEditText && (
                <input
                    value={url ?? ''}
                    onChange={e => ctx.onEditText!(block.id, { url: e.target.value })}
                    placeholder="Paste image URL…"
                    className="w-full text-xs border border-gray-200 rounded-lg px-3 py-2 mb-2 focus:outline-none focus:border-gray-400 print:hidden"
                    style={{ color: '#374151' }}
                />
            )}
            {url
                ? <img src={url} alt={caption || ''} className="max-w-full rounded-lg border" style={{ borderColor: '#e5e7eb' }} />
                : !ctx.onEditText ? null : <div className="h-24 rounded-lg border border-dashed flex items-center justify-center text-xs print:hidden" style={{ borderColor: '#d1d5db', color: '#9ca3af' }}>Image preview</div>}
            {ctx.onEditText ? (
                <input
                    value={caption ?? ''}
                    onChange={e => ctx.onEditText!(block.id, { caption: e.target.value })}
                    placeholder="Caption (optional)"
                    className="w-full text-xs bg-transparent mt-1.5 focus:outline-none"
                    style={{ color: '#6b7280' }}
                />
            ) : caption ? <p className="text-xs mt-1.5" style={{ color: '#6b7280' }}>{caption}</p> : null}
        </div>
    );
}

const GRID_BOX_HEIGHT = 320;

function formatGridDate(d?: string): string | null {
    if (!d) return null;
    return new Date(d + 'T00:00:00').toLocaleDateString('default', { month: 'short', day: 'numeric', year: 'numeric' });
}

function GridUploadSlot({
    label, url, date, uploading, editable, onUpload, onClear, onDateChange,
}: {
    label: string;
    url?: string;
    date?: string;
    uploading: boolean;
    editable: boolean;
    onUpload: (file: File) => void;
    onClear: () => void;
    onDateChange: (v: string) => void;
}) {
    const fileRef = useRef<HTMLInputElement>(null);
    const boxStyle = { height: GRID_BOX_HEIGHT, background: '#f9fafb' };

    return (
        <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide mb-1.5" style={{ color: '#6b7280' }}>{label}</p>
            {url ? (
                <div className="relative rounded-lg border overflow-hidden" style={{ borderColor: '#e5e7eb', ...boxStyle }}>
                    <img src={url} alt={label} className="w-full h-full" style={{ objectFit: 'contain' }} />
                    {editable && (
                        <button onClick={onClear} className="print-hidden absolute top-1.5 right-1.5 rounded-full p-1" style={{ background: 'rgba(0,0,0,0.6)', color: '#fff' }}>
                            <X className="h-3 w-3" />
                        </button>
                    )}
                </div>
            ) : editable ? (
                <button
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading}
                    className="print-hidden w-full rounded-lg border-2 border-dashed flex flex-col items-center justify-center gap-1.5 hover:border-gray-400 transition-colors"
                    style={{ borderColor: '#d1d5db', color: '#9ca3af', ...boxStyle }}
                >
                    {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}
                    <span className="text-xs">{uploading ? 'Uploading…' : `Upload ${label} screenshot`}</span>
                </button>
            ) : (
                <div className="rounded-lg border border-dashed flex items-center justify-center text-xs" style={{ borderColor: '#e5e7eb', color: '#9ca3af', ...boxStyle }}>
                    No image
                </div>
            )}
            <input
                ref={fileRef} type="file" accept="image/*" className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) onUpload(f); e.target.value = ''; }}
            />
            {editable && (
                <input
                    type="date" value={date ?? ''} onChange={e => onDateChange(e.target.value)}
                    className="print-hidden text-xs border rounded px-1.5 py-1 mt-1.5 w-full"
                    style={{ borderColor: '#e5e7eb', color: '#374151' }}
                />
            )}
            {formatGridDate(date) && <p className="text-xs mt-1" style={{ color: '#6b7280' }}>{formatGridDate(date)}</p>}
        </div>
    );
}

function GridSideBySide({ beforeUrl, afterUrl, beforeDate, afterDate }: { beforeUrl?: string; afterUrl?: string; beforeDate?: string; afterDate?: string }) {
    const boxStyle = { height: GRID_BOX_HEIGHT, background: '#f9fafb' };
    return (
        <div className="flex gap-4">
            {([['Before', beforeUrl, beforeDate], ['After', afterUrl, afterDate]] as const).map(([label, url, date]) => (
                <div key={label} className="flex-1 min-w-0">
                    <div className="rounded-lg border overflow-hidden" style={{ borderColor: '#e5e7eb', ...boxStyle }}>
                        {url && <img src={url} alt={label} className="w-full h-full" style={{ objectFit: 'contain' }} />}
                    </div>
                    <p className="text-xs font-semibold mt-1.5" style={{ color: '#111827' }}>{label}</p>
                    {formatGridDate(date) && <p className="text-xs" style={{ color: '#6b7280' }}>{formatGridDate(date)}</p>}
                </div>
            ))}
        </div>
    );
}

export function GridComparisonBlock({ block, ctx }: { block: Block; ctx: ReportContext }) {
    const editable = !!ctx.onEditText;
    const { beforeUrl, beforeDate, afterUrl, afterDate } = block.props;
    const viewMode: 'slider' | 'side_by_side' = block.props.viewMode === 'side_by_side' ? 'side_by_side' : 'slider';
    const [uploadingSlot, setUploadingSlot] = useState<'before' | 'after' | null>(null);
    const [pct, setPct] = useState(50);
    const containerRef = useRef<HTMLDivElement>(null);
    const addFileRef = useRef<HTMLInputElement>(null);
    const bothUploaded = !!beforeUrl && !!afterUrl;
    // Exactly one scan uploaded — e.g. a client's first month, before any
    // baseline exists to compare against. This is the default path: a fresh
    // block starts as a single upload, not a two-slot Before/After form.
    const singleSide: 'before' | 'after' | null = beforeUrl && !afterUrl ? 'before' : afterUrl && !beforeUrl ? 'after' : null;
    // Only consulted while both slots are still empty — decides whether the
    // very first upload prompt is one generic dropzone or the two-slot form.
    const comparisonMode = block.props.comparisonMode === true;
    const position: 'left' | 'center' | 'right' =
        block.props.position === 'left' || block.props.position === 'right' ? block.props.position : 'center';
    const justify = position === 'left' ? 'flex-start' : position === 'right' ? 'flex-end' : 'center';

    async function upload(slot: 'before' | 'after', file: File) {
        const organizationId = ctx.client?.organizationId;
        if (!organizationId) return;
        setUploadingSlot(slot);
        try {
            const supabase = createClient();
            if (!supabase) return;
            const path = campaignScreenshotPath(organizationId, file.name);
            const { error } = await supabase.storage.from('campaign-screenshots').upload(path, file, { contentType: file.type, upsert: true });
            if (error) return;
            const { data } = supabase.storage.from('campaign-screenshots').getPublicUrl(path);
            ctx.onEditText!(block.id, { [`${slot}Url`]: data.publicUrl });
        } finally {
            setUploadingSlot(null);
        }
    }

    function startDrag(e: React.PointerEvent) {
        e.preventDefault();
        const move = (ev: PointerEvent) => {
            if (!containerRef.current) return;
            const rect = containerRef.current.getBoundingClientRect();
            const x = Math.min(Math.max(ev.clientX - rect.left, 0), rect.width);
            setPct((x / rect.width) * 100);
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    }

    return (
        <div>
            <div className="flex items-center gap-2 border-b-2 pb-2 mb-4" style={{ borderColor: ACCENT }}>
                <h2 className="text-lg font-semibold" style={{ color: '#111827' }}>Keyword Visibility Heatmaps</h2>
                {editable && bothUploaded && (
                    <div className="print-hidden ml-auto flex gap-1 text-xs">
                        {(['slider', 'side_by_side'] as const).map(mode => (
                            <button key={mode} onClick={() => ctx.onEditText!(block.id, { viewMode: mode })}
                                className="px-2 py-1 rounded"
                                style={{ background: viewMode === mode ? ACCENT : 'transparent', color: viewMode === mode ? '#fff' : '#6b7280' }}>
                                {mode === 'slider' ? 'Slider' : 'Side by side'}
                            </button>
                        ))}
                    </div>
                )}
                {editable && singleSide && (
                    <div className="print-hidden ml-auto flex gap-1">
                        {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([pos, Icon]) => (
                            <button key={pos} onClick={() => ctx.onEditText!(block.id, { position: pos })}
                                title={`Align ${pos}`}
                                className="p-1.5 rounded"
                                style={{ background: position === pos ? ACCENT : 'transparent', color: position === pos ? '#fff' : '#6b7280' }}>
                                <Icon className="h-3.5 w-3.5" />
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {singleSide ? (
                // One scan only — the default state. No Before/After framing
                // since there's nothing yet to compare it against. Aligned
                // per the Left/Center/Right toggle in the header above.
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: justify }}>
                    <div className="relative rounded-lg border overflow-hidden" style={{ borderColor: '#e5e7eb', height: GRID_BOX_HEIGHT, width: '100%', maxWidth: 480, background: '#f9fafb' }}>
                        <img src={singleSide === 'before' ? beforeUrl : afterUrl} alt="Ranking grid scan" className="w-full h-full" style={{ objectFit: 'contain' }} />
                        {editable && (
                            <button
                                onClick={() => ctx.onEditText!(block.id, singleSide === 'before' ? { beforeUrl: '' } : { afterUrl: '' })}
                                className="print-hidden absolute top-1.5 right-1.5 rounded-full p-1"
                                style={{ background: 'rgba(0,0,0,0.6)', color: '#fff' }}
                            >
                                <X className="h-3 w-3" />
                            </button>
                        )}
                    </div>
                    {formatGridDate(singleSide === 'before' ? beforeDate : afterDate) && (
                        <p className="text-xs mt-1.5" style={{ color: '#6b7280' }}>{formatGridDate(singleSide === 'before' ? beforeDate : afterDate)}</p>
                    )}
                    {editable && (
                        <div className="print-hidden flex mt-2">
                            <button
                                onClick={() => addFileRef.current?.click()}
                                disabled={uploadingSlot !== null}
                                className="text-xs flex items-center gap-1.5 hover:underline"
                                style={{ color: '#6b7280' }}
                            >
                                {uploadingSlot ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                                + Add {singleSide === 'before' ? 'After' : 'Before'} scan to enable comparison
                            </button>
                            <input
                                ref={addFileRef} type="file" accept="image/*" className="hidden"
                                onChange={e => { const f = e.target.files?.[0]; if (f) upload(singleSide === 'before' ? 'after' : 'before', f); e.target.value = ''; }}
                            />
                        </div>
                    )}
                </div>
            ) : bothUploaded ? (
                <>
                    {/* Screen view — whichever mode is toggled. Always excluded from print. */}
                    <div className="print-hidden">
                        {viewMode === 'slider' ? (
                            <div ref={containerRef} className="relative select-none rounded-lg overflow-hidden border" style={{ borderColor: '#e5e7eb', height: GRID_BOX_HEIGHT, background: '#f9fafb' }}>
                                <img src={afterUrl} alt="After" className="absolute inset-0 w-full h-full" style={{ objectFit: 'contain' }} />
                                <div className="absolute inset-0 overflow-hidden" style={{ clipPath: `inset(0 ${100 - pct}% 0 0)` }}>
                                    <img src={beforeUrl} alt="Before" className="absolute inset-0 w-full h-full" style={{ objectFit: 'contain' }} />
                                </div>
                                <div className="absolute top-2 left-2 text-xs font-semibold px-2 py-0.5 rounded" style={{ background: 'rgba(0,0,0,0.6)', color: '#fff' }}>Before</div>
                                <div className="absolute top-2 right-2 text-xs font-semibold px-2 py-0.5 rounded" style={{ background: 'rgba(0,0,0,0.6)', color: '#fff' }}>After</div>
                                <div
                                    onPointerDown={startDrag}
                                    className="absolute top-0 bottom-0 cursor-ew-resize"
                                    style={{ left: `calc(${pct}% - 14px)`, width: 28, display: 'flex', justifyContent: 'center' }}
                                >
                                    <div style={{ width: 2, background: '#fff', boxShadow: '0 0 0 1px rgba(0,0,0,0.2)' }} />
                                    <div className="absolute top-1/2 -translate-y-1/2 h-8 w-8 rounded-full bg-white flex items-center justify-center shadow" style={{ color: '#374151' }}>
                                        <GripVertical className="h-4 w-4" />
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <GridSideBySide beforeUrl={beforeUrl} afterUrl={afterUrl} beforeDate={beforeDate} afterDate={afterDate} />
                        )}
                    </div>
                    {/* Print/PDF — always side-by-side; a mid-drag slider position is meaningless on a static page. */}
                    <div className="print-only">
                        <GridSideBySide beforeUrl={beforeUrl} afterUrl={afterUrl} beforeDate={beforeDate} afterDate={afterDate} />
                    </div>
                </>
            ) : comparisonMode ? (
                // Explicitly opted into comparison mode before uploading anything —
                // two slots up front instead of the single default prompt.
                <div className="flex gap-4">
                    <GridUploadSlot label="Before" url={beforeUrl} date={beforeDate} uploading={uploadingSlot === 'before'} editable={editable}
                        onUpload={f => upload('before', f)} onClear={() => ctx.onEditText!(block.id, { beforeUrl: '' })}
                        onDateChange={v => ctx.onEditText!(block.id, { beforeDate: v })} />
                    <GridUploadSlot label="After" url={afterUrl} date={afterDate} uploading={uploadingSlot === 'after'} editable={editable}
                        onUpload={f => upload('after', f)} onClear={() => ctx.onEditText!(block.id, { afterUrl: '' })}
                        onDateChange={v => ctx.onEditText!(block.id, { afterDate: v })} />
                </div>
            ) : (
                // Default state — a single upload prompt. Lands in `afterUrl`;
                // comparison against a prior scan is opt-in from here.
                <div>
                    <GridUploadSlot label="Ranking Grid Scan" uploading={uploadingSlot === 'after'} editable={editable}
                        onUpload={f => upload('after', f)} onClear={() => {}}
                        onDateChange={v => ctx.onEditText!(block.id, { afterDate: v })} />
                    {editable && (
                        <div className="print-hidden flex justify-center mt-2">
                            <button
                                onClick={() => ctx.onEditText!(block.id, { comparisonMode: true })}
                                className="text-xs hover:underline"
                                style={{ color: '#6b7280' }}
                            >
                                Or add two scans to compare →
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

// ─── Data widgets ─────────────────────────────────────────────────────────────

export function MetricsOverviewBlock({ block, ctx }: { block: Block; ctx: ReportContext }) {
    const source = block.props.source as ReportSourceKey;
    const def = REPORT_SECTIONS.find(s => s.key === source);
    const cur = ctx.metrics.current[source];
    const prev = ctx.metrics.previous[source] ?? {};
    const defs = METRIC_DEFS[source].filter(metric => !(staffOnlyHidden(ctx) && isModeledMetricKey(metric.key)));
    const empty = !cur || defs.every(metric => cur[metric.key] == null);
    if (empty && ctx.hideEmpty) return null;

    return (
        <div>
            <div className="flex items-center gap-2 border-b-2 pb-2 mb-1" style={{ borderColor: ACCENT }}>
                <h2 className="text-lg font-semibold" style={{ color: '#111827' }}>{def?.name}</h2>
            </div>
            <MetricCaption source={source} ctx={ctx} />
            {empty ? <EmptyNote text="No data for this source — sync or enter it manually on the Reports page." /> : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {defs.map(m => {
                        const value = cur?.[m.key];
                        // A missing Ahrefs value stays on the card as an em dash.
                        if (value == null && source !== 'ahrefs') return null;
                        return (
                            <div key={m.key} className="rounded-xl p-3.5 border" style={{ borderColor: '#e5e7eb' }}>
                                <div className="text-[10px] uppercase tracking-wide" style={{ color: '#6b7280' }}>{m.label}</div>
                                <div className="text-xl font-bold mt-1" style={{ color: '#111827' }}>{formatMetric(value, m.format)}</div>
                                <MoMDelta current={value} previous={prev[m.key]} lowerIsBetter={m.lowerIsBetter} scale={m.format === 'percent' ? 100 : 1} />
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

export function TrendBlock({ block, ctx }: { block: Block; ctx: ReportContext }) {
    const source = block.props.source as ReportSourceKey;
    const metricKeys = ((block.props.metrics ?? []) as string[]).filter(key => !(staffOnlyHidden(ctx) && isModeledMetricKey(key)));
    if (metricKeys.length === 0 && staffOnlyHidden(ctx)) return null;
    const rows = ctx.history[source] ?? [];
    const data = rows.map(r => ({
        month: shortMonth(r.month),
        ...Object.fromEntries(metricKeys.map(k => [k, r.data[k] ?? null])),
    }));
    const hasEnough = rows.length >= 2;
    if (!hasEnough && ctx.hideEmpty) return null;

    return (
        <div>
            <div className="flex items-center gap-2 border-b-2 pb-2 mb-1" style={{ borderColor: ACCENT }}>
                <h2 className="text-lg font-semibold" style={{ color: '#111827' }}>{block.props.title || 'Trend'}</h2>
                <span className="text-xs" style={{ color: '#6b7280' }}>last {rows.length} month{rows.length === 1 ? '' : 's'}</span>
            </div>
            <MetricCaption source={source} ctx={ctx} />
            {!hasEnough ? (
                <EmptyNote text="Trend data builds up as monthly syncs run — check back next month." />
            ) : (
                <div style={{ width: '100%', height: 240 }}>
                    <ResponsiveContainer>
                        <LineChart data={data} margin={{ top: 4, right: 12, bottom: 0, left: -12 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                            <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#6b7280' }} stroke="#d1d5db" />
                            <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} stroke="#d1d5db" reversed={!!block.props.invertY} />
                            <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                            {metricKeys.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
                            {metricKeys.map((k, i) => (
                                <Line key={k} type="monotone" dataKey={k} name={METRIC_LABELS[k] ?? k}
                                    stroke={CHART_COLORS[i % CHART_COLORS.length]} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                            ))}
                        </LineChart>
                    </ResponsiveContainer>
                </div>
            )}
        </div>
    );
}

export function DistributionBlock({ ctx }: { ctx: ReportContext }) {
    const cur = ctx.metrics.current.ahrefs;
    const empty = !cur || cur.ranked_keywords == null;
    if (empty && ctx.hideEmpty) return null;

    const top10 = finiteOrNull(cur?.top_10_keywords);
    const top20Total = finiteOrNull(cur?.top_20_keywords);
    const top50Total = finiteOrNull(cur?.top_50_keywords);
    const ranked = finiteOrNull(cur?.ranked_keywords);
    const top20 = top10 == null || top20Total == null ? null : Math.max(0, top20Total - top10);
    const top50 = top50Total == null || top10 == null || top20 == null ? null : Math.max(0, top50Total - top10 - top20);
    const beyond = ranked == null || top10 == null || top20 == null || top50 == null ? null : Math.max(0, ranked - top10 - top20 - top50);
    const data = [
        { bucket: 'Top 1–10', count: top10 },
        { bucket: '11–20', count: top20 },
        { bucket: '21–50', count: top50 },
        { bucket: '51+', count: beyond },
    ];

    return (
        <div>
            <div className="flex items-center gap-2 border-b-2 pb-2 mb-1" style={{ borderColor: ACCENT }}>
                <h2 className="text-lg font-semibold" style={{ color: '#111827' }}>Distribution of Keywords by Top Positions</h2>
            </div>
            <MetricCaption source="ahrefs" ctx={ctx} />
            {empty ? <EmptyNote text="No Ahrefs data — sync or enter it manually on the Reports page." /> : (
                <div style={{ width: '100%', height: 220 }}>
                    <ResponsiveContainer>
                        <BarChart data={data} margin={{ top: 4, right: 12, bottom: 0, left: -12 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                            <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#6b7280' }} stroke="#d1d5db" />
                            <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} stroke="#d1d5db" />
                            <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                            <Bar dataKey="count" name="Keywords" fill={ACCENT} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                        </BarChart>
                    </ResponsiveContainer>
                </div>
            )}
        </div>
    );
}

export function OrganicTableBlock({ ctx }: { ctx: ReportContext }) {
    // Merge GSC + GA4 history by month (ascending), last 6 months.
    const months = Array.from(new Set([
        ...(ctx.history.gsc ?? []).map(r => r.month),
        ...(ctx.history.ga4 ?? []).map(r => r.month),
    ])).sort().slice(-6);
    if (months.length === 0 && ctx.hideEmpty) return null;

    const bySource = (src: 'gsc' | 'ga4', month: string) =>
        (ctx.history[src] ?? []).find(r => r.month === month)?.data ?? {};

    return (
        <div>
            <div className="flex items-center gap-2 border-b-2 pb-2 mb-1" style={{ borderColor: ACCENT }}>
                <h2 className="text-lg font-semibold" style={{ color: '#111827' }}>Search and website history</h2>
            </div>
            <MetricCaption source="gsc" ctx={ctx} />
            <MetricCaption source="ga4" ctx={ctx} />
            {months.length === 0 ? <EmptyNote text="No monthly history yet — data accrues as syncs run." /> : (
                <table className="w-full text-sm" style={{ color: '#374151' }}>
                    <thead>
                        <tr className="border-b" style={{ borderColor: '#e5e7eb' }}>
                            {['Month', 'Website visits from search (Google Analytics)', 'Clicks', 'Times shown', 'Click-through rate', 'Average position'].map(h => (
                                <th key={h} className="text-left py-2 pr-3 text-[11px] uppercase tracking-wide font-medium" style={{ color: '#6b7280' }}>{h}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {months.map(m => {
                            const gsc = bySource('gsc', m);
                            const ga4 = bySource('ga4', m);
                            return (
                                <tr key={m} className="border-b" style={{ borderColor: '#f3f4f6' }}>
                                    <td className="py-2 pr-3 font-medium" style={{ color: '#111827' }}>{shortMonth(m)}</td>
                                    <td className="py-2 pr-3">{formatMetric(ga4.organic_sessions, 'number')}</td>
                                    <td className="py-2 pr-3">{formatMetric(gsc.organic_clicks, 'number')}</td>
                                    <td className="py-2 pr-3">{formatMetric(gsc.impressions, 'number')}</td>
                                    <td className="py-2 pr-3">{formatMetric(gsc.ctr, 'percent')}</td>
                                    <td className="py-2 pr-3">{formatMetric(gsc.avg_position, 'decimal')}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
        </div>
    );
}

const RANK_TRACKER_PERIODS: { value: string; label: string }[] = [
    { value: 'report_month', label: "This report's month" },
    { value: 'last_month', label: 'Last month' },
    { value: 'last_7d', label: 'Last 7 days' },
    { value: 'last_30d', label: 'Last 30 days' },
    { value: 'last_90d', label: 'Last 90 days' },
];

const RANK_TRACKER_SORT_FIELDS: { value: string; label: string }[] = [
    { value: 'traffic', label: 'Traffic' },
    { value: 'volume', label: 'Volume' },
    { value: 'position', label: 'Position' },
    { value: 'keyword_difficulty', label: 'Keyword Difficulty' },
];

const RANK_TRACKER_RESULT_LIMITS = [10, 25, 50, 100];

export function KeywordRankingsTableBlock({ block, ctx }: { block: Block; ctx: ReportContext }) {
    const [result, setResult] = useState<RankTrackerViewResult | null>(null);
    // Opened via the pencil icon on the shared block hover toolbar (see
    // BLOCK_TYPES_WITH_SETTINGS in lib/reports/blocks.ts) rather than a
    // button inside the widget itself — the two controls used to overlap.
    const showSettings = block.props.settingsOpen === true;
    // Off by default — cleaner table. Turned on per-widget via the toggle below.
    const showLocation = block.props.showLocation === true;
    const columns: string[] = block.props.columns ?? [];
    const heading = block.props.heading || 'Keyword Rankings';
    const period = block.props.period || 'report_month';
    const device = block.props.device === 'mobile' ? 'mobile' : 'desktop';
    const limit = RANK_TRACKER_RESULT_LIMITS.includes(block.props.limit) ? block.props.limit : 50;
    const sortBy = block.props.sortBy || 'traffic';
    const sortDir = block.props.sortDir === 'asc' ? 'asc' : 'desc';

    const set = (patch: Record<string, any>) => ctx.onEditText?.(block.id, patch);
    const toggleColumn = (col: string) => set({
        columns: columns.includes(col) ? columns.filter(c => c !== col) : [...columns, col],
    });

    useEffect(() => {
        if (staffOnlyHidden(ctx)) return;
        let cancelled = false;
        setResult(null);
        const params = new URLSearchParams({
            period, device, limit: String(limit), sortBy, sortDir,
            columns: columns.filter(c => c === 'traffic' || c === 'keyword_difficulty').join(','),
        });
        fetch(`/api/reports/${ctx.reportId}/rank-tracker?${params}`)
            .then(r => r.json().catch(() => null))
            .then(d => { if (!cancelled) setResult(rankTrackerViewResult(d)); })
            .catch(() => { if (!cancelled) setResult({ status: 'error', message: 'Failed to load' }); });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ctx.reportId, ctx.clientFacing, ctx.client?.id, period, device, limit, sortBy, sortDir, columns.join(',')]);

    // Unlike "no data yet" for a synced metric, an unconnected Rank Tracker
    // project is actionable setup guidance — never auto-hide it, even when
    // "Hide empty widgets" is on, or the block just silently vanishes.

    const hasAnyLocation = result?.status === 'ok' && result.rows.some(r => r.location);
    const isCustomPeriod = period !== 'report_month';
    // Use the API's resolved date range once loaded (accurate for every
    // period, including rolling windows and "last month"); fall back to the
    // report's own month while still loading.
    const startLabel = result?.status === 'ok' && result.dateStart
        ? fullDateOrdinal(result.dateStart) : monthDayOrdinal(ctx.reportMonth, 1);
    const endLabel = result?.status === 'ok' && result.dateEnd
        ? fullDateOrdinal(result.dateEnd) : monthDayOrdinal(ctx.reportMonth, lastDayOfMonth(ctx.reportMonth));
    const periodLabel = RANK_TRACKER_PERIODS.find(p => p.value === period)?.label;
    const showVolume = columns.includes('volume');
    const showTraffic = columns.includes('traffic');
    const showKd = columns.includes('keyword_difficulty');
    const showUrl = columns.includes('url');
    const rows = result?.status === 'ok' ? result.rows : null;
    if (staffOnlyHidden(ctx)) return null;

    return (
        <div>
            <div className="flex items-center gap-2 border-b-2 pb-2 mb-4" style={{ borderColor: ACCENT }}>
                <h2 className="text-lg font-semibold" style={{ color: '#111827' }}>{heading}</h2>
                <span className="text-xs" style={{ color: '#6b7280' }}>
                    {startLabel} — {endLabel}{isCustomPeriod && periodLabel ? ` (${periodLabel})` : ''}
                </span>
            </div>

            {ctx.onEditText && showSettings && (
                <div className="print-hidden mb-4 p-3 rounded-lg border grid grid-cols-2 gap-3" style={{ borderColor: '#e5e7eb', background: '#f9fafb' }}>
                    <label className="text-xs col-span-2" style={{ color: '#374151' }}>
                        Heading
                        <input
                            value={block.props.heading ?? ''} onChange={e => set({ heading: e.target.value })}
                            placeholder="Keyword Rankings"
                            className="mt-1 w-full text-sm border rounded px-2 py-1" style={{ borderColor: '#e5e7eb' }}
                        />
                    </label>

                    <label className="text-xs" style={{ color: '#374151' }}>
                        Period
                        <select value={period} onChange={e => set({ period: e.target.value })}
                            className="mt-1 w-full text-sm border rounded px-2 py-1" style={{ borderColor: '#e5e7eb' }}>
                            {RANK_TRACKER_PERIODS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                        </select>
                    </label>

                    <label className="text-xs" style={{ color: '#374151' }}>
                        Device
                        <select value={device} onChange={e => set({ device: e.target.value })}
                            className="mt-1 w-full text-sm border rounded px-2 py-1" style={{ borderColor: '#e5e7eb' }}>
                            <option value="desktop">Desktop</option>
                            <option value="mobile">Mobile</option>
                        </select>
                    </label>

                    <label className="text-xs" style={{ color: '#374151' }}>
                        Results
                        <select value={limit} onChange={e => set({ limit: Number(e.target.value) })}
                            className="mt-1 w-full text-sm border rounded px-2 py-1" style={{ borderColor: '#e5e7eb' }}>
                            {RANK_TRACKER_RESULT_LIMITS.map(n => <option key={n} value={n}>{n}</option>)}
                        </select>
                    </label>

                    <label className="text-xs" style={{ color: '#374151' }}>
                        Sort by
                        <div className="flex gap-1 mt-1">
                            <select value={sortBy} onChange={e => set({ sortBy: e.target.value })}
                                className="flex-1 text-sm border rounded px-2 py-1" style={{ borderColor: '#e5e7eb' }}>
                                {RANK_TRACKER_SORT_FIELDS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                            </select>
                            <button onClick={() => set({ sortDir: sortDir === 'asc' ? 'desc' : 'asc' })}
                                className="text-sm border rounded px-2" style={{ borderColor: '#e5e7eb', color: '#374151' }}>
                                {sortDir === 'asc' ? '↑' : '↓'}
                            </button>
                        </div>
                    </label>

                    <div className="col-span-2 text-xs" style={{ color: '#374151' }}>
                        Columns to display
                        <div className="flex flex-wrap gap-3 mt-1">
                            {hasAnyLocation && (
                                <label className="flex items-center gap-1.5 cursor-pointer">
                                    <input type="checkbox" checked={showLocation} onChange={e => set({ showLocation: e.target.checked })} />
                                    Location
                                </label>
                            )}
                            {([['volume', 'Volume'], ['traffic', 'Traffic'], ['keyword_difficulty', 'Keyword Difficulty'], ['url', 'URL']] as const).map(([col, label]) => (
                                <label key={col} className="flex items-center gap-1.5 cursor-pointer">
                                    <input type="checkbox" checked={columns.includes(col)} onChange={() => toggleColumn(col)} />
                                    {label}
                                </label>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {result === null ? (
                <p className="text-sm" style={{ color: '#9ca3af' }}>Loading tracked keywords…</p>
            ) : result.status === 'not_configured' ? (
                <EmptyNote text="No Ahrefs Rank Tracker project connected for this client — add a project ID in Client → Integrations." />
            ) : result.status !== 'ok' || !rows ? (
                <EmptyNote text={'message' in result ? result.message : 'Could not load keyword rankings.'} />
            ) : rows.length === 0 ? (
                <EmptyNote text="No tracked keywords found in this Rank Tracker project." />
            ) : (
                <table className="w-full text-sm" style={{ color: '#374151' }}>
                    <thead>
                        <tr className="border-b" style={{ borderColor: '#e5e7eb' }}>
                            {[
                                ...(showLocation ? ['Location'] : []),
                                'Keyword',
                                ...(showVolume ? ['Volume'] : []),
                                ...(showTraffic ? ['Traffic'] : []),
                                ...(showKd ? ['KD'] : []),
                                startLabel, endLabel, 'Change',
                                ...(showUrl ? ['URL'] : []),
                            ].map(h => (
                                <th key={h} className="text-left py-2 pr-3 text-[11px] uppercase tracking-wide font-medium" style={{ color: '#6b7280' }}>{h}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row, i) => (
                            <tr key={`${row.keyword}-${row.location ?? i}`} className="border-b" style={{ borderColor: '#f3f4f6' }}>
                                {showLocation && (
                                    <td className="py-2 pr-3 whitespace-nowrap" style={{ color: '#6b7280' }}>{row.location?.split(',')[0] ?? '—'}</td>
                                )}
                                <td className="py-2 pr-3 font-medium" style={{ color: '#111827' }}>{row.keyword}</td>
                                {showVolume && <td className="py-2 pr-3">{formatMetric(row.volume, 'number')}</td>}
                                {showTraffic && <td className="py-2 pr-3">{formatMetric(row.traffic, 'number')}</td>}
                                {showKd && <td className="py-2 pr-3">{formatMetric(row.keywordDifficulty, 'number')}</td>}
                                <td className="py-2 pr-3">{row.positionPrev ?? '—'}</td>
                                <td className="py-2 pr-3">{row.position ?? '—'}</td>
                                <td className="py-2 pr-3">
                                    {row.positionDiff == null || row.positionDiff === 0 ? (
                                        <span style={{ color: '#9ca3af' }}>—</span>
                                    ) : (
                                        <span style={{ color: row.positionDiff > 0 ? '#16a34a' : '#dc2626', fontWeight: 600 }}>
                                            {row.positionDiff > 0 ? '▲' : '▼'} {Math.abs(row.positionDiff)}
                                        </span>
                                    )}
                                </td>
                                {showUrl && (
                                    <td className="py-2 pr-3 truncate" style={{ maxWidth: 200, color: '#6b7280' }}>{row.url ?? '—'}</td>
                                )}
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
}

/** Dispatch a block to its renderer. Returns null for hidden/empty widgets. */
export function RenderBlock({ block, ctx }: { block: Block; ctx: ReportContext }) {
    switch (block.type) {
        case 'cover': return <CoverBlock block={block} ctx={ctx} />;
        case 'title': return <TitleBlock block={block} ctx={ctx} />;
        case 'text': return <TextBlock block={block} ctx={ctx} />;
        case 'image': return <ImageBlock block={block} ctx={ctx} />;
        case 'grid_comparison':
            return staffOnlyHidden(ctx) ? null : <div className="report-staff-only"><GridComparisonBlock block={block} ctx={ctx} /></div>;
        case 'metrics_overview': return <MetricsOverviewBlock block={block} ctx={ctx} />;
        case 'trend': return <TrendBlock block={block} ctx={ctx} />;
        case 'distribution': return <DistributionBlock ctx={ctx} />;
        case 'organic_table': return <OrganicTableBlock ctx={ctx} />;
        case 'keyword_rankings_table':
            return staffOnlyHidden(ctx) ? null : <div className="report-staff-only"><KeywordRankingsTableBlock block={block} ctx={ctx} /></div>;
        case 'tracked_keywords_gsc': return <TrackedKeywordsReportBlock block={block} ctx={ctx} />;
        case 'roadmap':
        case 'marketing_plan': return <RoadmapReportBlock block={block} ctx={ctx} />;
        case 'gtm_events': return <GtmEventsReportBlock block={block} ctx={ctx} />;
        case 'page_break': return null; // handled by the canvas (page split)
        default: return null;
    }
}
