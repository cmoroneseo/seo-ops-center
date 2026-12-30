'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useOrganization } from '@/components/providers/organization-provider';
import { formatHourAmount } from '@/lib/hour-format';
import { getTodayPT } from '@/lib/seo-catchup/dates';
import { isSeoCatchupEnabledForClient } from '@/lib/seo-catchup/feature-flag';
import type { CatchupLedger } from '@/lib/seo-catchup/ledger';
import type { ClientProject } from '@/lib/types';

type Preview = NonNullable<CatchupLedger['preview']>;
type Balance = CatchupLedger['balances'][number];
type Prompt = { changeLogId: string; effectiveDate: string; onCreated: () => void };

const inputClass = 'mt-1 block w-full min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground';
const hours = (value: number) => `${formatHourAmount(value)}h`;
const signed = (value: number) => (value > 0 ? '+' : '') + hours(value);

function Breakdown({ rows }: { rows: Preview['breakdown'] }) {
    if (!rows.length) return null;
    return (
        <details className="text-xs">
            <summary className="cursor-pointer font-medium">Monthly breakdown</summary>
            <div className="mt-2 overflow-x-auto">
                <table className="w-full text-right tabular-nums">
                    <thead className="text-muted-foreground">
                        <tr><th className="text-left">Month</th><th>Promised</th><th>Logged</th><th>Shortfall</th></tr>
                    </thead>
                    <tbody>
                        {rows.map(row => (
                            <tr key={row.month} className="border-t border-border/60">
                                <th scope="row" className="py-1.5 text-left font-normal">{row.month}{row.prorated && ' (prorated)'}</th>
                                <td>{hours(row.promisedHours)}</td><td>{hours(row.loggedHours)}</td><td>{hours(row.shortfallHours)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="mt-2 text-muted-foreground">Includes any original shortfall. Only budget time logged from the effective date counts.</p>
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
        <form onSubmit={submit} className="space-y-2">
            <fieldset disabled={saving || needsRefresh} className="min-w-0 space-y-3">
                {preview && (
                    <label className="flex items-center gap-2">
                        <input type="checkbox" checked={adjust} onChange={e => setAdjust(e.target.checked)} />
                        Include an initial adjustment
                    </label>
                )}
                {adjust && (
                    <div className="max-w-lg space-y-2 rounded-lg bg-muted/40 p-3 text-xs">
                        <p className="text-muted-foreground">Positive hours increase the balance. Use negative hours to credit work recorded only in Basecamp.</p>
                        <div className="grid gap-2 @sm:grid-cols-2">
                            <label>Hours (+/−)
                                <input type="number" required step="0.01" min="-999999.99" max="999999.99" placeholder="-0.25"
                                    value={delta} onChange={e => setDelta(e.target.value)} className={inputClass} />
                            </label>
                            <label>Month (optional)
                                <input type="month" value={month} onChange={e => setMonth(e.target.value)} className={inputClass} />
                            </label>
                        </div>
                        <label className="block">Reason
                            <textarea required rows={2} value={reason} onChange={e => setReason(e.target.value)} className={inputClass} />
                        </label>
                    </div>
                )}
                <button type="submit" disabled={adjust && (!Number(delta) || !reason.trim())}
                    className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
                    {saving ? 'Saving…' : preview ? 'Create catch-up balance' : 'Save adjustment'}
                </button>
            </fieldset>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            {needsRefresh && <button type="button" className="text-primary underline" onClick={onRefresh}>Refresh balance</button>}
        </form>
    );
}

function BalanceDetails({ balance, adjustments, url, onRefresh }: {
    balance: Balance;
    adjustments: CatchupLedger['adjustmentsByBalanceId'][string];
    url: string;
    onRefresh: () => void;
}) {
    return (
        <div className="space-y-3">
            <p className="text-muted-foreground">{balance.periodStart} – {balance.periodEnd} · {balance.status.replaceAll('_', ' ')}</p>
            <dl className="grid max-w-2xl grid-cols-2 gap-3 @lg:grid-cols-4">
                {[
                    ['Opening', hours(balance.openingHours)], ['Adjustments', signed(balance.adjustmentTotalHours)],
                    ['Recovered', hours(balance.recoveredOverageHours)], ['Remaining', hours(balance.remainingHours)],
                ].map(([label, amount]) => (
                    <div key={label}>
                        <dt className="text-xs text-muted-foreground">{label}</dt>
                        <dd className="text-lg font-semibold tabular-nums">{amount}</dd>
                    </div>
                ))}
            </dl>
            <p className="text-xs text-muted-foreground">Hours above the monthly SEO budget reduce the balance after that month closes. This open month stays provisional until then.</p>
            <Breakdown rows={balance.breakdown} />
            {adjustments.length > 0 && (
                <details className="text-xs">
                    <summary className="cursor-pointer font-medium">Adjustment history ({adjustments.length})</summary>
                    <ul className="mt-2 divide-y divide-border">
                        {adjustments.map(row => (
                            <li key={row.id} className="break-words py-2">
                                <strong>{signed(row.hoursDelta)}</strong>{row.adjustmentMonth && ` for ${row.adjustmentMonth}`} · {row.reason}
                                <span className="ml-2 text-muted-foreground">Recorded {getTodayPT(new Date(row.createdAt))} PT</span>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
            {balance.status !== 'closed' && (
                <details>
                    <summary className="cursor-pointer font-medium text-primary">Add adjustment</summary>
                    <LedgerForm url={`${url}/${balance.id}/adjustments`} onSaved={onRefresh} onRefresh={onRefresh} />
                </details>
            )}
        </div>
    );
}

function Ledger({ clientId, owner, prompt, refreshKey }: {
    clientId: string; owner: boolean; prompt?: Prompt; refreshKey?: number;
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

    if (error) return <p role="alert">{error} <button className="text-primary underline" onClick={refresh}>Retry</button></p>;
    if (!ledger) return <p role="status" className="text-muted-foreground">Loading catch-up hours…</p>;
    const { balances, preview, eligible, ineligibleReason } = ledger;
    if (prompt && preview?.changeLogId !== prompt.changeLogId) {
        const message = ineligibleReason ?? (balances.some(b => b.status !== 'closed')
            ? 'A catch-up balance is already open. Review it on the client overview.'
            : prompt.effectiveDate.slice(0, 7) === getTodayPT().slice(0, 7)
                ? 'This month is still open. Review the balance on the client overview after the month ends.'
                : 'No preview is available for this change. Review the client overview for the latest balance.');
        return <p>{message}</p>;
    }

    return (
        <>
            {!eligible && <p className="text-muted-foreground">{ineligibleReason}</p>}
            {eligible && !preview && !balances.length && <p className="text-muted-foreground">No backdated increase needs review for a closed month.</p>}
            {preview && (
                <div className="space-y-3">
                    <p className="text-muted-foreground">{preview.periodStart} – {preview.periodEnd} · {hours(preview.ruleSnapshot.prevHours)} → {hours(preview.ruleSnapshot.newHours)} per month</p>
                    <p><strong className="text-lg tabular-nums">{hours(preview.openingHours)}</strong> proposed opening balance</p>
                    <p>{hours(preview.totalPromisedHours)} promised · {hours(preview.totalLoggedHours)} logged</p>
                    <Breakdown rows={preview.breakdown} />
                    {owner ? (
                        <LedgerForm key={preview.changeLogId} url={url} preview={preview} onSaved={prompt?.onCreated ?? refresh} onRefresh={refresh} />
                    ) : <p className="text-muted-foreground">An organization owner can approve this balance.</p>}
                </div>
            )}
            {!prompt && balances.map(balance => {
                const details = <BalanceDetails balance={balance} adjustments={ledger.adjustmentsByBalanceId[balance.id] ?? []} url={url} onRefresh={refresh} />;
                return balance.status === 'closed' ? (
                    <details key={balance.id} className="border-t border-border pt-3">
                        <summary className="cursor-pointer">Closed balance · {balance.periodStart} – {balance.periodEnd}</summary>
                        {details}
                    </details>
                ) : <div key={balance.id}>{details}</div>;
            })}
        </>
    );
}

export function CatchupBalancePanel({ client, refreshKey, prompt }: {
    client: Pick<ClientProject, 'id' | 'organizationId'>; refreshKey?: number; prompt?: Prompt;
}) {
    const { organization, memberships } = useOrganization();
    const role = memberships.find(m => m.organizationId === client.organizationId)?.role;
    if (organization?.id !== client.organizationId || !role || role === 'viewer' || !isSeoCatchupEnabledForClient(client.id)) return null;
    return (
        <section className="@container min-w-0 space-y-3 rounded-xl border border-border/60 bg-card p-5 text-sm print:hidden">
            <h3 className="text-base font-semibold">SEO catch-up balance</h3>
            <Ledger key={client.id} clientId={client.id} owner={role === 'owner'} prompt={prompt} refreshKey={refreshKey} />
        </section>
    );
}
