'use client';

import { formatHourAmount } from '@/lib/hour-format';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import { Activity, AlertTriangle, Clock, StickyNote, ChevronDown, ChevronUp, FileText, UserCheck, Plug, Unlink, Settings2, MoreVertical, Printer, Download, Pencil, RefreshCw, CheckSquare, ClipboardList, Send, Package, Building2, Target, Shield, FileCheck2, History } from 'lucide-react';
// ChevronDown/ChevronUp kept — used in TimeLogRow and NoteRow expand toggles
import { ClientProject, TimeLog, ClientNote, ClientAssignment, ClientActivityEvent } from '@/lib/types';
import { BASECAMP_CONFLICT_MESSAGE, isBasecampConflict } from '@/lib/basecamp/timesheet-conflict';
import { getTimeLogs } from '@/lib/supabase/time-logs';
import { EditTimeLogSheet } from '@/components/timer/EditTimeLogSheet';
import { getClientNotes } from '@/lib/supabase/client-notes';
import { getClientAssignments } from '@/lib/supabase/client-assignments';
import { ApprovalLink } from './ScopeChangeHistory';
import { isSeoCatchupEnabledForClient } from '@/lib/seo-catchup/feature-flag';
import { getClientActivity, isClientVisibleEvent } from '@/lib/supabase/client-activity';
import { groupClientActivity, type ActivityCorrelationInput } from '@/lib/workspace/activity-grouping';
import { activityTimeZone, finishedOnAnnotation } from '@/lib/workspace/completion-annotation';
import { getOrganizationMembers } from '@/lib/supabase/organizations';
import { useOrganization } from '@/components/providers/organization-provider';
import { cn } from '@/lib/utils';
import { isExternalHref, safeHref } from '@/lib/links/safe-href';

type ActivityType = 'all' | 'hours' | 'notes' | 'tasks' | 'deliverables' | 'updates' | 'assignments' | 'integrations';

type ActivityItem =
    | { type: 'time_log'; data: TimeLog; date: Date }
    | { type: 'note'; data: ClientNote; date: Date }
    | { type: 'assignment'; data: ClientAssignment; date: Date }
    | { type: 'integration_event'; data: ClientActivityEvent; date: Date }
    /** One Stop confirmation that logged time and completed its task. */
    | { type: 'time_and_completion'; data: TimeLog; event: ClientActivityEvent; date: Date };

function eventDomain(eventType: string): Exclude<ActivityType, 'all'> {
    if (eventType.startsWith('task.')) return 'tasks';
    if (eventType.startsWith('deliverable.')) return 'deliverables';
    if (eventType.startsWith('client.') || eventType.startsWith('retainer.') || eventType.startsWith('catchup.')) return 'updates';
    if (eventType.startsWith('timesheet.')) return 'hours';
    if (eventType.startsWith('campaign.')) return 'updates';
    if (eventType.startsWith('vault.')) return 'updates';
    return 'integrations';
}

/**
 * Filter domains an item belongs to. A grouped time-and-completion item shows
 * under both Hours and Tasks while still counting once in All.
 */
function domainsOf(item: ActivityItem): Exclude<ActivityType, 'all'>[] {
    if (item.type === 'time_log') return ['hours'];
    if (item.type === 'note') return ['notes'];
    if (item.type === 'assignment') return ['assignments'];
    if (item.type === 'time_and_completion') return ['hours', 'tasks'];
    return [eventDomain(item.data.eventType)];
}

/** Hours contributed by an item, counted exactly once per underlying log. */
function itemHours(item: ActivityItem): number {
    if (item.type !== 'time_log' && item.type !== 'time_and_completion') return 0;
    // A capped bot timer is visible here and stays out of the hour total until accepted.
    if (item.data.status === 'needs_review' || item.data.status === 'paused') return 0;
    return item.data.hours;
}

/** Fold correlated Stop-confirmation effects into one presentation item. */
function correlateActivityItems(items: ActivityItem[]): ActivityItem[] {
    const inputs: ActivityCorrelationInput<ActivityItem>[] = items.map(item => {
        if (item.type === 'time_log') {
            return {
                item,
                kind: 'time_log' as const,
                id: item.data.id,
                occurredAt: item.date.toISOString(),
                operationId: item.data.operationId,
                taskId: item.data.taskId,
                clientId: item.data.clientId,
                actorId: item.data.userId,
                hours: item.data.hours,
            };
        }
        if (item.type === 'integration_event') {
            return {
                item,
                kind: item.data.eventType === 'task.completed' ? 'task_completed' as const : 'other' as const,
                id: item.data.id,
                occurredAt: item.date.toISOString(),
                operationId: item.data.operationId,
                taskId: item.data.metadata.taskId as string | undefined,
                clientId: item.data.clientId,
                actorId: item.data.actorId,
            };
        }
        return { item, kind: 'other' as const, id: item.data.id, occurredAt: item.date.toISOString() };
    });

    return groupClientActivity(inputs).map(grouped => {
        if (grouped.kind !== 'time_and_completion') return grouped.timeLog ?? grouped.event!;
        const timeItem = grouped.timeLog as Extract<ActivityItem, { type: 'time_log' }>;
        const eventItem = grouped.event as Extract<ActivityItem, { type: 'integration_event' }>;
        return {
            type: 'time_and_completion' as const,
            data: timeItem.data,
            event: eventItem.data,
            date: new Date(grouped.occurredAt),
        };
    });
}

interface ActivityFeedProps {
    client: ClientProject;
    refreshKey?: number; // increment to force refresh
}

function formatDate(date: Date): string {
    const now = new Date();
    const diffDays = Math.floor((now.getTime() - date.getTime()) / 86400000);
    const includeYear = date.getFullYear() !== now.getFullYear();
    const dateStr = date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        ...(includeYear ? { year: 'numeric' } : {}),
    });
    if (diffDays === 0) return `Today — ${dateStr}`;
    if (diffDays === 1) return `Yesterday — ${dateStr}`;
    return dateStr;
}

function groupByDate(items: ActivityItem[]): { label: string; items: ActivityItem[] }[] {
    const groups: Map<string, ActivityItem[]> = new Map();
    for (const item of items) {
        const label = formatDate(item.date);
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label)!.push(item);
    }
    return Array.from(groups.entries()).map(([label, items]) => ({ label, items }));
}

