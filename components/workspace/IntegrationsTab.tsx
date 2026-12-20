'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, AlertCircle, Unlink, ExternalLink, RefreshCw, Key, Settings2, X, ToggleLeft, ToggleRight, Download } from 'lucide-react';
import { ClientIntegration, IntegrationService } from '@/lib/types';
import { IntegrationGrid, IntegrationIcon, IntegrationCardId, IntegrationCardItem } from './IntegrationGrid';
import { GscPropertySelector } from './GscPropertySelector';
import { GscConnectionCard } from './GscConnectionCard';
import { GooglePropertyPicker } from './GooglePropertyPicker';
import { BasecampImportModal } from './BasecampImportModal';
import { BasecampPlanListFields } from './BasecampPlanListFields';
import { ClientSheetSync } from './ClientSheetSync';
import { WhatConvertsSettings } from './WhatConvertsSettings';
import { SemrushProjectSettings } from './SemrushProjectSettings';
import { useOrganization } from '@/components/providers/organization-provider';
import { cn } from '@/lib/utils';
import { ga4PickerRequested } from '@/lib/agency-dashboard/ga4-link';
import { GA4_RECONNECT_ANALYTICS_LABEL } from '@/lib/ga4/connection-health';
import { Ga4KeyEventPicker } from './Ga4KeyEventPicker';
import type { SheetConfig } from '@/lib/google/sheet-config-route';
import { parseSheetLink } from '@/lib/google/sheet-link';
import { connectedAccountLabel, googleConnectPath } from '@/lib/google/account';
import { authorizedProjectId } from '@/lib/basecamp/project-selection';
import {
    emptyBasecampIntegrationScope,
    integrationScopeFromCatalog,
} from '@/lib/basecamp/scope-state';

interface Props {
    clientId: string;
    clientName?: string;
    website?: string;
}

interface ServiceConfig {
    service: IntegrationService;
    label: string;
    description: string;
    group: 'ga4-gsc' | 'gbp' | 'ahrefs' | 'gtm';
    icon: string;
}

const SERVICES: ServiceConfig[] = [
    {
        service: 'ga4',
        label: 'Google Analytics 4',
        description: 'Sessions, new visitors, bounce rate',
        group: 'ga4-gsc',
        icon: '📊',
    },
    {
        service: 'gsc',
        label: 'Google Search Console',
        description: 'Organic traffic, impressions, keyword positions',
        group: 'ga4-gsc',
        icon: '🔍',
    },
    {
        service: 'gtm',
        label: 'Google Tag Manager',
        description: 'Which events the site tags record. Read-only.',
        group: 'gtm',
        icon: '🏷️',
    },
    {
        service: 'gbp',
        label: 'Google Business Profile',
        description: 'GBP impressions, calls, directions, website clicks, reviews',
        group: 'gbp',
        icon: '📍',
    },
    {
        service: 'ahrefs',
        label: 'Ahrefs',
        description: 'Domain Rating, ranked keywords, top 10/20/50',
        group: 'ahrefs',
        icon: '🔗',
    },
];

async function getClientIntegrations(clientId: string, orgId?: string): Promise<ClientIntegration[]> {
    const params = new URLSearchParams({ clientId });
    if (orgId) params.set('orgId', orgId);

    const res = await fetch(`/api/integrations/status?${params.toString()}`, {
        credentials: 'same-origin',
    });

    if (!res.ok) {
        throw new Error('Unable to load integrations');
    }

    const data = await res.json();
    return Array.isArray(data.integrations) ? data.integrations : [];
}

async function requestSheetConfig(endpoint: string, options?: RequestInit): Promise<SheetConfig> {
    const response = await fetch(endpoint, options);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error || 'Unable to load or save the Google Sheets link.');
    return data;
}

function EcommerceBackfill({ clientId }: { clientId: string }) {
    const [running, setRunning] = useState(false);
    const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();

    async function backfill() {
        setRunning(true);
        setFeedback(undefined);
        const fallback = 'Unable to backfill GA4 ecommerce. Try again later.';
        try {
            const response = await fetch(`/api/clients/${encodeURIComponent(clientId)}/ga4/ecommerce-revenue/sync`, {
                method: 'POST',
            });
            const data = await response.json();
            if (!response.ok || !data?.ok) {
                setFeedback({ message: data?.error || fallback, error: true });
                return;
            }
            const revenue = data.revenue.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
            setFeedback({ message: data.purchases === 0
                ? 'No earned ecommerce purchases in the last 90 days'
                : `Synced ${data.purchases.toLocaleString('en-US')} ${data.purchases === 1 ? 'purchase' : 'purchases'} · ${revenue} SEO revenue (last 90 days)`,
            });
        } catch {
            setFeedback({ message: fallback, error: true });
        } finally {
            setRunning(false);
        }
    }

    return <>
        <button
            type="button"
            onClick={backfill}
            disabled={running}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground border border-border hover:border-primary/40 rounded-md px-2.5 py-1.5 transition-all disabled:opacity-50"
        >
            <Download className="h-3.5 w-3.5" />
            {running ? 'Backfilling…' : 'Backfill 90d Ecommerce'}
        </button>
        <p aria-live="polite" className={cn('order-last basis-full text-xs empty:sr-only', feedback?.error ? 'text-destructive' : 'text-muted-foreground')}>
            {feedback?.message}
        </p>
    </>;
}

