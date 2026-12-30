'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { CircleAlert } from 'lucide-react';
import { useOrganization } from '@/components/providers/organization-provider';
import { formatHourAmount } from '@/lib/hour-format';
import { getTodayPT, isValidHttpUrl } from '@/lib/seo-catchup/dates';
import { isSeoCatchupEnabledForClient } from '@/lib/seo-catchup/feature-flag';
import type { CatchupLedger } from '@/lib/seo-catchup/ledger';
import type { ClientChangeLogEntry } from '@/lib/supabase/change-log';
import type { ClientProject } from '@/lib/types';

type Preview = NonNullable<CatchupLedger['preview']>;
type Balance = CatchupLedger['balances'][number];

const hours = (value: number) => `${formatHourAmount(value)}h`;
const signed = (value: number) => (value > 0 ? '+' : '') + hours(value);
const staffRoles = new Set(['owner', 'admin', 'member', 'viewer']);
const writeRoles = new Set(['owner', 'admin', 'member']);

function Breakdown({ rows }: { rows: Preview['breakdown'] }) {
    if (!rows.length) return null;
    return (
        <details className="catchupDetails" open>
            <summary>Monthly breakdown</summary>
            <div className="catchupTableWrap">
                <table className="catchupTable">
                    <thead>
                        <tr><th>Month</th><th>Promised</th><th>Logged</th><th>Shortfall</th></tr>
                    </thead>
                    <tbody>
                        {rows.map(row => (
                            <tr key={row.month}>
                                <th scope="row">{row.month}{row.prorated ? ' (prorated)' : ''}</th>
                                <td>{hours(row.promisedHours)}</td>
                                <td>{hours(row.loggedHours)}</td>
                                <td>{hours(row.shortfallHours)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="catchupMuted">Includes any original shortfall. Only budget time logged from the effective date counts.</p>
        </details>
    );
}

function LedgerForm({ url, preview, onSaved, onRefresh }: {
    url: string;
    preview?: Preview;
    onSaved: () => void;
    onRefresh: () => void;
}) {
    const [adjust, setAdjust] = useState(!preview);
    const [delta, setDelta] = useState('');
    const [reason, setReason] = useState('');
    const [month, setMonth] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [needsRefresh, setNeedsRefresh] = useState(false);

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (saving || needsRefresh) return;
        if (adjust && (!Number(delta) || !reason.trim())) {
            setError('Enter non-zero hours and a reason.');
            return;
        }
        const adjustment = adjust ? { hoursDelta: Number(delta), reason: reason.trim(), adjustmentMonth: month || null } : null;
        const body = preview ? {
            changeLogId: preview.changeLogId, periodStart: preview.periodStart, periodEnd: preview.periodEnd,
            openingHours: preview.openingHours, initialAdjustment: adjustment,
        } : adjustment;
        setSaving(true);
        setError('');
        try {
            const response = await fetch(url, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
            });
            const result = await response.json();
            if (!response.ok) {
                setError(result.error ?? 'Could not save catch-up hours.');
                setNeedsRefresh(response.status !== 400);
                setSaving(false);
                return;
            }
        } catch {
            setError('Could not confirm the save. Check the balance before retrying.');
            setNeedsRefresh(true);
            setSaving(false);
            return;
        }
        window.dispatchEvent(new Event('client-activity:data-changed'));
        onSaved();
    }

    return (
        <form onSubmit={submit} className="catchupForm">
            <fieldset disabled={saving || needsRefresh}>
                {preview && (
                    <label className="catchupCheck">
                        <input type="checkbox" checked={adjust} onChange={e => setAdjust(e.target.checked)} />
                        Include an initial adjustment
                    </label>
                )}
                {adjust && (
                    <div className="catchupFields">
                        <p className="catchupMuted">Positive hours increase the balance. Use negative hours to credit work recorded only in Basecamp.</p>
                        <div className="catchupGrid">
                            <label>Hours (+/−)
                                <input type="number" required step="0.01" min="-999999.99" max="999999.99" placeholder="-0.25"
                                    value={delta} onChange={e => setDelta(e.target.value)} />
                            </label>
                            <label>Month (optional)
                                <input type="month" value={month} onChange={e => setMonth(e.target.value)} />
                            </label>
                        </div>
                        <label>Reason
                            <textarea required rows={2} value={reason} onChange={e => setReason(e.target.value)} />
                        </label>
                    </div>
                )}
                <button type="submit" className="catchupBtn" aria-busy={saving}>
                    {saving ? 'Saving…' : preview ? 'Create catch-up balance' : 'Save adjustment'}
                </button>
            </fieldset>
            {error && <p role="alert" className="catchupError"><CircleAlert aria-hidden="true" />{error}</p>}
            {needsRefresh && <button type="button" className="catchupBtn" onClick={onRefresh}>Refresh balance</button>}
        </form>
    );
}

function PlanForm({ balanceId, url, extending, onSaved }: {
    balanceId: string; url: string; extending: boolean; onSaved: () => void;
}) {
    const [target, setTarget] = useState('');
    const [start, setStart] = useState<'next' | 'this'>('next');
    const [reason, setReason] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);

    async function patch(body: Record<string, unknown>) {
        setSaving(true);
        setError('');
        try {
            const response = await fetch(`${url}/${balanceId}`, {
                method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
            });
            const result = await response.json();
            if (!response.ok) {
                setError(result.error ?? 'Could not save the catch-up plan.');
                return;
            }
            onSaved();
        } catch {
            setError('Could not confirm the plan. Refresh before retrying.');
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="catchupFields">
            <details className="catchupDetails">
                <summary>{extending ? 'Extend plan' : 'Set plan'}</summary>
                <form className="catchupForm" onSubmit={event => {
                    event.preventDefault();
                    if (!target) { setError('Choose a target month.'); return; }
                    void patch({ action: extending ? 'extend_plan' : 'set_plan', planStartMonth: start, targetMonth: target });
                }}>
                    <fieldset disabled={saving}>
                        <label>Start
                            <select value={start} onChange={e => setStart(e.target.value as 'next' | 'this')}>
                                <option value="next">Next month</option>
                                <option value="this">This month</option>
                            </select>
                        </label>
                        <label>Target month
                            <input type="month" required value={target} onChange={e => setTarget(e.target.value)} />
                        </label>
                        <button type="submit" className="catchupBtn" aria-busy={saving}>{saving ? 'Saving…' : extending ? 'Extend plan' : 'Set plan'}</button>
                    </fieldset>
                </form>
            </details>
            <details className="catchupDetails">
                <summary>Close balance</summary>
                <form className="catchupForm" onSubmit={event => {
                    event.preventDefault();
                    if (!reason.trim()) { setError('A close reason is required.'); return; }
                    void patch({ action: 'close', reason: reason.trim() });
                }}>
                    <fieldset disabled={saving}>
                        <label>Reason
                            <textarea required rows={2} value={reason} onChange={e => setReason(e.target.value)} />
                        </label>
                        <button type="submit" className="catchupBtn">Close with reason</button>
                    </fieldset>
                </form>
            </details>
            {error && <p role="alert" className="catchupError"><CircleAlert aria-hidden="true" />{error}</p>}
        </div>
    );
}

function BalanceDetails({ balance, adjustments, url, canWrite, onRefresh }: {
    balance: Balance;
    adjustments: CatchupLedger['adjustmentsByBalanceId'][string];
    url: string;
    canWrite: boolean;
    onRefresh: () => void;
}) {
    return (
        <div className="catchupBody">
            <p className="catchupMuted">{balance.periodStart} – {balance.periodEnd}</p>
            <span className={'catchupBadge ' + balance.status}><span className="catchupBadgeDot" aria-hidden="true" />{balance.statusLabel ?? balance.status.replaceAll('_', ' ')}</span>
            <dl className="catchupMetrics">
                {[
                    ['Opening', hours(balance.openingHours)],
                    ['Adjustments', signed(balance.adjustmentTotalHours)],
                    ['Recovered', hours(balance.recoveredOverageHours)],
                    ['Remaining', hours(balance.remainingHours)],
                ].map(([label, amount]) => (
                    <div key={label}>
                        <dt>{label}</dt>
                        <dd>{amount}</dd>
                    </div>
                ))}
            </dl>
            <p className="catchupMuted">Hours above the monthly SEO budget reduce the balance after that month closes. This open month stays provisional until then.</p>
            <Breakdown rows={balance.breakdown} />
            {adjustments.length > 0 && (
                <details className="catchupDetails">
                    <summary>Adjustment history ({adjustments.length})</summary>
                    <ul className="catchupHistory">
                        {adjustments.map(row => (
                            <li key={row.id}>
                                <strong>{signed(row.hoursDelta)}</strong>
                                {row.adjustmentMonth ? ` for ${row.adjustmentMonth}` : ''} · {row.reason}
                                <span className="catchupMuted"> Recorded {getTodayPT(new Date(row.createdAt))} PT</span>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
            {balance.plan?.length > 0 && (
                <details className="catchupDetails" open>
                    <summary>Catch-up plan{balance.targetMonth ? ` · target ${balance.targetMonth}` : ''}</summary>
                    <div className="catchupTableWrap">
                        <table className="catchupTable">
                            <thead><tr><th>Month</th><th>Planned extra</th></tr></thead>
                            <tbody>
                                {balance.plan.map(row => (
                                    <tr key={row.month}><th scope="row">{row.month}</th><td>{hours(row.extraHours)}</td></tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <p className="catchupMuted">The plan is a guide. Nothing is scheduled or sent automatically.</p>
                </details>
            )}
            {typeof balance.progress === 'number' && balance.status !== 'closed' && (
                <p className="catchupMuted">{Math.round(balance.progress * 100)}% recovered
                    {balance.targetMonth ? ` · target ${balance.targetMonth}` : ''}</p>
            )}
            {balance.status === 'behind_pace' && (
                <p role="status" className="catchupError"><CircleAlert aria-hidden="true" />Behind pace: a closed month recovered less than the plan.</p>
            )}
            {canWrite && balance.status !== 'closed' && (
                <>
                    <details className="catchupDetails">
                        <summary>Add adjustment</summary>
                        <LedgerForm url={`${url}/${balance.id}/adjustments`} onSaved={onRefresh} onRefresh={onRefresh} />
                    </details>
                    <PlanForm balanceId={balance.id} url={url} extending={!!balance.targetMonth} onSaved={onRefresh} />
                </>
            )}
        </div>
    );
}

function CorrectionForm({ entry, onCancel, onSaved }: {
    entry: ClientChangeLogEntry;
    onCancel: () => void;
    onSaved: (entry: ClientChangeLogEntry) => void;
}) {
    const [date, setDate] = useState(entry.effectiveDate ?? getTodayPT());
    const [url, setUrl] = useState(entry.approvalUrl ?? '');
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (!reason.trim()) {
            setError('A correction reason is required.');
            return;
        }
        setSaving(true);
        setError('');
        try {
            const response = await fetch(`/api/clients/${entry.clientId}/change-log/${entry.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ effectiveDate: date, approvalUrl: url.trim() || null, reason: reason.trim() }),
            });
            const data = await response.json();
            if (!response.ok) {
                setError(data.error ?? 'Could not save this correction.');
                return;
            }
            onSaved({ ...entry, effectiveDate: data.effectiveDate, approvalUrl: data.approvalUrl ?? undefined });
            window.dispatchEvent(new Event('client-activity:data-changed'));
        } catch {
            setError('Could not confirm the correction. Reload history before retrying.');
        } finally {
            setSaving(false);
        }
    }

    return (
        <form onSubmit={submit} className="catchupForm">
            <fieldset disabled={saving}>
                <label>Effective date (PT)
                    <input type="date" required max={getTodayPT()} value={date} onChange={e => setDate(e.target.value)} />
                </label>
                <label>Approval link (optional)
                    <input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://" />
                </label>
                <label>Reason for correction
                    <textarea required rows={2} value={reason} onChange={e => setReason(e.target.value)} />
                </label>
                {error && <p role="alert" className="catchupError"><CircleAlert aria-hidden="true" />{error}</p>}
                <div className="catchupActions">
                    <button type="button" className="catchupBtn catchupGhost" onClick={onCancel}>Cancel</button>
                    <button type="submit" className="catchupBtn" aria-busy={saving}>
                        {saving ? 'Saving…' : 'Save correction'}
                    </button>
                </div>
            </fieldset>
        </form>
    );
}

function ScopeHistory({ entries, canWrite, onCorrected }: {
    entries: ClientChangeLogEntry[];
    canWrite: boolean;
    onCorrected: () => void;
}) {
    const [editing, setEditing] = useState<string | null>(null);

    return (
        <div className="catchupSection">
            <h3>Scope change history</h3>
            {!entries.length && <p className="catchupMuted">No scope changes yet.</p>}
            {entries.map(entry => (
                <div key={entry.id} className="catchupScopeRow">
                    <div className="catchupScopeHead">
                        <span>{entry.effectiveDate ?? 'Undated'}</span>
                        <span>{entry.prevSeoHours ?? '—'}h → {entry.newSeoHours ?? '—'}h</span>
                        {canWrite && entry.status === 'applied' ? (
                            <button type="button" className="catchupBtn catchupGhost" disabled={editing !== null} onClick={() => setEditing(entry.id)}>Correct date</button>
                        ) : entry.status !== 'applied' ? <span className="catchupMuted">{entry.status}</span> : null}
                        {isValidHttpUrl(entry.approvalUrl) && (
                            <a href={entry.approvalUrl} target="_blank" rel="noopener noreferrer">Approval link</a>
                        )}
                    </div>
                    {editing === entry.id && (
                        <CorrectionForm entry={entry} onCancel={() => setEditing(null)} onSaved={() => {
                            setEditing(null);
                            onCorrected();
                        }} />
                    )}
                </div>
            ))}
        </div>
    );
}

function Ledger({ clientId, owner, canWrite, refreshKey }: {
    clientId: string; owner: boolean; canWrite: boolean; refreshKey?: number;
}) {
    const url = `/api/clients/${clientId}/catchup`;
    const [ledger, setLedger] = useState<CatchupLedger | null>(null);
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    function refresh() {
        setLedger(null);
        setError('');
        setRevision(value => value + 1);
    }

    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
                if (!response.ok) throw new Error();
                const data: CatchupLedger = await response.json();
                if (!controller.signal.aborted) {
                    setError('');
                    setLedger(data);
                }
            } catch {
                if (!controller.signal.aborted) setError('Could not load the catch-up balance.');
            }
        }
        void load();
        return () => controller.abort();
    }, [url, revision, refreshKey]);

    if (error) return <p role="alert" className="catchupError"><CircleAlert aria-hidden="true" />{error} <button type="button" className="catchupBtn" onClick={refresh}>Try again</button></p>;
    if (!ledger) return <p role="status" className="catchupMuted">Loading catch-up hours…</p>;
    const { balances, preview, eligible, ineligibleReason, scopeChanges } = ledger;

    return (
        <div className="catchupBody">
            {!eligible && <p className="catchupMuted">{ineligibleReason}</p>}
            {eligible && !preview && !balances.length && <p className="catchupMuted">No backdated increase needs review for a closed month.</p>}
            {preview && (
                <div className="catchupBody">
                    <p className="catchupMuted">{preview.periodStart} – {preview.periodEnd} · {hours(preview.ruleSnapshot.prevHours)} → {hours(preview.ruleSnapshot.newHours)} per month</p>
                    <p><strong className="catchupHero">{hours(preview.openingHours)}</strong> proposed opening balance</p>
                    <p>{hours(preview.totalPromisedHours)} promised · {hours(preview.totalLoggedHours)} logged</p>
                    <Breakdown rows={preview.breakdown} />
                    {owner ? (
                        <LedgerForm key={preview.changeLogId} url={url} preview={preview} onSaved={refresh} onRefresh={refresh} />
                    ) : <p className="catchupMuted">An organization owner can approve this balance.</p>}
                </div>
            )}
            {balances.map(balance => {
                const details = (
                    <BalanceDetails
                        balance={balance}
                        adjustments={ledger.adjustmentsByBalanceId[balance.id] ?? []}
                        url={url}
                        canWrite={canWrite}
                        onRefresh={refresh}
                    />
                );
                return balance.status === 'closed' ? (
                    <details key={balance.id} className="catchupDetails">
                        <summary>Closed balance · {balance.periodStart} – {balance.periodEnd}</summary>
                        {details}
                    </details>
                ) : <div key={balance.id} className="catchupSection">{details}</div>;
            })}
            <ScopeHistory entries={scopeChanges ?? []} canWrite={canWrite} onCorrected={refresh} />
        </div>
    );
}

export function CatchupWorkspace({ client, refreshKey }: {
    client: Pick<ClientProject, 'id' | 'organizationId'>;
    refreshKey?: number;
}) {
    const { organization, memberships } = useOrganization();
    const role = memberships.find(m => m.organizationId === client.organizationId)?.role;
    if (organization?.id !== client.organizationId || !role || !staffRoles.has(role) || !isSeoCatchupEnabledForClient(client.id)) {
        return null;
    }
    const canWrite = writeRoles.has(role);
    return (
        <article className="catchupScope">
            <div className="catchupHead">
                <h2>SEO catch-up balance</h2>
            </div>
            <Ledger key={client.id} clientId={client.id} owner={role === 'owner'} canWrite={canWrite} refreshKey={refreshKey} />
        </article>
    );
}