function renderNoteText(text: string) {
    const parts = text.split(/(\[[^\]]+\]\([^)]+\))/g);
    return parts.map((part, i) => {
        const match = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (match) {
            // Never trust the captured URL. A note reading
            // `[click](javascript:alert(document.cookie))` used to render as a
            // working script link; a rejected URL now degrades to plain label
            // text so what the person typed is still readable.
            const href = safeHref(match[2]);
            if (!href) return <span key={i}>{match[1]}</span>;
            const external = isExternalHref(href);
            return (
                <a
                    key={i}
                    href={href}
                    target={external ? '_blank' : undefined}
                    rel={external ? 'noopener noreferrer' : undefined}
                    className="text-primary underline underline-offset-2 hover:opacity-80"
                >
                    {match[1]}
                </a>
            );
        }
        return <span key={i}>{part}</span>;
    });
}

function TimeLogRow({ log, onEdit, loggerName }: { log: TimeLog; onEdit: (log: TimeLog) => void; loggerName?: string }) {
    const [expanded, setExpanded] = useState(false);
    const [showNotes, setShowNotes] = useState(false);
    const hasDescription = log.description && log.description.trim().length > 0;
    const longDesc = hasDescription && log.description.length > 60;
    const hasNotes = log.sessionNotes && log.sessionNotes.length > 0;

    return (
        <div className="group flex items-start gap-3 py-3">
            <div className="w-7 h-7 rounded-full bg-blue-500/10 flex items-center justify-center shrink-0 mt-0.5">
                <Clock className="h-3.5 w-3.5 text-blue-500" />
            </div>
            <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                    <p className="text-sm leading-snug">
                        <span className="font-semibold text-blue-500">{formatHourAmount(log.hours)} h</span>
                        <span className="text-foreground/80">{log.status === 'paused' ? ' paused' : ' logged'}</span>
                        {loggerName && <span className="text-foreground/80"> by <span className="font-semibold">{loggerName}</span></span>}
                        <span className="text-muted-foreground text-xs ml-1.5">
                            {new Date(log.date.includes('T') ? log.date : log.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                        </span>
                        {log.status === 'needs_review' && (
                            <span className="inline-flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-500 ml-1.5 align-middle">
                                <AlertTriangle className="h-2.5 w-2.5" />
                                Review — stopped at the timer cap
                            </span>
                        )}
                        {log.status === 'paused' && (
                            <span className="inline-flex items-center gap-1 text-[10px] text-foreground/80 ml-1.5 align-middle">
                                Paused
                            </span>
                        )}
                        {log.basecampEntryId && !log.basecampSyncError && (
                            <span
                                className="inline-flex items-center gap-1 text-[10px] text-muted-foreground/70 ml-1.5 align-middle"
                                title="Synced to Basecamp timesheet"
                            >
                                <Send className="h-2.5 w-2.5" />
                                Basecamp
                            </span>
                        )}
                        {log.basecampSyncError && (
                            <span
                                className="inline-flex items-center gap-1 text-[10px] text-yellow-600 dark:text-yellow-500 ml-1.5 align-middle"
                                title={log.basecampSyncError}
                            >
                                <Send className="h-2.5 w-2.5" />
                                {isBasecampConflict(log.basecampSyncError) ? BASECAMP_CONFLICT_MESSAGE : 'Basecamp failed'}
                            </span>
                        )}
                    </p>
                    <div className="flex items-center gap-1 shrink-0">
                        {longDesc && (
                            <button
                                onClick={() => setExpanded(!expanded)}
                                className="text-muted-foreground hover:text-foreground transition-colors mt-0.5"
                            >
                                {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                            </button>
                        )}
                        {log.status !== 'paused' && (
                            <button
                                onClick={() => onEdit(log)}
                                className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-foreground mt-0.5 ml-1"
                                title="Edit entry"
                            >
                                <Pencil className="h-3.5 w-3.5" />
                            </button>
                        )}
                    </div>
                </div>
                {(hasDescription || log.taskTitle) && (
                    <p className={cn(
                        'text-xs text-muted-foreground mt-0.5 leading-relaxed',
                        !expanded && longDesc && 'truncate'
                    )}>
                        {hasDescription && log.description}
                        {log.taskTitle && (
                            <span className={hasDescription ? 'ml-1.5' : ''}>
                                {hasDescription && '·'} <span className="italic">via "{log.taskTitle}"</span>
                            </span>
                        )}
                    </p>
                )}
                {hasNotes && (
                    <div className="mt-1.5">
                        <button
                            onClick={() => setShowNotes(p => !p)}
                            className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                        >
                            <StickyNote className="h-3 w-3" />
                            {log.sessionNotes.length} session note{log.sessionNotes.length !== 1 ? 's' : ''}
                            {showNotes ? <ChevronUp className="h-2.5 w-2.5" /> : <ChevronDown className="h-2.5 w-2.5" />}
                        </button>
                        {showNotes && (
                            <div className="mt-1.5 pl-2 border-l-2 border-primary/20 space-y-1.5">
                                {log.sessionNotes.map(n => (
                                    <div key={n.id}>
                                        <p className="text-xs text-foreground/80 leading-relaxed">{renderNoteText(n.text)}</p>
                                        <span className="text-[10px] text-muted-foreground">
                                            {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

function NoteRow({ note }: { note: ClientNote }) {
    const [expanded, setExpanded] = useState(false);
    const longContent = note.content.length > 80;

    function getInitials(name: string) {
        return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
    }

    return (
        <div className="flex items-start gap-3 py-3">
            <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center text-[10px] font-bold text-primary shrink-0 mt-0.5">
                {getInitials(note.authorName)}
            </div>
            <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                    <p className="text-sm leading-snug">
                        <span className="font-semibold">{note.authorName}</span>
                        <span className="text-muted-foreground"> added a note</span>
                        <span className="text-muted-foreground text-xs ml-1.5">
                            {new Date(note.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                        </span>
                    </p>
                    {longContent && (
                        <button
                            onClick={() => setExpanded(!expanded)}
                            className="text-muted-foreground hover:text-foreground transition-colors shrink-0 mt-0.5"
                        >
                            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </button>
                    )}
                </div>
                <p className={cn(
                    'text-xs text-muted-foreground mt-0.5 leading-relaxed whitespace-pre-wrap',
                    !expanded && longContent && 'line-clamp-2'
                )}>
                    {note.content}
                </p>
            </div>
        </div>
    );
}

function AssignmentRow({ assignment }: { assignment: ClientAssignment }) {
    return (
        <div className="flex items-start gap-3 py-3">
            <div className="w-7 h-7 rounded-full bg-amber-500/10 flex items-center justify-center shrink-0 mt-0.5">
                <UserCheck className="h-3.5 w-3.5 text-amber-500" />
            </div>
            <div className="flex-1 min-w-0">
                <p className="text-sm leading-snug">
                    <span className="text-muted-foreground">Reassigned to </span>
                    <span className="font-semibold text-amber-500">{assignment.assignedTo}</span>
                    {assignment.assignedBy && (
                        <span className="text-muted-foreground"> by {assignment.assignedBy}</span>
                    )}
                    <span className="text-muted-foreground text-xs ml-1.5">
                        {new Date(assignment.assignedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                </p>
                {assignment.notes && (
                    <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed italic">
                        "{assignment.notes}"
                    </p>
                )}
            </div>
        </div>
    );
}

const SERVICE_LABELS: Record<string, string> = {
    ga4: 'Google Analytics 4',
    gsc: 'Google Search Console',
    gbp: 'Google Business Profile',
    ahrefs: 'Ahrefs',
    basecamp: 'Basecamp',
    'google-sheets': 'Google Sheets',
};

function IntegrationEventRow({ event }: { event: ClientActivityEvent }) {
    const { eventType, metadata, actorName, occurredAt } = event;
    const service = metadata.service as string;
    const serviceLabel = SERVICE_LABELS[service] ?? service?.toUpperCase();
    const displayName = metadata.display_name as string | undefined;
    const oldDisplayName = metadata.old_display_name as string | undefined;
    const locationAddress = metadata.location_address as string | undefined;

    const isConnect = eventType === 'integration.connected';
    const isDisconnect = eventType === 'integration.disconnected';
    const isReconfig = eventType === 'integration.reconfigured';
    const isImport = eventType === 'integration.tasks_imported';
    const importedCount = metadata.imported as number | undefined;

    const iconColor = isConnect ? 'text-green-500' : isDisconnect ? 'text-red-400' : isImport ? 'text-blue-500' : 'text-yellow-500';
    const bgColor = isConnect ? 'bg-green-500/10' : isDisconnect ? 'bg-red-400/10' : isImport ? 'bg-blue-500/10' : 'bg-yellow-500/10';
    const Icon = isConnect ? Plug : isDisconnect ? Unlink : isImport ? Download : Settings2;

    return (
        <div className="flex items-start gap-3 py-3">
            <div className={`w-7 h-7 rounded-full ${bgColor} flex items-center justify-center shrink-0 mt-0.5`}>
                <Icon className={`h-3.5 w-3.5 ${iconColor}`} />
            </div>
            <div className="flex-1 min-w-0">
                <p className="text-sm leading-snug">
                    {actorName && <span className="font-semibold">{actorName} </span>}
                    {isConnect && <span className="text-foreground/80">connected </span>}
                    {isDisconnect && <span className="text-foreground/80">disconnected </span>}
                    {isReconfig && <span className="text-foreground/80">changed </span>}
                    {isImport && (
                        <span className="text-foreground/80">
                            imported {importedCount ?? ''} task{importedCount === 1 ? '' : 's'} from{' '}
                        </span>
                    )}
                    <span className={`font-medium ${iconColor}`}>{serviceLabel}</span>
                    <span className="text-muted-foreground text-xs ml-1.5">
                        {new Date(occurredAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                </p>
                {displayName && (isConnect || isReconfig) && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                        {isReconfig && oldDisplayName ? (
                            <><span className="line-through opacity-50">{oldDisplayName}</span> → {displayName}</>
                        ) : (
                            <>{displayName}{locationAddress ? ` · ${locationAddress}` : ''}</>
                        )}
                    </p>
                )}
            </div>
        </div>
    );
}

function RetainerRow({ event, showScope }: { event: ClientActivityEvent; showScope: boolean }) {
    const correction = event.eventType === 'retainer.effective_date_corrected';
    if (correction && !showScope) return null;
    const { metadata, actorName, occurredAt } = event;
    const oldHours = metadata.oldSeoHours as number | undefined;
    const newHours = metadata.newSeoHours as number | undefined;
    const note = (correction ? metadata.reason : metadata.note) as string | null | undefined;
    const hoursChanged = oldHours !== undefined && newHours !== undefined && oldHours !== newHours;

    return (
        <div className="flex items-start gap-3 py-3">
            <div className="w-7 h-7 rounded-full bg-violet-500/10 flex items-center justify-center shrink-0 mt-0.5">
                <RefreshCw className="h-3.5 w-3.5 text-violet-500" />
            </div>
            <div className="flex-1 min-w-0">
                <p className="text-sm leading-snug">
                    {actorName && <span className="font-semibold">{actorName} </span>}
                    <span className="text-foreground/80">{correction ? 'corrected the effective date' : 'updated retainer'}</span>
                    {hoursChanged && (
                        <span className="text-muted-foreground"> — SEO hours </span>
                    )}
                    {hoursChanged && (
                        <span className="text-violet-500 font-medium">{oldHours}h → {newHours}h</span>
                    )}
                    <span className="text-muted-foreground text-xs ml-1.5">
                        {new Date(occurredAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                </p>
                {showScope && (
                    <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground print:hidden">
                        {correction ? (
                            <span>{String(metadata.previousEffectiveDate ?? 'Undated')} → {String(metadata.newEffectiveDate)}</span>
                        ) : typeof metadata.effectiveDate === 'string' && <span>Effective {metadata.effectiveDate}</span>}
                        <ApprovalLink url={metadata.approvalUrl} />
                    </div>
                )}
                {note && (
                    <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed italic">"{note}"</p>
                )}
            </div>
        </div>
    );
}

function CatchupRow({ event }: { event: ClientActivityEvent }) {
    const { metadata, actorName, occurredAt } = event;
    const created = event.eventType === 'catchup.created';
    const amount = created ? metadata.openingHours : metadata.hoursDelta;
    const verb = event.eventType === 'catchup.plan_set' ? ' set a catch-up plan'
        : event.eventType === 'catchup.plan_extended' ? ' extended the catch-up plan'
        : event.eventType === 'catchup.closed' ? ' closed the catch-up balance'
        : event.eventType === 'catchup.back_on_track' ? ' marked the catch-up balance back on track'
        : created ? ' created an SEO catch-up balance' : ' adjusted the SEO catch-up balance';
    return (
        <div className="flex items-start gap-3 py-3 print:hidden">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-500/10">
                <History className="h-3.5 w-3.5 text-violet-500" />
            </div>
            <div className="min-w-0 flex-1">
                <p className="text-sm leading-snug">
                    <span className="font-semibold">{actorName || 'Staff'}</span>
                    {verb}
                    {typeof amount === 'number' && (
                        <span className="font-medium tabular-nums"> · {!created && amount > 0 ? '+' : ''}{formatHourAmount(amount)}h</span>
                    )}
                    <span className="ml-1.5 text-xs text-muted-foreground">
                        {new Date(occurredAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                </p>
                {created && typeof metadata.periodStart === 'string' && typeof metadata.periodEnd === 'string' && (
                    <p className="mt-0.5 text-xs text-muted-foreground">{metadata.periodStart} – {metadata.periodEnd}</p>
                )}
                {!created && (
                    <p className="mt-0.5 break-words text-xs text-muted-foreground">
                        {typeof metadata.adjustmentMonth === 'string' && `${metadata.adjustmentMonth} · `}
                        {typeof metadata.reason === 'string' && metadata.reason}
                    </p>
                )}
            </div>
        </div>
    );
}

function humanizeStatus(s?: string): string {
    if (!s) return '';
    return s.replace(/_/g, ' ');
}

/** Finish day, only when it is not the day this feed row was recorded. */
function completionNote(
    occurredAt: string,
    metadata: Record<string, unknown>,
    timeZone: string,
): string | null {
    return finishedOnAnnotation({
        occurredAt,
        completedAt: typeof metadata.completedAt === 'string' ? metadata.completedAt : null,
        timeZone,
    });
}

function TaskEventRow({ event, timeZone }: { event: ClientActivityEvent; timeZone: string }) {
    const { eventType, metadata, actorName, occurredAt } = event;
    const title = metadata.title as string | undefined;
    const category = metadata.category as string | undefined;
    const priority = metadata.priority as string | undefined;
    const status = metadata.status as string | undefined;

    const parentTitle = metadata.parentTitle as string | undefined;

    const isCompleted = eventType === 'task.completed';
    const isAssigned = eventType === 'task.assigned';
    const isStatus = eventType === 'task.status_changed';
    const finished = isCompleted ? completionNote(occurredAt, metadata, timeZone) : null;
    // Real subtask vs. a recurring-task backlink (which reuses the parent's title).
    const isSubtask = eventType === 'task.created' && !!metadata.parentTaskId && parentTitle !== title;

    const accent = isCompleted ? 'text-green-500' : isAssigned ? 'text-amber-500' : 'text-blue-500';
    const bg = isCompleted ? 'bg-green-500/10' : isAssigned ? 'bg-amber-500/10' : 'bg-blue-500/10';
    const Icon = isCompleted ? CheckSquare : isAssigned ? UserCheck : ClipboardList;

    let verb = 'created task ';
    if (isCompleted) verb = 'completed task ';
    else if (isAssigned) verb = 'updated assignees on ';
    else if (isStatus) verb = 'updated task ';
    else if (isSubtask) verb = 'created subtask ';

    return (
        <div className="flex items-start gap-3 py-3">
            <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${bg}`}>
                <Icon className={`h-3.5 w-3.5 ${accent}`} />
            </div>
            <div className="flex-1 min-w-0">
                <p className="text-sm leading-snug">
                    {actorName && <span className="font-semibold">{actorName} </span>}
                    <span className="text-foreground/80">{verb}</span>
                    {title && <span className={`font-medium ${accent}`}>"{title}"</span>}
                    {finished && <span className="text-muted-foreground" data-completion-finished={finished}> · {finished}</span>}
                    {isStatus && status && <span className="text-muted-foreground"> → <span className="capitalize">{humanizeStatus(status)}</span></span>}
                    <span className="text-muted-foreground text-xs ml-1.5">
                        {new Date(occurredAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                </p>
                {isSubtask && parentTitle && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                        in <span className="text-foreground/70">"{parentTitle}"</span>
                    </p>
                )}
                {!isSubtask && !isStatus && !isAssigned && (category || priority) && (
                    <p className="text-xs text-muted-foreground mt-0.5 capitalize">
                        {[category, priority ? `${priority} priority` : null].filter(Boolean).join(' · ')}
                    </p>
                )}
            </div>
        </div>
    );
}

function DeliverableEventRow({ event }: { event: ClientActivityEvent }) {
    const { eventType, metadata, actorName, occurredAt } = event;
    const title = metadata.title as string | undefined;
    const fromStatus = metadata.fromStatus as string | undefined;
    const toStatus = metadata.toStatus as string | undefined;

    const isPublished = eventType === 'deliverable.published';
    const isCreated = eventType === 'deliverable.created';

    const accent = isPublished ? 'text-green-500' : isCreated ? 'text-indigo-500' : 'text-amber-500';
    const bg = isPublished ? 'bg-green-500/10' : isCreated ? 'bg-indigo-500/10' : 'bg-amber-500/10';
    const Icon = isPublished ? Send : Package;

    const verb = isPublished ? 'published ' : isCreated ? 'created deliverable ' : 'updated deliverable ';

    return (
        <div className="flex items-start gap-3 py-3">
            <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${bg}`}>
                <Icon className={`h-3.5 w-3.5 ${accent}`} />
            </div>
            <div className="flex-1 min-w-0">
                <p className="text-sm leading-snug">
                    {actorName && <span className="font-semibold">{actorName} </span>}
                    <span className="text-foreground/80">{verb}</span>
                    {title && <span className={`font-medium ${accent}`}>"{title}"</span>}
                    <span className="text-muted-foreground text-xs ml-1.5">
                        {new Date(occurredAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                </p>
                {!isCreated && !isPublished && fromStatus && toStatus && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                        <span className="line-through opacity-50">{fromStatus}</span> → {toStatus}
                    </p>
                )}
            </div>
        </div>
    );
}

function ClientEventRow({ event }: { event: ClientActivityEvent }) {
    const { eventType, metadata, actorName, occurredAt } = event;
    const isCreated = eventType === 'client.created';
    const isTier = eventType === 'client.tier_changed';

    let detail: ReactNode = null;
    let verb = 'onboarded the client';
    if (eventType === 'client.status_changed') {
        verb = 'changed status';
        detail = <><span className="line-through opacity-50">{String(metadata.fromStatus ?? '')}</span> → {String(metadata.toStatus ?? '')}</>;
    } else if (isTier) {
        verb = 'changed tier';
        detail = <>Tier {String(metadata.fromTier ?? '')} → Tier {String(metadata.toTier ?? '')}</>;
    }

    return (
        <div className="flex items-start gap-3 py-3">
            <div className="w-7 h-7 rounded-full bg-teal-500/10 flex items-center justify-center shrink-0 mt-0.5">
                <Building2 className="h-3.5 w-3.5 text-teal-500" />
            </div>
            <div className="flex-1 min-w-0">
                <p className="text-sm leading-snug">
                    {actorName && <span className="font-semibold">{actorName} </span>}
                    <span className="text-foreground/80">{verb}</span>
                    <span className="text-muted-foreground text-xs ml-1.5">
                        {new Date(occurredAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                </p>
                {detail && <p className="text-xs text-muted-foreground mt-0.5">{detail}</p>}
            </div>
        </div>
    );
}

function CampaignEventRow({ event }: { event: ClientActivityEvent }) {
    const { eventType, metadata, actorName, occurredAt } = event;

    const CAMPAIGN_VERBS: Record<string, string> = {
        'campaign.created': 'created campaign plan',
        'campaign.submitted_for_review': 'submitted campaign plan for review',
        'campaign.approved': 'approved campaign plan',
        'campaign.phase_status_changed': 'updated campaign phase',
        'campaign.expectation_flagged': 'flagged an expectation at risk',
        'campaign.kpi_rebaselined': 'rebaselined a KPI',
    };

    const verb = CAMPAIGN_VERBS[eventType] ?? 'updated campaign plan';
    const template = metadata.template as string | undefined;
    const phase = metadata.phase as string | undefined;
    const newStatus = metadata.newStatus as string | undefined;

    const isApproved = eventType === 'campaign.approved';
    const isFlagged = eventType === 'campaign.expectation_flagged';

    const accent = isApproved ? 'text-green-500' : isFlagged ? 'text-red-500' : 'text-purple-500';
    const bg = isApproved ? 'bg-green-500/10' : isFlagged ? 'bg-red-500/10' : 'bg-purple-500/10';
    const Icon = isFlagged ? Shield : Target;

    return (
        <div className="flex items-start gap-3 py-3">
            <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${bg}`}>
                <Icon className={`h-3.5 w-3.5 ${accent}`} />
            </div>
            <div className="flex-1 min-w-0">
                <p className="text-sm leading-snug">
                    {actorName && <span className="font-semibold">{actorName} </span>}
                    <span className="text-foreground/80">{verb}</span>
                    <span className="text-muted-foreground text-xs ml-1.5">
                        {new Date(occurredAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                </p>
                {template && template !== 'blank' && (
                    <p className="text-xs text-muted-foreground mt-0.5">Template: {template.replace(/_/g, ' ')}</p>
                )}
                {phase && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                        {phase}{newStatus ? ` → ${newStatus.replace(/_/g, ' ')}` : ''}
                    </p>
                )}
            </div>
        </div>
    );
}

/** Dispatch a logged activity event to the right row renderer by domain. */
/**
 * A client-month approval or reopen.
 *
 * Shows the approved totals as recorded at the time. It never recomputes them
 * from current data — that is the whole point of the snapshot.
 */
function TimesheetApprovalRow({ event }: { event: ClientActivityEvent }) {
    const { eventType, metadata, actorName, occurredAt } = event;
    const isApproved = eventType === 'timesheet.client_month_approved';

    const month = metadata.month as string | undefined;
    const note = metadata.note as string | undefined;
    const entryCount = metadata.entryCount as number | undefined;
    const eligibleMinutes = (isApproved
        ? metadata.eligibleMinutes
        : metadata.approvedEligibleMinutes) as number | undefined;

    const accent = isApproved ? 'text-green-500' : 'text-amber-500';
    const bg = isApproved ? 'bg-green-500/10' : 'bg-amber-500/10';
    const Icon = isApproved ? FileCheck2 : History;

    const hours = typeof eligibleMinutes === 'number'
        ? `${Math.floor(eligibleMinutes / 60)}h ${String(eligibleMinutes % 60).padStart(2, '0')}m`
        : null;

    return (
        <div className="flex items-start gap-3 py-3">
            <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${bg}`}>
                <Icon className={`h-3.5 w-3.5 ${accent}`} />
            </div>
            <div className="flex-1 min-w-0">
                <p className="text-sm leading-snug">
                    {actorName && <span className="font-semibold">{actorName} </span>}
                    <span className="text-foreground/80">
                        {isApproved ? 'approved timesheets for ' : 'reopened timesheets for '}
                    </span>
                    {month && <span className={`font-medium ${accent}`}>{month}</span>}
                    <span className="text-muted-foreground text-xs ml-1.5">
                        {new Date(occurredAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                </p>
                {hours && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                        {hours} of SEO budget time
                        {typeof entryCount === 'number' ? ` · ${entryCount} entries` : ''}
                        {isApproved ? ' · locked snapshot' : ' · prior snapshot kept'}
                    </p>
                )}
                {note && (
                    <p className="text-xs text-muted-foreground mt-0.5 italic">"{note}"</p>
                )}
            </div>
        </div>
    );
}

const VAULT_VERBS: Record<string, string> = {
    'vault.entry_created': 'saved a vault entry',
    'vault.entry_superseded': 'superseded a vault entry',
    'vault.entry_archived': 'archived a vault entry',
    'vault.entry_pin_review': 'updated a vault entry',
    'vault.suggestion_proposed': 'proposed a vault entry',
    'vault.suggestion_accepted': 'accepted a vault proposal',
    'vault.suggestion_dismissed': 'dismissed a vault proposal',
    'vault.suggestion_withdrawn': 'withdrew a vault proposal',
};

function VaultEventRow({ event }: { event: ClientActivityEvent }) {
    const title = typeof event.metadata.title === 'string' ? event.metadata.title : null;
    return (
        <div className="flex items-start gap-3 py-3">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10">
                <History className="h-3.5 w-3.5 text-primary" />
            </div>
            <p className="text-sm leading-snug">
                {event.actorName && <span className="font-semibold">{event.actorName} </span>}
                <span className="text-foreground/80">{VAULT_VERBS[event.eventType] ?? 'updated the vault'}</span>
                {title && <span className="font-medium"> “{title}”</span>}
            </p>
        </div>
    );
}

function EventRow({ event, timeZone, showScope }: { event: ClientActivityEvent; timeZone: string; showScope: boolean }) {
    const t = event.eventType;
    if (t === 'catchup.created' || t === 'catchup.adjusted' || t.startsWith('catchup.')) {
        return showScope ? <CatchupRow event={event} /> : null;
    }
    if (t === 'retainer.amended' || t === 'retainer.effective_date_corrected') {
        return <div className="print:hidden"><RetainerRow event={event} showScope={showScope} /></div>;
    }
    if (t.startsWith('task.')) return <TaskEventRow event={event} timeZone={timeZone} />;
    if (t.startsWith('deliverable.')) return <DeliverableEventRow event={event} />;
    if (t.startsWith('client.')) return <ClientEventRow event={event} />;
    if (t.startsWith('campaign.')) return <CampaignEventRow event={event} />;
    if (t.startsWith('timesheet.')) return <TimesheetApprovalRow event={event} />;
    if (t.startsWith('vault.')) return <VaultEventRow event={event} />;
    return <IntegrationEventRow event={event} />;
}

// ── PDF Export ─────────────────────────────────────────────────────────────

/**
 * One Stop confirmation, rendered once. The time log and the completion event
 * remain separate audit rows; only their presentation is merged, and the hours
 * are stated a single time.
 */
function TimeAndCompletionRow({
    log,
    event,
    onEdit,
    loggerName,
    timeZone,
}: {
    log: TimeLog;
    event: ClientActivityEvent;
    onEdit: (log: TimeLog) => void;
    loggerName?: string;
    timeZone: string;
}) {
    const title = (event.metadata.title as string | undefined) ?? log.taskTitle;
    const actor = event.actorName ?? loggerName;
    const finished = completionNote(event.occurredAt, event.metadata, timeZone);

    return (
        <div className="group flex items-start gap-3 py-3">
            <div className="w-7 h-7 rounded-full bg-green-500/10 flex items-center justify-center shrink-0 mt-0.5">
                <CheckSquare className="h-3.5 w-3.5 text-green-500" />
            </div>
            <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                    <p className="text-sm leading-snug">
                        {actor && <span className="font-semibold">{actor} </span>}
                        <span className="text-foreground/80">completed </span>
                        {title && <span className="font-medium text-green-500">&quot;{title}&quot;</span>}
                        {finished && <span className="text-muted-foreground" data-completion-finished={finished}> · {finished}</span>}
                        <span className="text-foreground/80"> and logged </span>
                        <span className="font-semibold text-blue-500">{formatHourAmount(log.hours)} h</span>
                    </p>
                    <button
                        onClick={() => onEdit(log)}
                        className="shrink-0 opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-foreground"
                        aria-label="Edit time entry"
                    >
                        <Pencil className="h-3 w-3" />
                    </button>
                </div>
                {log.description && (
                    <p className="text-xs text-muted-foreground mt-0.5">{log.description}</p>
                )}
                {log.basecampSyncError ? (
                    <p className="text-xs text-yellow-600 dark:text-yellow-500 mt-0.5">
                        {isBasecampConflict(log.basecampSyncError) ? BASECAMP_CONFLICT_MESSAGE : 'Basecamp sync failed'}
                    </p>
                ) : log.basecampSyncedAt ? (
                    <p className="text-xs text-muted-foreground/70 mt-0.5">Synced to Basecamp</p>
                ) : null}
            </div>
        </div>
    );
}

function clientInitials(name: string) {
    return name.split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2);
}

function buildPrintHTML(client: ClientProject, items: ActivityItem[], memberNames: Record<string, string> = {}, rangeLabel?: string, timeZone = activityTimeZone()): string {
    const initials = clientInitials(client.clientName);
    const now = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    const totalHours = items.reduce((s, i) => s + itemHours(i), 0);

    function fmtDate(d: Date) {
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    }

    const rows = items.map(item => {
        if (item.type === 'time_and_completion') {
            const log = item.data as TimeLog;
            const who = memberNames[log.userId];
            const title = (item.event.metadata.title as string | undefined) ?? log.taskTitle ?? 'task';
            const finished = completionNote(item.event.occurredAt, item.event.metadata, timeZone);
            return `<tr><td>${fmtDate(item.date)}</td><td><strong>${formatHourAmount(log.hours)} h logged</strong>${who ? ` by ${who}` : ''}</td><td>Completed "${title}"${finished ? ` · ${finished}` : ''}</td></tr>`;
        }
        if (item.type === 'time_log') {
            const log = item.data as TimeLog;
            const who = memberNames[log.userId];
            const desc = [log.description || 'SEO Work', log.taskTitle ? `via "${log.taskTitle}"` : ''].filter(Boolean).join(' · ');
            return `<tr><td>${fmtDate(item.date)}</td><td><strong>${formatHourAmount(log.hours)} h logged</strong>${who ? ` by ${who}` : ''}</td><td>${desc}</td></tr>`;
        }
        if (item.type === 'note') {
            const note = item.data as ClientNote;
            return `<tr><td>${fmtDate(item.date)}</td><td>Note by ${note.authorName}</td><td>${note.content}</td></tr>`;
        }
        if (item.type === 'assignment') {
            const a = item.data as ClientAssignment;
            return `<tr><td>${fmtDate(item.date)}</td><td>Reassigned</td><td>To ${a.assignedTo}${a.assignedBy ? ` by ${a.assignedBy}` : ''}</td></tr>`;
        }
        if (item.type === 'integration_event') {
            const e = item.data as ClientActivityEvent;
            const m = e.metadata;
            // "domain.action" → "Domain action"
            const label = e.eventType.replace(/\./g, ' ').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
            let detail = '';
            if (e.eventType.startsWith('integration.')) {
                detail = ({ ga4: 'Google Analytics 4', gsc: 'Google Search Console', gbp: 'Google Business Profile', ahrefs: 'Ahrefs', basecamp: 'Basecamp' } as Record<string, string>)[m.service as string] ?? String(m.service ?? '');
            } else if (m.title) {
                detail = String(m.title);
            } else if (m.toStatus) {
                detail = `${m.fromStatus ?? ''} → ${m.toStatus}`;
            } else if (m.clientName) {
                detail = String(m.clientName);
            }
            if (e.eventType === 'task.completed') {
                const finished = completionNote(e.occurredAt, m, timeZone);
                if (finished) detail = detail ? `${detail} · ${finished}` : finished;
            }
            if (e.actorName) detail = detail ? `${detail} · ${e.actorName}` : String(e.actorName);
            return `<tr><td>${fmtDate(item.date)}</td><td>${label}</td><td>${detail}</td></tr>`;
        }
        return '';
    }).join('');

    return `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>Activity Feed – ${client.clientName}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; margin: 40px; color: #111; font-size: 13px; }
  .header { display: flex; align-items: center; gap: 16px; margin-bottom: 32px; border-bottom: 2px solid #e5e7eb; padding-bottom: 20px; }
  .logo { width: 52px; height: 52px; border-radius: 50%; background: #6366f1; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 700; flex-shrink: 0; overflow: hidden; }
  .logo img { width: 52px; height: 52px; object-fit: cover; border-radius: 50%; }
  .client-name { font-size: 22px; font-weight: 700; margin: 0 0 2px; }
  .meta { color: #6b7280; font-size: 12px; margin: 0; }
  .stats { display: flex; gap: 24px; margin-bottom: 24px; }
  .stat { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px 18px; }
  .stat-value { font-size: 20px; font-weight: 700; color: #6366f1; }
  .stat-label { font-size: 11px; color: #6b7280; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #6b7280; padding: 8px 12px; border-bottom: 1px solid #e5e7eb; }
  td { padding: 10px 12px; border-bottom: 1px solid #f3f4f6; vertical-align: top; }
  td:first-child { white-space: nowrap; color: #6b7280; font-size: 12px; }
  tr:last-child td { border-bottom: none; }
  @media print { body { margin: 24px; } }
</style></head><body>
<div class="header">
  <div class="logo">${client.logoUrl ? `<img src="${client.logoUrl}" alt="${client.clientName}" />` : initials}</div>
  <div>
    <p class="client-name">${client.clientName}</p>
    <p class="meta">Activity Report &nbsp;·&nbsp; ${rangeLabel ? `${rangeLabel} &nbsp;·&nbsp; ` : ''}Generated ${now}</p>
  </div>
</div>
<div class="stats">
  <div class="stat"><div class="stat-value">${totalHours.toFixed(1)}h</div><div class="stat-label">Total Hours Logged</div></div>
  <div class="stat"><div class="stat-value">${items.filter(i => itemHours(i) > 0).length}</div><div class="stat-label">Work Sessions</div></div>
  <div class="stat"><div class="stat-value">${items.filter(i => i.type === 'note').length}</div><div class="stat-label">Notes</div></div>
  <div class="stat"><div class="stat-value">${items.length}</div><div class="stat-label">Total Events</div></div>
</div>
<table>
  <thead><tr><th>Date</th><th>Event</th><th>Details</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
</body></html>`;
}

function renderPrintWindow(html: string, print: boolean) {
    const win = window.open('', '_blank');
    if (!win) return;
    win.document.write(html);
    win.document.close();
    win.focus();
    if (print) setTimeout(() => { win.print(); }, 400);
}

/** Keep items whose date falls within [from, to] (either bound optional). */
function itemsInRange(items: ActivityItem[], from: string, to: string): ActivityItem[] {
    const fromDate = from ? new Date(from + 'T00:00:00') : null;
    const toDate = to ? new Date(to + 'T23:59:59') : null;
    return items.filter(i => {
        if (fromDate && i.date < fromDate) return false;
        if (toDate && i.date > toDate) return false;
        return true;
    });
}

function formatRangeLabel(from: string, to: string): string | undefined {
    const fmt = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    if (from && to) return `${fmt(from)} – ${fmt(to)}`;
    if (from) return `From ${fmt(from)}`;
    if (to) return `Through ${fmt(to)}`;
    return undefined;
}

// ── Three-dot menu ──────────────────────────────────────────────────────────

function FeedMenu({ client, items, memberNames, timeZone }: { client: ClientProject; items: ActivityItem[]; memberNames: Record<string, string>; timeZone: string }) {
    const [open, setOpen] = useState(false);
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        function handleClick(e: MouseEvent) {
            if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
        }
        document.addEventListener('mousedown', handleClick);
        return () => document.removeEventListener('mousedown', handleClick);
    }, []);

    const ranged = (from || to) ? itemsInRange(items, from, to) : items;
    const rangeLabel = formatRangeLabel(from, to);

    function doExport(print: boolean) {
        setOpen(false);
        const html = buildPrintHTML(client, ranged, memberNames, rangeLabel, timeZone);
        renderPrintWindow(html, print);
    }

    return (
        <div ref={ref} className="relative">
            <button
                onClick={() => setOpen(v => !v)}
                className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                aria-label="Feed options"
            >
                <MoreVertical className="h-4 w-4" />
            </button>
            {open && (
                <div className="absolute right-0 top-full mt-1 z-50 w-64 rounded-lg border border-border bg-card shadow-lg py-1">
                    {/* Date range */}
                    <div className="px-3 py-2">
                        <div className="flex items-center justify-between mb-1.5">
                            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Export range</span>
                            {(from || to) && (
                                <button
                                    onClick={() => { setFrom(''); setTo(''); }}
                                    className="text-[11px] text-primary hover:opacity-80"
                                >
                                    Clear
                                </button>
                            )}
                        </div>
                        <div className="flex items-center gap-1.5">
                            <input
                                type="date"
                                value={from}
                                max={to || undefined}
                                onChange={e => setFrom(e.target.value)}
                                className="flex-1 min-w-0 text-xs bg-background border border-border rounded-md px-2 py-1 text-foreground"
                            />
                            <span className="text-muted-foreground text-xs">→</span>
                            <input
                                type="date"
                                value={to}
                                min={from || undefined}
                                onChange={e => setTo(e.target.value)}
                                className="flex-1 min-w-0 text-xs bg-background border border-border rounded-md px-2 py-1 text-foreground"
                            />
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-1.5">
                            {from || to
                                ? `${ranged.length} of ${items.length} event${items.length !== 1 ? 's' : ''} in range`
                                : `All ${items.length} event${items.length !== 1 ? 's' : ''}`}
                        </p>
                    </div>
                    <div className="border-t border-border my-1" />
                    <button
                        onClick={() => doExport(false)}
                        disabled={ranged.length === 0}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-foreground hover:bg-muted transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
                    >
                        <Download className="h-3.5 w-3.5 text-muted-foreground" />
                        Download PDF
                    </button>
                    <button
                        onClick={() => doExport(true)}
                        disabled={ranged.length === 0}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-foreground hover:bg-muted transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
                    >
                        <Printer className="h-3.5 w-3.5 text-muted-foreground" />
                        Print
                    </button>
                </div>
            )}
        </div>
    );
}

export function ActivityFeed({ client, refreshKey }: ActivityFeedProps) {
    const { organization, memberships } = useOrganization();
    const role = memberships.find(m => m.organizationId === client.organizationId)?.role;
    const showScope = organization?.id === client.organizationId && isSeoCatchupEnabledForClient(client.id) && !!role && role !== 'viewer';
    // Read during render. Rows appear only after the client load effect, so
    // this is the viewer's zone — the same clock the completion prompt uses —
    // and falls back to the overview's Pacific day when the zone is unknown.
    const timeZone = activityTimeZone();
    const [allItems, setAllItems] = useState<ActivityItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState<ActivityType>('all');
    const [editingLog, setEditingLog] = useState<TimeLog | null>(null);
    const [memberNames, setMemberNames] = useState<Record<string, string>>({});

    useEffect(() => {
        if (!organization) return;
        setLoading(true);
        Promise.all([
            getTimeLogs(organization.id, { clientId: client.id, includeNeedsReview: true }),
            getClientNotes(client.id),
            getClientAssignments(client.id),
            getClientActivity(client.id, showScope ? 'workspace-scope' : 'workspace'),
            getOrganizationMembers(organization.id),
        ]).then(([logs, notes, assignments, activityEvents, members]) => {
            setMemberNames(
                Object.fromEntries(
                    members.map(m => [m.userId, m.user.fullName || m.user.email || 'Unknown']),
                ),
            );
            const items: ActivityItem[] = [
                ...logs.map(l => ({
                    type: 'time_log' as const,
                    data: l,
                    date: new Date(l.date.includes('T') ? l.date : l.date + 'T00:00:00'),
                })),
                ...notes.map(n => ({
                    type: 'note' as const,
                    data: n,
                    date: new Date(n.createdAt),
                })),
                ...assignments.map(a => ({
                    type: 'assignment' as const,
                    data: a,
                    date: new Date(a.assignedAt),
                })),
                ...activityEvents.map(e => ({
                    type: 'integration_event' as const,
                    data: e,
                    date: new Date(e.occurredAt),
                })),
            ];
            items.sort((a, b) => b.date.getTime() - a.date.getTime());
            setAllItems(correlateActivityItems(items));
            setLoading(false);
        });
    }, [organization?.id, client.id, refreshKey, showScope]);

    const filtered = filter === 'all'
        ? allItems
        : allItems.filter(i => domainsOf(i).includes(filter));

    const grouped = groupByDate(filtered);
    const reportItems = allItems.filter(item => item.type !== 'integration_event' || isClientVisibleEvent(item.data.eventType));

    const counts = allItems.reduce((acc, i) => {
        for (const domain of domainsOf(i)) acc[domain] = (acc[domain] ?? 0) + 1;
        return acc;
    }, {} as Record<string, number>);
    const hourCount = counts.hours ?? 0;
    const noteCount = counts.notes ?? 0;
    const assignmentCount = counts.assignments ?? 0;
    const totalHours = allItems.reduce((sum, i) => sum + itemHours(i), 0);

    return (
        <div className="rounded-xl border border-border/50 bg-card overflow-hidden">
            {/* Header */}
            <div className="px-6 py-4 border-b border-border/50 bg-muted/20">
                <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                        <Activity className="h-4 w-4 text-primary" />
                        <h3 className="text-lg font-semibold">Activity Feed</h3>
                        {allItems.length > 0 && (
                            <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full font-medium">
                                {allItems.length}
                            </span>
                        )}
                    </div>
                    <FeedMenu client={client} items={reportItems} memberNames={memberNames} timeZone={timeZone} />
                </div>

                {/* Stats row */}
                {allItems.length > 0 && (
                    <div className="flex items-center gap-4 text-xs text-muted-foreground mb-3 flex-wrap">
                        <span className="flex items-center gap-1">
                            <Clock className="h-3 w-3 text-blue-500" />
                            <span className="font-semibold text-blue-500">{totalHours.toFixed(1)}h</span> total
                        </span>
                        <span className="flex items-center gap-1">
                            <FileText className="h-3 w-3" />
                            {hourCount} sessions
                        </span>
                        <span className="flex items-center gap-1">
                            <StickyNote className="h-3 w-3 text-primary" />
                            {noteCount} notes
                        </span>
                        {assignmentCount > 0 && (
                            <span className="flex items-center gap-1">
                                <UserCheck className="h-3 w-3 text-amber-500" />
                                {assignmentCount} reassignment{assignmentCount !== 1 ? 's' : ''}
                            </span>
                        )}
                    </div>
                )}

                {/* Filter tabs */}
                <div className="flex gap-1 bg-background rounded-lg p-1 border border-border w-fit flex-wrap">
                    {([
                        { key: 'all', label: `All (${allItems.length})` },
                        { key: 'hours', label: `Hours (${hourCount})` },
                        { key: 'notes', label: `Notes (${noteCount})` },
                        ...(counts.tasks ? [{ key: 'tasks', label: `Tasks (${counts.tasks})` }] : []),
                        ...(counts.deliverables ? [{ key: 'deliverables', label: `Deliverables (${counts.deliverables})` }] : []),
                        ...(counts.updates ? [{ key: 'updates', label: `Updates (${counts.updates})` }] : []),
                        ...(assignmentCount > 0 ? [{ key: 'assignments', label: `Assignments (${assignmentCount})` }] : []),
                        ...(counts.integrations ? [{ key: 'integrations', label: `Integrations (${counts.integrations})` }] : []),
                    ] as { key: ActivityType; label: string }[]).map(f => (
                        <button
                            key={f.key}
                            onClick={() => setFilter(f.key)}
                            className={cn(
                                'px-3 py-1 text-xs font-medium rounded-md transition-all capitalize',
                                filter === f.key
                                    ? 'bg-primary text-primary-foreground shadow-sm'
                                    : 'text-muted-foreground hover:text-foreground'
                            )}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* Feed */}
            {loading ? (
                <div className="px-6 py-8 text-center text-sm text-muted-foreground">Loading activity...</div>
            ) : filtered.length === 0 ? (
                <div className="px-6 py-10 text-center">
                    <Activity className="h-8 w-8 text-muted-foreground/30 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">No activity yet</p>
                    <p className="text-xs text-muted-foreground/50 mt-1">
                        Log hours or add notes to start tracking
                    </p>
                </div>
            ) : (
                <div className="overflow-y-auto max-h-[520px] px-6 pb-4 scroll-smooth">
                    {grouped.map(group => (
                        <div key={group.label}>
                            <div className="sticky top-0 bg-card/95 backdrop-blur-sm py-2 mt-4 first:mt-3 z-10">
                                <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                    {group.label}
                                </span>
                            </div>
                            <div className="divide-y divide-border/30">
                                {group.items.map(item => (
                                    <div key={`${item.type}-${item.data.id}`}>
                                        {item.type === 'time_and_completion' ? (
                                            <TimeAndCompletionRow
                                                log={item.data}
                                                event={item.event}
                                                onEdit={setEditingLog}
                                                loggerName={memberNames[item.data.userId]}
                                                timeZone={timeZone}
                                            />
                                        ) : item.type === 'time_log' ? (
                                            <TimeLogRow log={item.data} onEdit={setEditingLog} loggerName={memberNames[item.data.userId]} />
                                        ) : item.type === 'note' ? (
                                            <NoteRow note={item.data} />
                                        ) : item.type === 'assignment' ? (
                                            <AssignmentRow assignment={item.data} />
                                        ) : (
                                            <EventRow event={item.data} timeZone={timeZone} showScope={showScope} />
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {editingLog && (
                <EditTimeLogSheet
                    key={editingLog.id}
                    log={editingLog}
                    onClose={() => setEditingLog(null)}
                    onSaved={updated => {
                        setAllItems(prev => prev.map(item => (
                            (item.type === 'time_log' || item.type === 'time_and_completion')
                                && item.data.id === updated.id
                                ? { ...item, data: updated }
                                : item
                        )));
                        setEditingLog(null);
                    }}
                />
            )}
        </div>
    );
}