export function IntegrationsTab({ clientId, clientName, website }: Props) {
    const { organization } = useOrganization();
    const searchParams = useSearchParams();
    const router = useRouter();

    const [integrations, setIntegrations] = useState<ClientIntegration[]>([]);
    const [loading, setLoading] = useState(true);
    // Basecamp config state
    const [bcProjects, setBcProjects] = useState<{ id: number; name: string }[]>([]);
    const [bcTodolists, setBcTodolists] = useState<{ id: number; title: string; name: string }[]>([]);
    const [bcProjectId, setBcProjectId] = useState('');
    const [bcTodolistId, setBcTodolistId] = useState('');
    const [bcOnboardingTodolistId, setBcOnboardingTodolistId] = useState('');
    const [bcSyncEnabled, setBcSyncEnabled] = useState(false);
    const [bcTimesheetEnabled, setBcTimesheetEnabled] = useState(false);
    const [bcTimesheetCheck, setBcTimesheetCheck] = useState<{ timesheetEnabled: boolean; recordingFound: boolean } | null>(null);
    const [bcSaving, setBcSaving] = useState(false);
    const [bcConfigured, setBcConfigured] = useState<boolean | null>(null); // null = not checked yet
    const [bcImportOpen, setBcImportOpen] = useState(false);
    const [ahrefsKey, setAhrefsKey] = useState('');
    const [ahrefsSaving, setAhrefsSaving] = useState(false);
    const [ahrefsError, setAhrefsError] = useState('');
    const [rankTrackerProjectId, setRankTrackerProjectId] = useState('');
    const [rankTrackerSaving, setRankTrackerSaving] = useState(false);
    const [rankTrackerError, setRankTrackerError] = useState('');
    const [disconnecting, setDisconnecting] = useState<IntegrationService | null>(null);
    const [showPropertyPicker, setShowPropertyPicker] = useState<'ga4-gsc' | 'gbp' | 'gtm' | null>(null);
    const openedGa4PickerFor = useRef<string | null>(null);
    const [showKeyEvents, setShowKeyEvents] = useState(false);
    const [showGscPicker, setShowGscPicker] = useState(false);
    const [toast, setToast] = useState('');
    const [selectedService, setSelectedService] = useState<IntegrationCardId | null>(null);

    useEffect(() => { setSelectedService(null); }, [clientId]);

    const [sheetConfig, setSheetConfig] = useState<SheetConfig | null>(null);
    const [sheetUrl, setSheetUrl] = useState('');
    const [sheetLoadError, setSheetLoadError] = useState('');
    const [sheetSaving, setSheetSaving] = useState(false);
    const sheetEndpoint = `/api/clients/${encodeURIComponent(clientId)}/sheet-config`;
    const sheetDraft = sheetUrl.trim() ? parseSheetLink(sheetUrl) : null;
    const sheetError = sheetDraft?.ok === false ? sheetDraft.error : undefined;
    const savedSheet = sheetConfig?.roadmap_sheet_url ? parseSheetLink(sheetConfig.roadmap_sheet_url) : null;

    useEffect(() => {
        const controller = new AbortController();
        requestSheetConfig(sheetEndpoint, { signal: controller.signal })
            .then(config => {
                if (controller.signal.aborted) return;
                setSheetConfig(config);
                setSheetUrl(config.roadmap_sheet_url ?? '');
            })
            .catch(error => {
                if (!controller.signal.aborted) setSheetLoadError(error.message);
            });
        return () => controller.abort();
    }, [sheetEndpoint]);

    async function saveSheetMirror(enabled: boolean) {
        setSheetSaving(true);
        try {
            setSheetConfig(await requestSheetConfig(sheetEndpoint, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled }),
            }));
            setToast(enabled ? 'Sheet mirror enabled' : 'Sheet mirror disabled');
        } catch (error) {
            setToast(error instanceof Error ? error.message : 'Unable to save the sheet mirror setting.');
        } finally {
            setSheetSaving(false);
        }
    }

    async function saveSheetConfig(url: string | null) {
        setSheetSaving(true);
        try {
            const config = await requestSheetConfig(sheetEndpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ roadmap_sheet_url: url }),
            });
            setSheetConfig(config);
            setSheetUrl(config.roadmap_sheet_url ?? '');
            setToast(config.roadmap_sheet_id ? 'Google Sheets link saved' : 'Google Sheets link removed');
        } catch (error) {
            setToast(error instanceof Error ? error.message : 'Unable to save the Google Sheets link.');
        } finally {
            setSheetSaving(false);
        }
    }

    const orgId = organization?.id;

    useEffect(() => {
        if (!clientId) return;
        getClientIntegrations(clientId, orgId)
            .then(setIntegrations)
            .catch(() => setIntegrations([]))
            .finally(() => setLoading(false));
    }, [clientId, orgId]);

    // Show feedback toast after OAuth redirect
    useEffect(() => {
        const success = searchParams.get('integrationSuccess');
        const error = searchParams.get('integrationError');
        if (success) {
            // Refresh integrations list
            getClientIntegrations(clientId, orgId).then(setIntegrations).catch(() => {});
            // Both groups need a location/property picker before they're fully active
            if (success === 'gsc') {
                setSelectedService('gsc');
                setShowGscPicker(true);
            } else if (success === 'ga4-gsc' || success === 'ga4') {
                setSelectedService('ga4');
                setShowPropertyPicker('ga4-gsc');
            } else if (success === 'gbp') {
                setSelectedService('gbp');
                setShowPropertyPicker('gbp');
            } else if (success === 'gtm') {
                setSelectedService('gtm');
                setShowPropertyPicker('gtm');
            }
            // Strip query param
            const url = new URL(window.location.href);
            url.searchParams.delete('integrationSuccess');
            router.replace(url.pathname + url.search);
        } else if (error) {
            setToast(`Connection failed: ${error.replace(/_/g, ' ')}`);
            const url = new URL(window.location.href);
            url.searchParams.delete('integrationError');
            router.replace(url.pathname + url.search);
        }
    }, [clientId, orgId, router, searchParams]);

    useEffect(() => {
        if (!ga4PickerRequested(searchParams.get('picker')) || openedGa4PickerFor.current === clientId) return;
        openedGa4PickerFor.current = clientId;
        setSelectedService('ga4');
        setShowPropertyPicker('ga4-gsc');
    }, [clientId, searchParams]);

    useEffect(() => {
        const setup = searchParams.get('setup');
        if (setup === 'search-console') setSelectedService('gsc');
        else if (setup === 'ga4' || setup === 'gtm' || setup === 'ahrefs' || setup === 'gbp' || setup === 'basecamp') setSelectedService(setup);
    }, [searchParams]);

    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(''), 4000);
        return () => clearTimeout(t);
    }, [toast]);

    function getIntegration(service: IntegrationService) {
        return integrations.find((i) => i.service === service);
    }

    function isConnected(service: IntegrationService) {
        const i = getIntegration(service);
        return i?.syncStatus === 'active';
    }

    function isPendingSetup(service: IntegrationService) {
        const i = getIntegration(service);
        return (i?.syncStatus as string) === 'pending_setup';
    }

    function connectGoogle(group: 'ga4-gsc' | 'gsc' | 'gbp' | 'gtm') {
        if (!orgId) return;
        window.location.href = googleConnectPath(clientId, orgId, group);
    }

    async function saveAhrefsKey() {
        if (!orgId || !ahrefsKey.trim()) return;
        setAhrefsSaving(true);
        setAhrefsError('');
        try {
            const res = await fetch('/api/integrations/ahrefs', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clientId, orgId, apiKey: ahrefsKey.trim() }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Unknown error');
            setAhrefsKey('');
            setToast('Ahrefs connected successfully');
            const updated = await getClientIntegrations(clientId, orgId);
            setIntegrations(updated);
        } catch (err: any) {
            setAhrefsError(err.message);
        } finally {
            setAhrefsSaving(false);
        }
    }

    async function saveRankTrackerProjectId() {
        if (!orgId || !rankTrackerProjectId.trim()) return;
        setRankTrackerSaving(true);
        setRankTrackerError('');
        try {
            const res = await fetch('/api/integrations/ahrefs', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clientId, orgId, rankTrackerProjectId: rankTrackerProjectId.trim() }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Unknown error');
            setRankTrackerProjectId('');
            setToast('Rank Tracker project connected');
            const updated = await getClientIntegrations(clientId, orgId);
            setIntegrations(updated);
        } catch (err: any) {
            setRankTrackerError(err.message);
        } finally {
            setRankTrackerSaving(false);
        }
    }

    async function disconnect(service: IntegrationService) {
        setDisconnecting(service);
        try {
            const path = service === 'ahrefs'
                ? `/api/integrations/ahrefs?clientId=${clientId}`
                : `/api/integrations/google/disconnect?clientId=${clientId}&service=${service}`;
            const res = await fetch(path, { method: 'DELETE' });
            if (res.ok) {
                setIntegrations((prev) =>
                    prev.map((i) => i.service === service ? { ...i, syncStatus: 'disconnected' } : i),
                );
                setToast(`${service.toUpperCase()} disconnected`);
            }
        } finally {
            setDisconnecting(null);
        }
    }

    // Load the authorized catalog and client config as one scope-bound unit.
    // Config IDs never become actionable until the new organization's catalog
    // proves that project is allowed.
    useEffect(() => {
        let cancelled = false;
        const emptyScope = emptyBasecampIntegrationScope();
        setBcConfigured(null);
        setBcProjects([]);
        setBcProjectId(emptyScope.projectId);
        setBcTodolists([]);
        setBcTodolistId(emptyScope.todolistId);
        setBcOnboardingTodolistId(emptyScope.onboardingTodolistId);
        setBcSyncEnabled(emptyScope.syncEnabled);
        setBcTimesheetEnabled(emptyScope.timesheetEnabled);
        setBcTimesheetCheck(null);
        setBcImportOpen(emptyScope.importOpen);

        if (!clientId || !orgId) {
            setBcConfigured(false);
            return;
        }

        Promise.all([
            fetch(`/api/integrations/basecamp/projects?organizationId=${encodeURIComponent(orgId)}`)
                .then(async response => {
                    if (!response.ok) throw new Error('Unable to load Basecamp projects');
                    return response.json() as Promise<{
                        configured: boolean;
                        projects: { id: number; name: string }[];
                    }>;
                }),
            fetch(`/api/clients/${clientId}/basecamp-config`)
                .then(async response => {
                    if (!response.ok) throw new Error('Unable to load Basecamp config');
                    return response.json() as Promise<{
                        basecamp_project_id?: string | number;
                        basecamp_todolist_id?: string | number;
                        basecamp_onboarding_todolist_id?: string | number;
                        basecamp_sync_enabled?: boolean;
                        basecamp_timesheet_enabled?: boolean;
                    }>;
                }),
        ])
            .then(([catalog, config]) => {
                if (cancelled) return;
                const projects = catalog.projects ?? [];
                setBcConfigured(catalog.configured ?? false);
                setBcProjects(projects);
                const nextScope = integrationScopeFromCatalog(projects, config);
                setBcProjectId(nextScope.projectId);
                setBcTodolistId(nextScope.todolistId);
                setBcOnboardingTodolistId(nextScope.onboardingTodolistId);
                setBcSyncEnabled(nextScope.syncEnabled);
                setBcTimesheetEnabled(nextScope.timesheetEnabled);
                setBcImportOpen(nextScope.importOpen);
            })
            .catch(() => {
                if (cancelled) return;
                const failedScope = emptyBasecampIntegrationScope();
                setBcConfigured(false);
                setBcProjects([]);
                setBcProjectId(failedScope.projectId);
                setBcTodolists([]);
                setBcTodolistId(failedScope.todolistId);
                setBcOnboardingTodolistId(failedScope.onboardingTodolistId);
                setBcSyncEnabled(failedScope.syncEnabled);
                setBcTimesheetEnabled(failedScope.timesheetEnabled);
                setBcTimesheetCheck(null);
                setBcImportOpen(failedScope.importOpen);
            });
        return () => { cancelled = true; };
    }, [clientId, orgId]);

    // When project is selected, fetch its todolists
    useEffect(() => {
        const projectId = authorizedProjectId(bcProjects, bcProjectId);
        if (!projectId || !orgId) {
            setBcProjectId('');
            setBcTodolists([]);
            setBcTodolistId('');
            setBcOnboardingTodolistId('');
            return;
        }
        let cancelled = false;
        setBcTodolists([]);
        fetch(`/api/integrations/basecamp/todolists?organizationId=${encodeURIComponent(orgId)}&projectId=${projectId}`)
            .then(r => r.json())
            .then(d => { if (!cancelled && d.todolists) setBcTodolists(d.todolists); })
            .catch(() => { if (!cancelled) { setBcTodolistId(''); setBcOnboardingTodolistId(''); } });
        return () => { cancelled = true; };
    }, [bcProjectId, bcProjects, orgId]);

    // When time sync is on, check the Basecamp project can actually receive entries
    useEffect(() => {
        const projectId = authorizedProjectId(bcProjects, bcProjectId);
        if (!projectId || !bcTimesheetEnabled || !orgId) { setBcTimesheetCheck(null); return; }
        let cancelled = false;
        fetch(`/api/integrations/basecamp/timesheet?organizationId=${encodeURIComponent(orgId)}&projectId=${projectId}`)
            .then(r => r.ok ? r.json() : null)
            .then(d => { if (!cancelled && d) setBcTimesheetCheck(d); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, [bcProjectId, bcProjects, bcTimesheetEnabled, orgId]);

    async function saveBasecampConfig() {
        const projectId = bcProjectId ? authorizedProjectId(bcProjects, bcProjectId) : '';
        if (!orgId || !clientId || (bcProjectId && !projectId)) return;
        setBcSaving(true);
        try {
            await fetch(`/api/clients/${clientId}/basecamp-config`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    basecamp_project_id: projectId,
                    basecamp_todolist_id: bcTodolistId,
                    basecamp_onboarding_todolist_id: bcOnboardingTodolistId,
                    basecamp_sync_enabled: bcSyncEnabled,
                    basecamp_timesheet_enabled: bcTimesheetEnabled,
                }),
            });
            setToast('Basecamp settings saved');
        } catch {
            setToast('Error saving Basecamp settings');
        } finally {
            setBcSaving(false);
        }
    }

    const cards: IntegrationCardItem[] = ['gsc', 'ga4', 'gtm', 'gbp', 'ahrefs'].map(service => {
        const cfg = SERVICES.find(item => item.service === service)!;
        const integration = getIntegration(cfg.service);
        const needsAnalytics = service === 'ga4' && integration?.connectionHealth === 'reconnect_analytics';
        const attention = needsAnalytics || integration?.syncStatus === 'error' || isPendingSetup(cfg.service) || integration?.needsPropertySetup || (service === 'gsc' && integration?.syncStatus === 'active' && !integration.selectedProperty);
        const connected = isConnected(cfg.service) && !attention;
        const accountLabel = service === 'ga4' || service === 'gsc' || service === 'gtm' ? connectedAccountLabel(integration?.googleEmail) : undefined;
        return { id: service as IntegrationCardId, name: cfg.label, description: cfg.description,
            tone: attention ? 'attention' : connected ? 'connected' : 'neutral',
            accountLabel,
            status: needsAnalytics ? GA4_RECONNECT_ANALYTICS_LABEL : integration?.syncStatus === 'error' ? 'Needs attention' : attention ? 'Complete setup' : connected ? 'Connected' : 'Click to set up' };
    });
    cards.push({ id: 'basecamp', name: 'Basecamp', description: 'Sync client tasks and time entries', tone: bcSyncEnabled && bcProjectId ? 'connected' : 'neutral', status: bcSyncEnabled && bcProjectId ? 'Sync enabled' : 'Click to set up' });

    cards.push({
        id: 'google-sheets',
        name: 'Google Sheets',
        description: 'Client SEO roadmap sheet',
        tone: sheetConfig?.roadmap_sheet_id ? 'connected' : 'neutral',
        status: sheetConfig?.roadmap_sheet_id ? 'Linked' : 'Click to set up',
    });

    function closePanel() {
        const current = selectedService;
        setSelectedService(null);
        if (current) document.getElementById(`integration-card-${current}`)?.focus();
    }

    if (loading) {
        return <div className="text-sm text-muted-foreground p-4">Loading integrations...</div>;
    }

    return (
        <div className="space-y-6">
            {showKeyEvents && orgId && (
                <Ga4KeyEventPicker
                    clientId={clientId}
                    orgId={orgId}
                    onClose={() => setShowKeyEvents(false)}
                    onSaved={() => { setShowKeyEvents(false); setToast('Key events saved'); }}
                />
            )}
            {showPropertyPicker && orgId && (
                <GooglePropertyPicker
                    clientId={clientId}
                    orgId={orgId}
                    group={showPropertyPicker}
                    googleEmail={showPropertyPicker === 'ga4-gsc' ? getIntegration('ga4')?.googleEmail : showPropertyPicker === 'gtm' ? getIntegration('gtm')?.googleEmail : undefined}
                    onReconnect={showPropertyPicker === 'ga4-gsc' ? () => connectGoogle('ga4-gsc') : showPropertyPicker === 'gtm' ? () => connectGoogle('gtm') : undefined}
                    onComplete={async () => {
                        const label = showPropertyPicker === 'ga4-gsc' ? 'Google Analytics' : showPropertyPicker === 'gtm' ? 'Tag Manager' : 'Google Business Profile';
                        setShowPropertyPicker(null);
                        setToast(`${label} connected successfully`);
                        const updated = await getClientIntegrations(clientId, orgId);
                        setIntegrations(updated);
                    }}
                    onCancel={() => setShowPropertyPicker(null)}
                />
            )}
            {showGscPicker && <GscPropertySelector key={clientId} clientId={clientId} clientName={clientName} website={website} googleEmail={getIntegration('gsc')?.googleEmail}
                onClose={() => setShowGscPicker(false)} onReconnect={() => connectGoogle('gsc')}
                onSaved={() => { setShowGscPicker(false); setToast('Search Console property saved'); getClientIntegrations(clientId, orgId).then(setIntegrations).catch(() => setToast('Property saved. Reload to refresh connection status.')); }} />}
            {/* Toast */}
            {toast && (
                <div role="status" className="fixed bottom-6 right-6 z-50 bg-card border border-border rounded-lg px-4 py-3 text-sm shadow-lg flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />
                    {toast}
                </div>
            )}

            <div><h2 className="text-xl font-semibold tracking-tight">Integrations</h2><p className="mt-1 text-sm text-muted-foreground">Connect your tools for {clientName || 'this client'}. Select a service to manage its settings.</p></div>
            <div className="rounded-3xl border border-border/70 bg-muted/10 p-4 sm:p-6 space-y-6">
            <IntegrationGrid items={cards} selected={selectedService} onSelect={id => setSelectedService(current => current === id ? null : id)} />
            {selectedService && <div className="flex items-center justify-between gap-4"><h3 className="font-semibold">{cards.find(card => card.id === selectedService)?.name} settings</h3><button type="button" onClick={closePanel} aria-label="Close integration settings" className="rounded-lg p-2 text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary"><X className="h-5 w-5" /></button></div>}
            <div className="space-y-3">
                <div hidden={selectedService !== 'gsc'} id="integration-panel-gsc" role="region" aria-labelledby="integration-card-gsc"><GscConnectionCard integration={getIntegration('gsc')} onSelect={() => setShowGscPicker(true)} onConnect={() => connectGoogle('gsc')} /></div>
                {SERVICES.filter(cfg => cfg.service !== 'gsc').map((cfg) => {
                    const integration = getIntegration(cfg.service);
                    const connected = isConnected(cfg.service);
                    const pendingSetup = isPendingSetup(cfg.service);
                    const needsPropertySetup = integration?.needsPropertySetup ?? false;
                    const hasError = integration?.syncStatus === 'error';
                    // API key/credentials exist even mid-error (sync only flips
                    // back to 'active' after a successful run) — an error status
                    // doesn't mean the key needs re-entering.
                    const hasCredentials = !!integration && integration.syncStatus !== 'disconnected';
                    const accountLabel = cfg.service === 'ga4' || cfg.service === 'gtm' ? connectedAccountLabel(integration?.googleEmail) : undefined;

                    return (
                        <div
                            key={cfg.service}
                            hidden={selectedService !== cfg.service}
                            id={`integration-panel-${cfg.service}`}
                            role="region" aria-labelledby={`integration-card-${cfg.service}`}
                            className={cn(
                                'flex flex-wrap items-start justify-between rounded-2xl border p-5 gap-5 sm:p-6',
                                selectedService !== cfg.service && 'hidden',
                                (pendingSetup || needsPropertySetup) ? 'border-yellow-500/20 bg-yellow-500/5' :
                                connected ? 'border-green-500/20 bg-green-500/5' :
                                hasError ? 'border-red-500/20 bg-red-500/5' :
                                'border-border/50 bg-card',
                            )}
                        >
                            <div className="flex items-start gap-3 min-w-0">
                                <IntegrationIcon service={cfg.service as IntegrationCardId} />
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-medium text-sm">{cfg.label}</span>
                                        {connected && !needsPropertySetup && (
                                            <span className="flex items-center gap-1 text-xs text-green-500">
                                                <CheckCircle2 className="h-3 w-3" />
                                                Connected
                                            </span>
                                        )}
                                        {connected && needsPropertySetup && (
                                            <span className="flex items-center gap-1 text-xs text-yellow-500">
                                                <Settings2 className="h-3 w-3" />
                                                Property not selected
                                            </span>
                                        )}
                                        {pendingSetup && (
                                            <span className="flex items-center gap-1 text-xs text-yellow-500">
                                                <Settings2 className="h-3 w-3" />
                                                {cfg.service === 'gtm' ? 'Select container' : 'Select property'}
                                            </span>
                                        )}
                                        {hasError && (
                                            <span className="flex items-center gap-1 text-xs text-red-500">
                                                <AlertCircle className="h-3 w-3" />
                                                {cfg.service === 'ga4' && integration?.connectionHealth === 'reauth_required' ? 'Reconnect' : 'Error — reconnect required'}
                                            </span>
                                        )}
                                        {cfg.service === 'ga4' && integration?.connectionHealth === 'reconnect_analytics' && (
                                            <span className="flex items-center gap-1 text-xs text-amber-600">
                                                <AlertCircle className="h-3 w-3" />
                                                {GA4_RECONNECT_ANALYTICS_LABEL}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-muted-foreground mt-0.5">{cfg.description}</p>
                                    {accountLabel && <p className="text-xs text-muted-foreground mt-1">{accountLabel}</p>}
                                    {cfg.service === 'gtm' && integration?.selectedProperty && (
                                        <p className="text-xs text-muted-foreground mt-1">Container {integration.selectedProperty}</p>
                                    )}
                                    {integration?.lastSyncedAt && (
                                        <p className="text-xs text-muted-foreground mt-1">
                                            Last synced: {new Date(integration.lastSyncedAt).toLocaleDateString()}
                                        </p>
                                    )}
                                    {hasError && integration?.errorMessage && (
                                        <p className="text-xs text-red-500 mt-1">{integration.errorMessage}</p>
                                    )}
                                </div>
                            </div>

                            {/* Action column */}
                            <div className="flex flex-col items-start gap-2 max-w-full">
                                {cfg.service === 'ahrefs' ? (
                                    connected ? (
                                        <button
                                            onClick={() => disconnect('ahrefs')}
                                            disabled={disconnecting === 'ahrefs'}
                                            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-destructive border border-border hover:border-destructive/30 rounded-md px-2.5 py-1.5 transition-all"
                                        >
                                            <Unlink className="h-3.5 w-3.5" />
                                            Disconnect
                                        </button>
                                    ) : (
                                        <div className="flex items-end gap-2">
                                            <div className="flex flex-col gap-1">
                                                <input
                                                    type="password"
                                                    value={ahrefsKey}
                                                    onChange={(e) => setAhrefsKey(e.target.value)}
                                                    placeholder="Ahrefs API key"
                                                    className="text-xs bg-background border border-border rounded-md px-2 py-1.5 w-48 focus:outline-none focus:ring-1 focus:ring-primary/50"
                                                />
                                                {ahrefsError && (
                                                    <p className="text-xs text-red-500">{ahrefsError}</p>
                                                )}
                                            </div>
                                            <button
                                                onClick={saveAhrefsKey}
                                                disabled={ahrefsSaving || !ahrefsKey.trim()}
                                                className="flex items-center gap-1.5 text-xs bg-primary text-primary-foreground rounded-md px-2.5 py-1.5 hover:bg-primary/90 transition-colors disabled:opacity-50"
                                            >
                                                <Key className="h-3.5 w-3.5" />
                                                {ahrefsSaving ? 'Saving...' : 'Save Key'}
                                            </button>
                                        </div>
                                    )
                                ) : (
                                    <div className="flex flex-wrap items-center gap-2">
                                        {(connected || hasError || pendingSetup || needsPropertySetup) && (
                                            <button
                                                onClick={() => disconnect(cfg.service)}
                                                disabled={disconnecting === cfg.service}
                                                className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-destructive border border-border hover:border-destructive/30 rounded-md px-2.5 py-1.5 transition-all"
                                            >
                                                <Unlink className="h-3.5 w-3.5" />
                                                Disconnect
                                            </button>
                                        )}
                                        {(pendingSetup || needsPropertySetup) && cfg.service === 'ga4' && (
                                            <button
                                                onClick={() => setShowPropertyPicker('ga4-gsc')}
                                                className="flex items-center gap-1.5 text-xs bg-yellow-500 text-white rounded-md px-2.5 py-1.5 hover:bg-yellow-500/90 transition-colors"
                                            >
                                                <Settings2 className="h-3.5 w-3.5" />
                                                Select Property
                                            </button>
                                        )}
                                        {(pendingSetup || needsPropertySetup) && cfg.service === 'gtm' && (
                                            <button
                                                onClick={() => setShowPropertyPicker('gtm')}
                                                className="flex items-center gap-1.5 text-xs bg-yellow-500 text-white rounded-md px-2.5 py-1.5 hover:bg-yellow-500/90 transition-colors"
                                            >
                                                <Settings2 className="h-3.5 w-3.5" />
                                                Select container
                                            </button>
                                        )}
                                        {(pendingSetup || needsPropertySetup) && cfg.service === 'gbp' && (
                                            <button
                                                onClick={() => setShowPropertyPicker('gbp')}
                                                className="flex items-center gap-1.5 text-xs bg-yellow-500 text-white rounded-md px-2.5 py-1.5 hover:bg-yellow-500/90 transition-colors"
                                            >
                                                <Settings2 className="h-3.5 w-3.5" />
                                                Select Location
                                            </button>
                                        )}
                                        {/* Let connected+configured users re-pick without full disconnect */}
                                        {cfg.service === 'ga4' && integration?.connectionHealth === 'reconnect_analytics' && (
                                            <button
                                                onClick={() => connectGoogle('ga4-gsc')}
                                                className="flex items-center gap-1.5 text-xs bg-primary text-primary-foreground rounded-md px-2.5 py-1.5 hover:bg-primary/90 transition-colors"
                                            >
                                                <RefreshCw className="h-3.5 w-3.5" />
                                                {GA4_RECONNECT_ANALYTICS_LABEL}
                                            </button>
                                        )}
                                        {cfg.service === 'ga4' && connected && !needsPropertySetup && integration?.connectionHealth !== 'reconnect_analytics' && (
                                            <>
                                                <button
                                                    onClick={() => setShowKeyEvents(true)}
                                                    className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground border border-border hover:border-primary/40 rounded-md px-2.5 py-1.5 transition-all"
                                                >
                                                    <Settings2 className="h-3.5 w-3.5" />
                                                    Key events
                                                </button>
                                                <EcommerceBackfill key={clientId} clientId={clientId} />
                                            </>
                                        )}
                                        {connected && !needsPropertySetup && (cfg.service === 'ga4' || cfg.service === 'gbp' || cfg.service === 'gtm') && (
                                            <button
                                                onClick={() => setShowPropertyPicker(cfg.service === 'ga4' ? 'ga4-gsc' : cfg.service === 'gtm' ? 'gtm' : 'gbp')}
                                                className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground border border-border hover:border-primary/40 rounded-md px-2.5 py-1.5 transition-all"
                                            >
                                                <Settings2 className="h-3.5 w-3.5" />
                                                Change
                                            </button>
                                        )}
                                        {!pendingSetup && <button
                                            onClick={() => connectGoogle(cfg.group === 'gtm' ? 'gtm' : cfg.group === 'gbp' ? 'gbp' : 'ga4-gsc')}
                                            className={cn(
                                                'flex items-center gap-1.5 text-xs rounded-md px-2.5 py-1.5 transition-all border',
                                                connected
                                                    ? 'text-muted-foreground border-border hover:border-primary/40 hover:text-foreground'
                                                    : 'bg-primary text-primary-foreground border-primary hover:bg-primary/90',
                                            )}
                                        >
                                            {connected ? (
                                                <>
                                                    <RefreshCw className="h-3.5 w-3.5" />
                                                    Reconnect
                                                </>
                                            ) : (
                                                <>
                                                    <ExternalLink className="h-3.5 w-3.5" />
                                                    {cfg.group === 'ga4-gsc' ? 'Connect GA4' : cfg.group === 'gtm' ? 'Connect Tag Manager' : 'Connect GBP'}
                                                </>
                                            )}
                                        </button>}
                                    </div>
                                )}
                            </div>

                            {cfg.service === 'ahrefs' && hasCredentials && (
                                <div className="w-full pt-3 mt-1 border-t border-border/50 flex items-end gap-2">
                                    <div className="flex flex-col gap-1 flex-1 max-w-xs">
                                        <label className="text-xs text-muted-foreground">Rank Tracker project ID</label>
                                        <input
                                            type="text"
                                            value={rankTrackerProjectId}
                                            onChange={(e) => setRankTrackerProjectId(e.target.value)}
                                            placeholder={integration?.hasRankTrackerProjectId ? 'Project ID set — enter to change' : 'e.g. 8659380'}
                                            className="text-xs bg-background border border-border rounded-md px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary/50"
                                        />
                                        {rankTrackerError && <p className="text-xs text-red-500">{rankTrackerError}</p>}
                                    </div>
                                    <button
                                        onClick={saveRankTrackerProjectId}
                                        disabled={rankTrackerSaving || !rankTrackerProjectId.trim()}
                                        className="flex items-center gap-1.5 text-xs bg-primary text-primary-foreground rounded-md px-2.5 py-1.5 hover:bg-primary/90 transition-colors disabled:opacity-50"
                                    >
                                        <Key className="h-3.5 w-3.5" />
                                        {rankTrackerSaving ? 'Saving...' : 'Save'}
                                    </button>
                                    {integration?.hasRankTrackerProjectId && (
                                        <span className="flex items-center gap-1 text-xs text-green-500 mb-2">
                                            <CheckCircle2 className="h-3 w-3" /> Connected
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            <div hidden={selectedService !== 'google-sheets'} id="integration-panel-google-sheets" role="region" aria-labelledby="integration-card-google-sheets" className="rounded-2xl border border-border/50 bg-card p-5 sm:p-6 space-y-5">
                <div className="flex items-center gap-3">
                    <IntegrationIcon service="google-sheets" />
                    <div>
                        <span className="font-medium text-sm">Google Sheets</span>
                        <p className="text-xs text-muted-foreground">Client SEO roadmap sheet</p>
                    </div>
                </div>
                {sheetLoadError && <p role="alert" className="text-sm text-destructive">{sheetLoadError}</p>}
                {!sheetConfig && !sheetLoadError && <p role="status" className="text-sm text-muted-foreground">Loading sheet configuration…</p>}
                <div className="space-y-2">
                    <label htmlFor="roadmap-sheet-url" className="text-sm font-medium">Roadmap sheet URL</label>
                    <input
                        id="roadmap-sheet-url"
                        type="url"
                        value={sheetUrl}
                        onChange={event => setSheetUrl(event.target.value)}
                        placeholder="https://docs.google.com/spreadsheets/d/…/edit"
                        disabled={!sheetConfig || sheetSaving}
                        aria-invalid={Boolean(sheetError)}
                        aria-describedby={sheetError ? 'roadmap-sheet-error' : undefined}
                        className="w-full px-3 py-2 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-50"
                    />
                    {sheetError && <p id="roadmap-sheet-error" role="alert" className="text-xs text-destructive">{sheetError}</p>}
                    <p className="text-xs text-muted-foreground">Sheet ID <span className="break-all font-mono">{sheetDraft?.ok ? sheetDraft.sheetId : '—'}</span></p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <button type="button" onClick={() => void saveSheetConfig(sheetUrl)} disabled={!sheetConfig || sheetSaving || Boolean(sheetError)}
                        className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
                        {sheetSaving ? 'Saving…' : 'Save'}
                    </button>
                    {savedSheet?.ok && (
                        <a href={savedSheet.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm text-primary underline">
                            Open sheet <ExternalLink aria-hidden="true" className="h-4 w-4" />
                        </a>
                    )}
                    {sheetConfig?.roadmap_sheet_id && (
                        <button type="button" onClick={() => void saveSheetConfig(null)} disabled={sheetSaving}
                            className="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted/30 disabled:opacity-50">
                            Remove link
                        </button>
                    )}
                </div>
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <p id="sheet-mirror-label" className="text-sm font-medium">Mirror to sheet</p>
                        <p id="sheet-mirror-hint" className="text-xs text-muted-foreground">Nightly sync and Sync now only run when this is on.</p>
                    </div>
                    <button
                        type="button"
                        role="switch"
                        aria-labelledby="sheet-mirror-label"
                        aria-describedby="sheet-mirror-hint"
                        aria-checked={sheetConfig?.sheet_mirror_enabled ?? false}
                        disabled={!sheetConfig?.roadmap_sheet_id || sheetSaving}
                        onClick={() => void saveSheetMirror(!sheetConfig?.sheet_mirror_enabled)}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                    >
                        {sheetConfig?.sheet_mirror_enabled
                            ? <ToggleRight aria-hidden="true" className="h-6 w-6 text-green-500" />
                            : <ToggleLeft aria-hidden="true" className="h-6 w-6" />}
                    </button>
                </div>
                {sheetConfig?.roadmap_sheet_id && (
                    <ClientSheetSync
                        key={`${clientId}:${sheetConfig.roadmap_sheet_id}:${sheetConfig.sheet_mirror_enabled}`}
                        clientId={clientId}
                        configurationSaving={sheetSaving}
                    />
                )}
            </div>

            <div hidden={selectedService !== 'basecamp'} id="integration-panel-basecamp" role="region" aria-labelledby="integration-card-basecamp" className="rounded-2xl border border-border/50 bg-card p-5 sm:p-6 space-y-5">
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <IntegrationIcon service="basecamp" />
                        <div>
                            <div className="flex items-center gap-2">
                                <span className="font-medium text-sm">Basecamp</span>
                                {bcSyncEnabled && bcProjectId && (
                                    <span className="flex items-center gap-1 text-xs text-green-500">
                                        <CheckCircle2 className="h-3 w-3" />
                                        Sync enabled
                                    </span>
                                )}
                            </div>
                            <p className="text-xs text-muted-foreground">Push tasks and time entries to Basecamp</p>
                        </div>
                    </div>
                    {/* Sync toggle */}
                    <button
                        type="button"
                        onClick={() => setBcSyncEnabled(p => !p)}
                        className="text-muted-foreground hover:text-foreground transition-colors"
                        title={bcSyncEnabled ? 'Disable sync' : 'Enable sync'}
                    >
                        {bcSyncEnabled
                            ? <ToggleRight className="h-6 w-6 text-green-500" />
                            : <ToggleLeft className="h-6 w-6" />
                        }
                    </button>
                </div>

                {bcConfigured === false && (
                    <div className="rounded-lg bg-yellow-500/10 border border-yellow-500/20 p-3 text-xs text-yellow-600">
                        Basecamp not configured. Add <code className="font-mono">BASECAMP_ACCESS_TOKEN</code> and{' '}
                        <code className="font-mono">BASECAMP_ACCOUNT_ID</code> to your Vercel environment variables to enable.
                    </div>
                )}

                {bcConfigured === true && (
                    <div className="space-y-3">
                        {/* Project selector */}
                        <div>
                            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Basecamp Project</label>
                            <select
                                value={bcProjectId}
                                onChange={e => { setBcProjectId(e.target.value); setBcTodolistId(''); setBcOnboardingTodolistId(''); }}
                                className="w-full mt-1 p-2 rounded-lg border border-border bg-muted/30 text-sm focus:outline-none focus:ring-1 focus:ring-primary"
                            >
                                <option value="">Select a project…</option>
                                {bcProjects.map(p => (
                                    <option key={p.id} value={String(p.id)}>{p.name}</option>
                                ))}
                            </select>
                        </div>

                        {bcProjectId && (
                            <BasecampPlanListFields
                                lists={bcTodolists}
                                seoPlanTodolistId={bcTodolistId}
                                onboardingTodolistId={bcOnboardingTodolistId}
                                onSeoPlanChange={setBcTodolistId}
                                onOnboardingChange={setBcOnboardingTodolistId}
                            />
                        )}

                        {/* Time tracking → Basecamp timesheet */}
                        {bcProjectId && (
                            <div className="rounded-lg border border-border/50 p-3 space-y-2">
                                <div className="flex items-center justify-between gap-3">
                                    <div>
                                        <p className="text-sm font-medium">Time tracking</p>
                                        <p className="text-xs text-muted-foreground">Send time entries to this project's Basecamp timesheet</p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setBcTimesheetEnabled(p => !p)}
                                        className="text-muted-foreground hover:text-foreground transition-colors shrink-0"
                                        title={bcTimesheetEnabled ? 'Disable time sync' : 'Enable time sync'}
                                    >
                                        {bcTimesheetEnabled
                                            ? <ToggleRight className="h-6 w-6 text-green-500" />
                                            : <ToggleLeft className="h-6 w-6" />
                                        }
                                    </button>
                                </div>
                                {bcTimesheetEnabled && bcTimesheetCheck && !bcTimesheetCheck.timesheetEnabled && (
                                    <div className="rounded-lg bg-yellow-500/10 border border-yellow-500/20 p-2.5 text-xs text-yellow-600">
                                        The Timesheet tool is turned off on this Basecamp project. Turn it on in
                                        Basecamp under the project's "Set up tools" before entries can sync.
                                    </div>
                                )}
                                {bcTimesheetEnabled && bcTimesheetCheck?.timesheetEnabled && !bcTimesheetCheck.recordingFound && (
                                    <p className="text-xs text-muted-foreground">
                                        Entries linked to a Basecamp-synced task attach to that to-do automatically.
                                        For general time, log one entry directly in this project's Basecamp timesheet
                                        once so the app can find it.
                                    </p>
                                )}
                            </div>
                        )}

                        <div className="flex items-center gap-3 flex-wrap">
                            <button
                                type="button"
                                onClick={saveBasecampConfig}
                                disabled={bcSaving}
                                className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 disabled:opacity-50 transition-colors"
                            >
                                {bcSaving ? 'Saving…' : 'Save Basecamp Settings'}
                            </button>
                            {bcProjectId && (
                                <button
                                    type="button"
                                    onClick={() => setBcImportOpen(true)}
                                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg border border-border text-sm font-medium hover:bg-muted/30 transition-colors"
                                >
                                    <Download className="h-4 w-4" />
                                    Import Tasks from Basecamp
                                </button>
                            )}
                        </div>
                    </div>
                )}
            </div>

            </div>

            <WhatConvertsSettings key={clientId} clientId={clientId} />

            {orgId && <div id="semrush-settings" className="scroll-mt-20"><SemrushProjectSettings key={orgId + ":" + clientId} organizationId={orgId} clientId={clientId} /></div>}

            <div className="rounded-xl border border-border/30 bg-muted/20 p-4 text-xs text-muted-foreground space-y-1">
                <p className="font-medium text-foreground/60">How it works</p>
                <p>Connect GA4, Search Console, and Google Business Profile separately. Choose one primary Search Console property per client; reconnecting one service preserves the others. Ahrefs uses a single API key across all clients — enter it once per client or set a global key in org settings (coming soon).</p>
                <p>Basecamp uses two lists. Import the onboarding list into All client tasks, then add it to the SEO Plan. New tasks push only to the SEO Plan list.</p>
                <p>Data syncs nightly. You can trigger a manual sync from the Analytics page once connected.</p>
            </div>

            {bcImportOpen && orgId && (
                <BasecampImportModal
                    key={`${orgId}:${clientId}`}
                    isOpen={true}
                    onClose={() => setBcImportOpen(false)}
                    onSuccess={() => { /* Stay on the done step so onboarding can be added to the plan. */ }}
                    clientId={clientId}
                    organizationId={orgId}
                    preselectedProjectId={bcProjectId || undefined}
                />
            )}
        </div>
    );
}
