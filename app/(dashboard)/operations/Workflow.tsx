import { createAdminClient } from '@/lib/supabase/admin';
import { activeCoverageFilter, sourceCheck } from '@/lib/dashboard/centers';
import { createUserSupabaseClient } from '@/lib/supabase/server';
import { gscAiSearchEnabled } from '@/lib/gsc/flags';
import { ClientAiSearchCard, AiSearchProvider } from '@/components/workspace/ClientAiSearchCard';
import { parseGtmEventsSnapshot, type GtmEventsSnapshot } from '@/lib/reports/gtm-events';
import { CenterNav, WeekNav } from './CenterNav';
import { Editor } from './Editor';
import './centers.css';

const titles = {
    audit: 'Audit queue',
    checkin: 'Weekly check-in',
    event: 'Event registry',
    ai: 'Google AI search report',
};
type Props = {
    view: keyof typeof titles;
    subject?: string;
    entry?: string;
    owner: { userId: string; organizationId: string };
    week: string[];
    current: string;
};

export async function Workflow({ view, subject, entry, owner, week, current }: Props) {
    const db = await createUserSupabaseClient();
    const org = owner.organizationId;
    const [clients, members] = await Promise.all([
        db.from('client_search_coverage')
            .select('id:client_id,name:client_name', { count: 'exact' })
            .match(activeCoverageFilter(org))
            .order('client_name')
            .order('client_id'),
        db
            .from('organization_members')
            .select('user_id,user:users!organization_members_user_id_fkey(full_name)', { count: 'exact' })
            .eq('organization_id', org),
    ]);
    const team =
        members.data?.map((m) => ({
            id: String(m.user_id),
            name: String([m.user].flat()[0]?.full_name || 'Member ' + m.user_id.slice(0, 6)),
        })) ?? [];
    const options = view === 'checkin' ? team : (clients.data ?? []);
    const selected = subject ? options.find((o) => o.id === subject) : options[0];
    const available = members.count === team.length && clients.count === clients.data?.length && selected;
    const issues: string[] = [];
    let snapshot: GtmEventsSnapshot | null = null;
    let tasks: { id: string; title: string; status: string; tags: string[] }[] | null = [];
    let entries: { id: string; date: string; hours: number; linked: boolean }[] | null = [];
    if (available && view === 'event') {
        const [reports, work, coverage] = await Promise.all([
            db
                .from('reports')
                .select('sections,report_month')
                .eq('organization_id', org)
                .eq('client_id', selected.id)
                .order('report_month', { ascending: false })
                .order('updated_at', { ascending: false })
                .limit(12),
            db
                .from('tasks')
                .select('id,title,status,tags', { count: 'exact' })
                .eq('organization_id', org)
                .eq('client_id', selected.id)
                .contains('tags', ['measurement'])
                .not('status', 'in', '(done,approved)'),
            createAdminClient()
                .from('client_search_coverage')
                .select('ga4_sync_status,gsc_sync_status,ga4_last_success_at,gsc_last_success_at')
                .match(activeCoverageFilter(org))
                .eq('client_id', selected.id)
                .maybeSingle(),
        ]);
        const source = coverage.data;
        if (source) {
            const now = Date.now();
            const checks = [
                ['Google Analytics 4', sourceCheck(source.ga4_sync_status, source.ga4_last_success_at, now)],
                ['Search Console', sourceCheck(source.gsc_sync_status, source.gsc_last_success_at, now)],
            ];
            for (const [label, result] of checks) {
                if (result !== 'Recent sync') issues.push(label + ' · ' + result);
            }
        } else issues.push('Sync evidence unavailable');
        tasks = work.data?.length === work.count ? work.data : null;
        for (const r of reports.data ?? []) {
            if (r.sections?.version !== 2 || !Array.isArray(r.sections.blocks)) continue;
            for (const b of r.sections.blocks) {
                if (b?.type !== 'gtm_events') continue;
                const saved = parseGtmEventsSnapshot(b.props?.snapshot);
                if (
                    saved?.reportMonth === r.report_month &&
                    saved &&
                    Number.isFinite(Date.parse(saved.capturedAt))
                ) {
                    snapshot = saved;
                    break;
                }
            }
            if (snapshot) break;
        }
    }
    if (view === 'event' && !snapshot) issues.push('Event snapshot unavailable');
    if (available && view === 'audit') {
        const response = await db
            .from('time_logs')
            .select('id,date,hours,tasks(basecamp_todo_id,client_id,organization_id)', { count: 'exact' })
            .eq('organization_id', org)
            .eq('client_id', selected.id)
            .eq('status', 'logged')
            .eq('import_status', 'mapped')
            .gte('date', week[0])
            .lte('date', week[6])
            .order('date', { ascending: false });
        entries =
            response.data?.length === response.count
                ? response.data.map((row) => {
                      const t = [row.tasks].flat()[0];
                      return {
                          id: row.id,
                          date: row.date,
                          hours: Number(row.hours),
                          linked: !!(
                              t?.basecamp_todo_id &&
                              t.client_id === selected.id &&
                              t.organization_id === org
                          ),
                      };
                  })
                : null;
    }
    return (
        <div className="approved opsCenters">
            <CenterNav view={view} week={view === 'audit' ? week[0] : undefined} client={view === 'checkin' ? undefined : selected?.id} />
            <h1>{titles[view]}</h1>
            {view === 'audit' && <WeekNav start={week[0]} current={current} client={selected?.id ?? null} />}
            {!available ? (
                <p>Selection unavailable. Reopen this tab to retry.</p>
            ) : (
                <>
                    <form className="centerTools" action="/operations">
                        <input type="hidden" name="view" value={view} />
                        {view === 'audit' && <input type="hidden" name="week" value={week[0]} />}
                        <label>
                            {view === 'checkin' ? 'Team member' : 'Client'}{' '}
                            <select key={selected.id} name="subject" defaultValue={selected.id}>
                                {options.map((o) => (
                                    <option key={o.id} value={o.id}>
                                        {o.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <button>Switch</button>
                    </form>
                    {view === 'ai' ? (
                        <div className="centerList">
                            <h2>{selected.name}</h2>
                            <p>
                                Search Console includes Google AI clicks in web clicks. ChatGPT referrals are
                                separate.
                            </p>
                            {gscAiSearchEnabled() ? (
                                <AiSearchProvider value>
                                    <ClientAiSearchCard clientId={selected.id} />
                                </AiSearchProvider>
                            ) : (
                                <p>AI search reporting is disabled.</p>
                            )}
                        </div>
                    ) : (
                        <Editor
                            preview={process.env.VERCEL_ENV === 'preview'}
                            key={[view, selected.id, entry, week[0]].join('/')}
                            kind={view}
                            owner={owner}
                            subject={selected.id}
                            name={selected.name}
                            team={team}
                            week={week[0]}
                            entries={entries}
                            entry={entry}
                            tasks={tasks}
                            issues={issues}
                            month={snapshot?.reportMonth}
                            events={snapshot?.events ?? []}
                        />
                    )}
                </>
            )}
        </div>
    );
}
