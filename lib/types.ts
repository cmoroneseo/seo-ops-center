export type PlanType = 'starter' | 'pro' | 'agency' | 'enterprise';

import type { OrganizationTheme } from './theme/palette';
export type { OrganizationTheme };

export interface Organization {
    id: string;
    name: string;
    slug: string;
    stripeCustomerId?: string;
    subscriptionStatus: 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';
    planType: PlanType;
    isInternal?: boolean; // internal/comp org — bypasses plan limits & billing
    theme?: OrganizationTheme; // brand colour selection; undefined = shipped default
    createdAt: string;
}

export interface OrganizationMember {
    id: string;
    organizationId: string;
    userId: string;
    role: 'owner' | 'admin' | 'member' | 'viewer';
    createdAt: string;
    basecampPersonId?: string;
    organization?: Organization;
}

export interface User {
    id: string;
    email: string;
    fullName?: string;
    avatarUrl?: string;
    systemRole: 'admin' | 'user';
}

export interface SEODataPoint {
    date: string;
    impressions: number;
    clicks: number;
    position: number;
}

export interface KeywordRanking {
    keyword: string;
    position: number;
    previousPosition: number;
    volume: number;
    difficulty: number;
}

export interface KPIMetrics {
    totalImpressions: number;
    totalClicks: number;
    avgPosition: number;
    activeKeywords: number;
    impressionsChange: number;
    clicksChange: number;
    positionChange: number;
    keywordsChange: number;
}

export interface DashboardData {
    kpi: KPIMetrics;
    trafficHistory: SEODataPoint[];
    topKeywords: KeywordRanking[];
}

export type ProjectStatus = 'Active' | 'Paused' | 'Cancelled' | 'Onboarding';
export type EngagementModel = 'Campaign' | 'Retainer';
export type Tier = 1 | 2 | 3;

export type DeliverableType = 'Content' | 'Backlink' | 'GBP' | 'Other';
export type DeliverableStatus = 'Pending' | 'In Progress' | 'Review' | 'Approved' | 'Published';
export type DeliverableSubtype = 'blog' | 'service_page' | 'city_page' | 'landing_page' | 'link_building' | 'gbp_management' | 'technical_seo' | string;
export type CommitmentCadence = 'monthly' | 'quarterly' | 'one_time';

export interface DeliverableStatusHistoryEntry {
    status: DeliverableStatus;
    at: string;
    by?: string;
}

export interface Deliverable {
    id: string;
    organizationId?: string;
    clientId: string;
    title: string;
    type: DeliverableType;
    subtype?: DeliverableSubtype;
    status: DeliverableStatus;
    month?: string; // YYYY-MM
    dueDate?: string | null;
    completedDate?: string;
    deliveredOn?: string;
    countsTowardsHours: boolean;
    assignee?: string;    // legacy display name field
    assigneeId?: string;  // FK to users
    link?: string;
    publishedUrl?: string;
    docUrl?: string;
    wordCount?: number;
    commitmentId?: string;
    generatedBy?: 'manual' | 'cron' | 'import';
    sequenceInMonth?: number;
    notes?: string;
    statusHistory?: DeliverableStatusHistoryEntry[];
    createdAt?: string;
    updatedAt?: string;
}

export type CommitmentEngagementModel = 'Retainer' | 'Campaign';

export interface DeliverableCommitment {
    id: string;
    organizationId: string;
    clientId: string;
    type: DeliverableType;
    subtype?: DeliverableSubtype;
    title: string;
    quantityPerMonth: number;
    cadence: CommitmentCadence;
    engagementModel: CommitmentEngagementModel;
    totalQuantity?: number;
    startsOn: string;
    endsOn?: string;
    isActive: boolean;
    defaultAssigneeId?: string;
    dueDay?: number;
    countsTowardHours: boolean;
    taskTemplateId?: string;
    generateTasks: boolean;
    notes?: string;
    customFields?: Record<string, unknown>;
    createdAt: string;
    updatedAt: string;
}

export interface FulfillmentCell {
    clientId: string;
    type: DeliverableType;
    promised: number;
    /** False when no commitment defines this client and type. That is unknown, not a promise of zero. */
    promisedConfigured: boolean;
    generated: number;
    delivered: number;
    inProgress: number;
    overdue: number;
}

export interface CampaignConfig {
    startDate: string;
    endDate: string;
    totalHours: number;
    hoursUsed: number;
    monthlyBlogQuota: number;
    monthlyBacklinkQuota: number;
}

export interface RetainerConfig {
    monthlyHours: number;
    hoursUsed: number;
    categoryAllocation?: {
        technical: number;
        content: number;
        local: number;
        strategy: number;
    };
    recurringDeliverables: {
        type: DeliverableType;
        count: number;
    }[];
}

export interface ApprovalItem {
    id: string;
    title: string;
    sentDate: string;
    type: 'Blog' | 'Brief' | 'Audit' | 'Other';
}

export interface Subtask {
    id: string;
    title: string;
    completed: boolean;
}

export type TaskCategory = 'content' | 'technical' | 'local' | 'links' | 'strategy' | 'admin' | string;
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskStatus = 'todo' | 'in_progress' | 'done';


export interface TaskStatusHistoryEntry {
    status: TaskStatus;
    at: string;
    by?: string;
}

export interface TaskComment {
    id: string;
    organizationId: string;
    taskId: string;
    authorId?: string;
    authorName?: string;
    body: string;
    mentions: string[];
    basecampCommentId?: number;
    createdAt: string;
    updatedAt: string;
}

export interface TaskTemplate {
    id: string;
    organizationId: string;
    name: string;
    title?: string;
    description?: string;
    category?: TaskCategory;
    priority?: TaskPriority;
    estimatedHours?: number;
    tags: string[];
    defaultAssigneeIds?: string[];
    checklist: { title: string; required: boolean }[];
    recurrence?: Task['recurrence'];
    createdBy?: string;
    createdAt: string;
    updatedAt?: string;
}

export interface Task {
    id: string;
    /** Roadmap column from migration 103. Absent until that column exists. */
    organizationId: string;
    projectId?: string;
    clientId?: string;
    clientName?: string;
    title: string;
    description?: string;
    assignees: string[];    // legacy display array
    assigneeIds?: string[]; // FK array to users
    dueDate?: string | null;
    startDate?: string;
    completedAt?: string;
    /**
     * Removable blocked label. Null when the task is not blocked.
     * Marking the task done clears it. Column from migration 110.
     */
    blockedReason?: string | null;
    /** Live page this task shipped. Column from migration 105. */
    publishedUrl?: string;
    priority: TaskPriority;
    status: TaskStatus;
    category?: TaskCategory;
    tags: string[];
    subtasks: Subtask[];
    /**
     * Whether `subtasks` is the live pillar set.
     * Loading and unavailable must not render as 0/N. Absent means the list was not requested.
     */
    subtasksState?: 'loading' | 'ready' | 'unavailable';
    deliverableId?: string;
    parentTaskId?: string;
    /**
     * Roadmap row this task belongs to. Null when it is not linked.
     * Column from migration 126. Absent when that column was not selected.
     */
    initiativeId?: string | null;
    /** How long the work takes. Never written by the planner. */
    estimatedHours?: number;
    /** How much of a day the planner has blocked for it (migration 028). */
    scheduledMinutes?: number;
    sortOrder?: number;
    /** Order within a project and parent. Absent until migration 103. */
    position?: number;
    statusHistory?: TaskStatusHistoryEntry[];
    customFields?: Record<string, unknown>;
    watcherIds?: string[];
    templateId?: string;
    recurrence?: {
        freq: 'daily' | 'weekly' | 'monthly';
        interval?: number;
        dayOfWeek?: number;
        dayOfMonth?: number;
        endDate?: string;
    };
    basecampTodoId?: number;
    basecampProjectId?: number;
    basecampTodolistId?: number;
    lastSyncedAt?: string;
    isTimerRunning?: boolean;
    startTime?: string;
    elapsedTime?: number;
    createdAt?: string;
    updatedAt?: string;
    createdBy?: string;
}

export type SearchInvestigationKind = 'query_page' | 'page' | 'overlap';
export type SearchEvidenceCategory =
    | 'near_page_one'
    | 'deeper_visibility'
    | 'page_visibility'
    | 'overlapping_urls';
export type SearchInvestigationStatus = 'open' | 'dismissed' | 'task_created';
export type SearchDismissalReason =
    | 'not_relevant'
    | 'branded_or_navigational'
    | 'wrong_or_unsafe_url'
    | 'already_addressed'
    | 'insufficient_evidence'
    | 'no_action_warranted'
    | 'duplicate_investigation';

export interface SearchInvestigationEvidenceSnapshot {
    version: 1;
    category: SearchEvidenceCategory;
    property: string;
    start: string;
    end: string;
    query?: string;
    page?: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
    observedDays: number;
    pages?: Array<{
        page: string;
        clicks: number;
        impressions: number;
        ctr: number;
        position: number;
        observedDays: number;
    }>;
    limitations: string[];
}

export interface SearchInvestigationStatusHistoryEntry {
    version: 1;
    status: SearchInvestigationStatus;
    reason?: SearchDismissalReason;
    note?: string;
    event?: 'decision' | 'linked_task_deleted';
    actorId?: string;
    at: string;
}

export interface SearchInvestigation {
    id: string;
    organizationId: string;
    clientId: string;
    property: string;
    kind: SearchInvestigationKind;
    identityKey: string;
    query?: string;
    page?: string;
    status: SearchInvestigationStatus;
    taskId?: string;
    linkedTask?: { id: string; title: string; status: TaskStatus };
    dismissalReason?: SearchDismissalReason;
    dismissalNote?: string;
    evidenceSnapshot: SearchInvestigationEvidenceSnapshot;
    statusHistory: SearchInvestigationStatusHistoryEntry[];
    createdAt: string;
    updatedAt: string;
}

export type SiteCrawlRunStatus = 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
export type SiteCrawlFetchStatus = 'success' | 'failed' | 'blocked' | 'unsupported' | 'oversized' | 'js_unresolved';
export type SiteDiscoverySource = 'seed' | 'sitemap' | 'gsc' | 'internal' | 'redirect';

export interface SiteCrawlRun {
    id: string;
    organizationId: string;
    clientId: string;
    seedUrl: string;
    configuredHost: string;
    urlLimit: number;
    status: SiteCrawlRunStatus;
    discoveredCount: number;
    processedCount: number;
    failedCount: number;
    blockedCount: number;
    excludedAssetCount: number;
    capReached: boolean;
    assetExclusionCapReached: boolean;
    stopReason?: string;
    errorSummary?: string;
    startedAt?: string;
    completedAt?: string;
    lastProgressAt?: string;
    createdAt: string;
    updatedAt: string;
}

export interface SitePageObservation {
    snapshotId: string;
    pageId: string;
    pageUrlId: string;
    requestedUrl: string;
    finalUrl?: string;
    normalizedUrl: string;
    isHomepage: boolean;
    discoverySources: SiteDiscoverySource[];
    observedAt: string;
    fetchStatus: SiteCrawlFetchStatus;
    statusCode?: number;
    contentType?: string;
    responseBytes?: number;
    redirectHops: string[];
    robotsAllowed?: boolean;
    robotsDirectives: string[];
    xRobotsDirectives?: string[];
    canonicalUrl?: string;
    canonicalIssue?: 'none' | 'missing' | 'malformed' | 'off_scope' | 'conflicting' | 'cycle' | 'target_failed' | 'target_redirect';
    title?: string;
    metaDescription?: string;
    metaDescriptionLength?: number;
    h1s: string[];
    h2s?: string[];
    h3s?: string[];
    imageCount?: number;
    imagesMissingAlt?: number;
    brokenInternalLinks?: Array<{ destinationUrl: string; statusCode?: number; anchorText: string }>;
    brokenInternalLinkCount?: number;
    internalLinkCheckComplete?: boolean;
    wordCount?: number;
    inboundInternalLinks: number;
    outboundInternalLinks: number;
    limitationFlags: string[];
    history?: Array<{
        snapshotId: string;
        observedAt: string;
        fetchStatus: SiteCrawlFetchStatus;
        statusCode?: number;
        title?: string;
    }>;
}

export type SiteIdentityDecisionKind = 'claim_into' | 'keep_separate' | 'needs_research' | 'reopen';
export type SiteIdentityReasonCode =
    | 'redirect_alias' | 'canonical_alias' | 'protocol_or_host_variant' | 'duplicate_page' | 'historical_url'
    | 'distinct_intent' | 'distinct_location' | 'distinct_language' | 'intentional_variant' | 'different_content'
    | 'content_purpose_unknown' | 'conflicting_signals' | 'target_unfetched' | 'ownership_unknown'
    | 'incorrect_decision' | 'new_evidence' | 'site_changed' | 'other';

export interface SitePageClaim {
    sourcePageId: string;
    targetPageId: string;
    decisionId?: string;
}

export interface SiteIdentitySignal {
    kind: 'redirect' | 'canonical';
    url: string;
    matchedPageId?: string;
}

export interface SiteIdentityPageEvidence {
    pageId: string;
    primaryUrl: string;
    snapshotId?: string;
    observedAt?: string;
    title?: string;
    fetchStatus?: SitePageObservation['fetchStatus'];
    statusCode?: number;
    canonicalUrl?: string;
    canonicalIssue?: SitePageObservation['canonicalIssue'];
    redirectHops: string[];
    discoverySources: SiteDiscoverySource[];
    limitationFlags: string[];
}

export interface SiteIdentityCandidate {
    page: SiteIdentityPageEvidence;
    signals: SiteIdentitySignal[];
}

export interface SiteIdentityClaimState {
    path: string[];
    decisionIds: string[];
}

export interface SiteIdentityResolvedEvidence {
    page: SiteIdentityPageEvidence;
    resolution: SiteIdentityResolution;
    resolvedPage?: SiteIdentityPageEvidence;
    claimState: SiteIdentityClaimState;
}

export interface SiteIdentityReviewCandidate extends SiteIdentityCandidate, SiteIdentityResolvedEvidence {}

export interface SiteIdentityResolution {
    requestedPageId: string;
    resolvedPageId: string;
    path: string[];
    claimed: boolean;
}

export interface SiteIdentityDecision {
    id: string;
    sourcePageId: string;
    targetPageId?: string;
    decisionKind: SiteIdentityDecisionKind;
    reasonCode: SiteIdentityReasonCode;
    note?: string;
    createdBy?: string;
    createdAt: string;
}

export interface SiteIdentityReviewPayload {
    source: SiteIdentityPageEvidence;
    candidates: SiteIdentityReviewCandidate[];
    unmatchedSignals: SiteIdentitySignal[];
    resolution: SiteIdentityResolution;
    activeClaim?: SitePageClaim;
    activeClaimTarget?: SiteIdentityResolvedEvidence;
    decisions: SiteIdentityDecision[];
}

export interface SiteIdentityActiveClaimsPayload {
    claims: Array<SitePageClaim & { sourcePrimaryUrl: string; targetPrimaryUrl: string }>;
    nextCursor?: string;
}

export interface SiteInventoryPayload {
    activeRun?: SiteCrawlRun;
    latestCompletedRun?: SiteCrawlRun;
    smallerCrawlKept?: { foundPages: number; keptPages: number };
    previousRuns: SiteCrawlRun[];
    pages: SitePageObservation[];
    health: import('./site-inventory/health').CrawlHealthResult;
}

export interface ClientProject {
    onboardingDate?: string;
    setupScope?: import('./client-setup').ClientSetupScope;
    id: string;
    organizationId: string;
    clientName: string;
    domain?: string;
    roadmapSheetUrl?: string | null;
    roadmapSheetId?: string | null;
    logoUrl?: string;
    launchDate?: string;
    /** Replaces `launchDate` as the engagement clock when the start was corrected. */
    launchDateOverride?: string;
    accountManager: string;
    accountManagerId?: string;
    status: ProjectStatus;
    tier: Tier;
    notes?: string;

    // Engagement Model
    engagementModel: EngagementModel;
    campaignConfig?: CampaignConfig;
    retainerConfig?: RetainerConfig;

    // Legacy/Derived fields (keeping some for compatibility or UI display)
    seoHours: number; // derived from config
    deliverables: string; // display string
    blogsDuePerMonth: number; // derived from config
    campaignTotalBlogs?: number;

    blogProgress: {
        target: number;
        dueToDate: number;
        delivered: number;
        pastDue: number;
        override?: number;
        isOnTrack: boolean;
    };
    approvals: {
        pendingCount: number;
        items: ApprovalItem[];
    };
    tasks: Task[];
    activeDeliverables: Deliverable[];
}

export interface WeeklyPlan {
    weekNumber: number; // 1-5
    label: string; // e.g., "Nov 3-Nov 7"
    planned: number;
    logged: number;
    variance: number;
}

export interface MonthlyPlan {
    id: string;
    clientId: string;
    month: string; // "YYYY-MM"
    totalPlanned: number;
    totalLogged: number;
    totalVariance: number;
    weeks: WeeklyPlan[];
    notes?: string;
}

export interface ClientNote {
    id: string;
    organizationId: string;
    clientId: string;
    content: string;
    authorName: string;
    createdAt: string;
    updatedAt: string;
}

export interface ClientAssignment {
    id: string;
    organizationId: string;
    clientId: string;
    assignedTo: string;       // display name
    assignedBy: string;       // display name
    assignedAt: string;       // ISO
    unassignedAt?: string;    // ISO — null means currently active
    notes?: string;           // optional reason for change
}

export type IntegrationService = 'ga4' | 'gsc' | 'gbp' | 'ahrefs' | 'gtm' | 'semrush';
export type IntegrationSyncStatus = 'active' | 'pending_setup' | 'error' | 'disconnected';

export interface ClientIntegration {
    id: string;
    organizationId: string;
    clientId: string;
    service: IntegrationService;
    // credentials are intentionally excluded from the client-side type —
    // the UI only needs status, not raw tokens
    connectedBy?: string;
    connectedAt: string;
    lastSyncedAt?: string;
    syncStatus: IntegrationSyncStatus;
    errorMessage?: string;
    // True when tokens exist but the property/location hasn't been selected yet
    needsPropertySetup?: boolean;
    /** Public resource identifier only; never an OAuth credential. */
    selectedProperty?: string;
    // Ahrefs only — true when a Rank Tracker project ID is saved
    hasRankTrackerProjectId?: boolean;
    /** Google account email for GA4/GSC. Never an OAuth token. */
    googleEmail?: string;
    /**
     * GA4 only. `reconnect_analytics` means the stored grant is missing
     * Analytics. `reauth_required` means the refresh token was rejected.
     */
    connectionHealth?: 'reconnect_analytics' | 'reauth_required';
}

/**
 * Canonical activity event types. Convention: `{domain}.{action}`.
 * Add new types here so the feed, filters, and API allowlist stay in sync.
 */
export type ActivityEventType =
    // Integrations
    | 'integration.connected'
    | 'integration.disconnected'
    | 'integration.reconfigured'
    | 'integration.tasks_imported'
    // Guided Setup
    | 'setup.plan_item_auto_ticked'
    | 'setup.plan_item_auto_tick_undone'
    // Contract / retainer
    | 'retainer.amended'
    | 'retainer.effective_date_corrected'
    | 'catchup.created'
    | 'catchup.adjusted'
    | 'catchup.plan_set'
    | 'catchup.plan_extended'
    | 'catchup.closed'
    | 'catchup.back_on_track'
    // Tasks
    | 'task.created'
    | 'task.completed'
    | 'task.assigned'
    | 'task.status_changed'
    | 'task.due_date_synced'
    | 'task.description_synced'
    | 'task.title_synced'
    // Deliverables
    | 'deliverable.created'
    | 'deliverable.status_changed'
    | 'deliverable.published'
    // Client lifecycle
    | 'client.created'
    | 'client.status_changed'
    | 'client.tier_changed'
    // Campaign plans
    | 'campaign.created'
    | 'campaign.submitted_for_review'
    | 'campaign.approved'
    | 'campaign.phase_status_changed'
    | 'campaign.expectation_flagged'
    | 'campaign.kpi_rebaselined'
    // Timesheet client-month approvals (migration 038)
    | 'timesheet.client_month_approved'
    | 'timesheet.client_month_reopened';

export interface ClientActivityEvent {
    id: string;
    organizationId: string;
    clientId: string;
    eventType: ActivityEventType;
    actorId?: string;
    actorName?: string;
    /**
     * Correlates effects created by one trusted server operation (a Stop
     * confirmation that logged time and completed a task). Presentation groups
     * on it; the underlying audit rows stay separate.
     */
    operationId?: string;
    metadata: Record<string, unknown>;
    occurredAt: string;
}

// =============================================================================
// Campaign Plans
// =============================================================================

export type CampaignPlanStatus = 'draft' | 'internal_review' | 'approved' | 'active' | 'archived';
export type CampaignStrategyModel = 'authority_relevance_trust' | 'custom' | 'local' | 'ecommerce' | 'saas' | 'other';
export type CampaignGoalCategory = 'leads' | 'sales' | 'local_visibility' | 'authority' | 'traffic' | 'content_moat' | 'launch_support' | 'reputation' | 'other';
export type CampaignGoalStatus = 'active' | 'achieved' | 'at_risk' | 'dropped';
export type KpiGroup = 'visibility' | 'traffic' | 'conversion' | 'authority' | 'content' | 'technical';
export type KpiSource = 'gsc' | 'ga4' | 'gbp' | 'ahrefs' | 'manual' | 'internal';
export type KpiConfidence = 'low' | 'medium' | 'high';
export type WorkstreamCategory = 'research_strategy' | 'technical_seo' | 'on_page' | 'content' | 'authority' | 'local_seo' | 'analytics' | 'cro';
export type WorkstreamStatus = 'planned' | 'active' | 'paused' | 'completed';
export type PhaseStatus = 'upcoming' | 'active' | 'completed' | 'skipped';
export type ExpectationType = 'ranking' | 'traffic' | 'conversion' | 'content' | 'technical' | 'authority' | 'local';

export interface CampaignPlan {
    id: string;
    organizationId: string;
    clientId: string;
    status: CampaignPlanStatus;
    title: string;
    summary?: string;
    strategyModel?: CampaignStrategyModel;
    startDate?: string;
    targetReviewDate?: string;
    createdById?: string;
    approvedById?: string;
    approvedAt?: string;
    customFields: Record<string, unknown>;
    createdAt: string;
    updatedAt: string;
    // Populated on fetch
    goals?: CampaignGoal[];
    kpis?: CampaignKpi[];
    workstreams?: CampaignWorkstream[];
    phases?: CampaignPhase[];
    expectations?: CampaignExpectation[];
}

export interface CampaignGoal {
    id: string;
    campaignPlanId: string;
    organizationId: string;
    clientId: string;
    title: string;
    category?: CampaignGoalCategory;
    description?: string;
    priority: number;
    ownerId?: string;
    status: CampaignGoalStatus;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
    kpis?: CampaignKpi[];
}

export interface CampaignKpi {
    id: string;
    campaignGoalId?: string;
    campaignPlanId: string;
    organizationId: string;
    clientId: string;
    metricName: string;
    kpiGroup?: KpiGroup;
    source?: KpiSource;
    baselineValue?: number;
    targetValue?: number;
    targetRangeMin?: number;
    targetRangeMax?: number;
    targetDate?: string;
    cadence?: string;
    confidence?: KpiConfidence;
    measurementNotes?: string;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
}

export interface CampaignWorkstream {
    id: string;
    campaignPlanId: string;
    organizationId: string;
    clientId: string;
    name: string;
    category?: WorkstreamCategory;
    status: WorkstreamStatus;
    priority: number;
    ownerId?: string;
    currentState?: string;
    targetState?: string;
    risks?: string;
    customFields: Record<string, unknown>;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
}

export interface CampaignPhase {
    id: string;
    campaignPlanId: string;
    organizationId: string;
    clientId: string;
    name: string;
    phaseOrder: number;
    startDate?: string;
    endDate?: string;
    objective?: string;
    exitCriteria?: string;
    status: PhaseStatus;
    notes?: string;
    createdAt: string;
    updatedAt: string;
    workstreamIds?: string[];
}

export interface CampaignExpectation {
    id: string;
    campaignPlanId: string;
    organizationId: string;
    clientId: string;
    type?: ExpectationType;
    statement: string;
    targetWindowDays?: number;
    measurementDefinition?: string;
    confidence?: KpiConfidence;
    preconditions?: string;
    exclusions?: string;
    reviewCheckpointDate?: string;
    escalationRule?: string;
    approvedById?: string;
    approvedAt?: string;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
}

export interface SyncRun {
    id: string;
    organizationId: string;
    startedAt: string;
    finishedAt?: string;
    status: 'running' | 'completed' | 'partial' | 'failed';
    clientsSynced: number;
    clientsErrored: number;
    errorSummary: { clientId: string; service: string; message: string }[];
}

export type TimeLogStatus = 'in_progress' | 'paused' | 'logged' | 'needs_review';

/** Where a ledger row originated. Provenance, not a second system. */
export type TimeLogSource = 'seo_pm' | 'basecamp';

/**
 * How far an imported row got.
 *   needs_context  — imported; the owning member must add an activity/client
 *   pending_review — member submitted; awaiting manager approval
 *   mapped         — approved; counts toward budgets and approvals
 *   voided         — gone at the provider, kept for financial history
 */
export type TimeLogImportStatus =
    | 'needs_context'
    | 'pending_review'
    | 'mapped'
    | 'voided';

export interface SessionNote {
    id: string;
    text: string;      // may contain [Label](/path) internal links
    createdAt: string; // ISO
}

/**
 * A document produced by, or referenced from, a block of logged time.
 *
 * The team attaches Google Docs to their time notes; holding those as data
 * rather than free text lets a client-month review list what a month actually
 * produced. `url` is always a `safeHref`-approved http(s) URL.
 */
export interface TimeLogReferenceLink {
    label: string;
    url: string;
}

export interface TimeLog {
    id: string;
    organizationId: string;
    /** Undefined for internal work — a 1:1 has no client (migration 030). */
    clientId?: string;
    clientName?: string;
    projectId?: string;
    taskId?: string;
    taskTitle?: string;
    /** The planner block this time was logged from, when it came from one. */
    plannerEventId?: string;
    userId: string;
    date: string;
    hours: number;
    description: string;
    /** Can we invoice it. */
    billable: boolean;
    /**
     * Does it consume the client's SEO hours. A client meeting is tracked and
     * often billable but must not eat deliverable budget, so this is a separate
     * axis from `billable`.
     */
    countsTowardBudget: boolean;
    status: TimeLogStatus;
    operationId?: string;
    plannedStartsAt?: string;
    plannedMinutes?: number;
    reviewingAt?: string;
    timerStartedAt?: string; // ISO — when the timer was last started/resumed
    elapsedSeconds: number;  // accumulated seconds (survives pause/resume)
    category?: string;
    sessionNotes: SessionNote[];
    basecampEntryId?: number;   // Basecamp Timesheet::Entry ID once synced
    basecampProjectId?: number;
    basecampSyncedAt?: string;
    basecampSyncError?: string; // why the last push failed (cleared on success)
    /** migration 038 — server-controlled ledger provenance */
    source: TimeLogSource;
    importStatus: TimeLogImportStatus;
    basecampRecordingId?: number;
    importedAt?: string;
    /** Provider-side last-updated stamp, so a later Basecamp edit is detectable. */
    providerUpdatedAt?: string;
    voidedAt?: string;
    /** migration 042 — context capture and review; a block may carry several */
    activityKeys?: string[];
    /** migration 043 — documents this block of time produced or cited. */
    referenceLinks?: TimeLogReferenceLink[];
    /** CSV identity, when the provider entry id is not knowable at import. */
    importFingerprint?: string;
    submittedAt?: string;
    submittedBy?: string;
    reviewedAt?: string;
    reviewedBy?: string;
    reviewNote?: string;
    /**
     * Closed or open segments, when the query embedded them. Empty means the
     * log was read with its segments and has none — hours-only manual entries.
     */
    segments?: TimeLogSegment[];
}

// ---------------------------------------------------------------------------
// Timesheet client-month approvals — migration 038
// ---------------------------------------------------------------------------

export type TimesheetApprovalStatus = 'approved' | 'reopened';

/** One immutable included row inside an approval snapshot. */
export interface TimesheetApprovalEntry {
    timeLogId: string;
    includedMinutes: number;
}

export interface TimesheetClientApproval {
    id: string;
    organizationId: string;
    clientId: string;
    /** 'YYYY-MM' */
    month: string;
    status: TimesheetApprovalStatus;
    approvedBy?: string;
    approvedAt: string;
    reopenedBy?: string;
    reopenedAt?: string;
    note?: string;
    budgetMinutes: number;
    eligibleMinutes: number;
    nonBudgetMinutes: number;
    entries: TimesheetApprovalEntry[];
}

export interface TimeLogSegment {
    id: string;
    timeLogId: string;
    organizationId: string;
    userId: string;
    startedAt: string;
    endedAt?: string;
    /** Notes for this stretch. Set on bot timers. Human segments leave it empty. */
    note?: string;
}

export interface TimerAttempt extends TimeLog {
    plannedStartsAt?: string;
    plannedMinutes?: number;
    reviewingAt?: string;
    operationId?: string;
    segments: TimeLogSegment[];
    /** Set when a bot started this timer. */
    botKeyId?: string;
}

// ---------------------------------------------------------------------------
// Timesheet import review — migration 040
// ---------------------------------------------------------------------------

export type BasecampProjectRoleKind = 'client' | 'internal' | 'ignored';

export interface BasecampProjectRole {
    id: string;
    organizationId: string;
    basecampProjectId: number;
    basecampProjectName?: string;
    role: BasecampProjectRoleKind;
    /** Required when role is 'client'. */
    clientId?: string;
    createdBy?: string;
    createdAt: string;
    updatedAt: string;
}

export type TimesheetImportSource = 'csv' | 'upload' | 'webhook';

export interface TimesheetImportRun {
    id: string;
    organizationId: string;
    requestedBy?: string;
    userId?: string;
    rangeStart: string;
    rangeEnd: string;
    source: TimesheetImportSource;
    status: 'running' | 'complete' | 'failed';
    scanned: number;
    imported: number;
    skipped: number;
    error?: string;
    startedAt: string;
    finishedAt?: string;
}

// ---------------------------------------------------------------------------
// SEO Marketing Plan (checklist) — migration 021
// ---------------------------------------------------------------------------

export type MarketingPlanItemStatus = 'todo' | 'done' | 'ignored';
export type MarketingPlanItemPriority = 'high' | 'medium' | 'low';

export interface MarketingPlanStep {
    key: string;
    name: string;
    sortOrder: number;
}

export interface MarketingPlanItemComment {
    authorId?: string;
    authorName: string;
    body: string;
    createdAt: string; // ISO timestamp
}

export interface MarketingPlanItem {
    roadmapIncluded?: boolean;
    roadmapPhase?: import('./marketing-plan-roadmap').RoadmapPhase;
    id: string;
    marketingPlanId: string;
    organizationId: string;
    clientId: string;
    stepKey: string;
    title: string;
    description?: string;
    status: MarketingPlanItemStatus;
    priority: MarketingPlanItemPriority;
    assigneeId?: string;
    dueDate?: string; // YYYY-MM-DD
    sortOrder: number;
    comments: MarketingPlanItemComment[];
    taskId?: string; // set when promoted to a real Task
    linkedTask?: Task; // authoritative execution state, populated on read
    isCustom: boolean;
    /** Stable catalog key. Null on rows created before template identity. */
    templateKey?: string;
    /** How the row was added. Absent until migration 087 is applied. */
    source?: 'template' | 'onboarding' | 'custom' | 'basecamp' | 'sheet';
    createdAt: string;
    updatedAt: string;
}

export interface MarketingPlan {
    goal?: string;
    id: string;
    organizationId: string;
    clientId: string;
    title: string;
    steps: MarketingPlanStep[];
    createdAt: string;
    updatedAt: string;
    items?: MarketingPlanItem[]; // populated by getMarketingPlan
}

// ---------------------------------------------------------------------------
// Personal Notes (Notepad personal tool)
// ---------------------------------------------------------------------------

export interface PersonalNote {
    id: string;
    organizationId: string;
    userId: string;
    title: string;
    contentHtml: string;
    taskId?: string;
    archivedAt?: string;
    createdAt: string;
    updatedAt: string;
}

// ---------------------------------------------------------------------------
// Personal Reminders (migration 025)
// ---------------------------------------------------------------------------

export type ReminderRecurrence = 'none' | 'daily' | 'weekly' | 'monthly';
export type ReminderStatus = 'pending' | 'done' | 'dismissed';

export interface Reminder {
    id: string;
    organizationId: string;
    userId: string;
    title: string;
    notes?: string;
    dueAt: string;
    /** 0 = on due date, N = minutes before, undefined = don't notify */
    notifyOffsetMinutes?: number;
    recurrence: ReminderRecurrence;
    clientId?: string;
    status: ReminderStatus;
    notifiedAt?: string;
    completedAt?: string;
    createdAt: string;
    updatedAt: string;
}

// ---------------------------------------------------------------------------
// Weekly Planner (migration 026)
// ---------------------------------------------------------------------------

export type PlannerEventKind = 'meeting' | 'focus' | 'ooo' | 'break' | 'event';
export type PlannerEventVisibility = 'default' | 'private';

export interface PlannerEvent {
    id: string;
    organizationId: string;
    userId: string;
    title: string;
    description?: string;
    kind: PlannerEventKind;
    startsAt: string;
    endsAt: string;
    allDay: boolean;
    location?: string;
    clientId?: string;
    taskId?: string;
    attendeeIds: string[];
    busy: boolean;
    visibility: PlannerEventVisibility;
    createdAt: string;
    updatedAt: string;
}

export interface PlannerPriority {
    id: string;
    organizationId: string;
    userId: string;
    taskId?: string;
    label?: string;
    sortOrder: number;
    createdAt: string;
}

// ─── Topical Map ────────────────────────────────────────────────────────────

export type TopicalMapStatus = 'draft' | 'review' | 'active' | 'archived';
export type PageType =
    | 'pillar' | 'service' | 'landing' | 'product' | 'collection' | 'city'
    | 'blog_post' | 'guide' | 'faq' | 'resource_center' | 'knowledge_base'
    | 'homepage' | 'comparison' | 'case_study' | 'other';
export type MapRecordAction = 'create' | 'replace' | 'improve' | 'keep';
export type MapRecordStatus = 'pending' | 'approved' | 'declined';
/** Content lifecycle. Separate from plan approval (`MapRecordStatus`). */
export type ProductionStatus =
    | 'not_written'
    | 'awaiting_approval'
    | 'approved'
    | 'writing'
    | 'client_review'
    | 'ready'
    | 'published'
    | 'already_live'
    | 'declined'
    | 'failed';
export type RecordSource = 'generated' | 'manual' | 'crawl' | 'gsc';
export type SpecStatus = 'draft' | 'ready';
export type SearchIntent = 'transactional' | 'commercial' | 'informational' | 'navigational';

export interface TopicalMap {
    id: string;
    organizationId: string;
    clientId: string;
    version: number;
    status: TopicalMapStatus;
    title: string;
    architectureSummary?: string;
    seedInput: { rivals: string[]; focusTopics: string[]; notes?: string; keywords?: string[] };
    generationMetadata: {
        model?: string;
        tokensUsed?: number;
        stagesCompleted?: string[];
        durationMs?: number;
        generatedAt?: string;
    };
    createdBy?: string;
    createdAt: string;
    updatedAt: string;
}

export interface TopicalMapSilo {
    id: string;
    mapId: string;
    organizationId: string;
    name: string;
    description?: string;
    hubUrl?: string;
    searchIntent: SearchIntent;
    sortOrder: number;
}

export type BriefSchemaType = 'Service' | 'LocalBusiness' | 'FAQPage' | 'Article' | 'HowTo';

/** Stored in topical_map_records.answer_brief (migration 130). The answer itself is answerFirst60. */
export interface AnswerBrief {
    /** 2-3 questions people ask AI assistants that the page should answer. */
    aiPrompts: string[];
    /** The page's H2 section headings. */
    headings: string[];
    schemaType: BriefSchemaType;
    /** The page needs a dated price table (cost pages, and pages that quote prices). */
    priceTable: boolean;
    /** The model's answer ran past 60 words and was shortened. */
    answerTrimmed: boolean;
}

export interface TopicalMapRecord {
    id: string;
    siloId: string;
    mapId: string;
    organizationId: string;
    parentRecordId?: string;
    pageType: PageType;
    contentCategory?: string;
    action: MapRecordAction;
    title: string;
    targetQuery: string;
    wordCountMin: number;
    wordCountMax: number;
    buildPhase: number;
    refreshIntervalDays?: number;
    searchVolumeMonthly?: number;
    keywordDifficulty?: number;
    scopeExclusions: MapScopeExclusion[];
    outgoingLinks: MapOutgoingLink[];
    /** Answer the page should give in the first 60 words. Empty when unset. */
    answerFirst60?: string;
    /** What this page covers that sibling pages do not. Empty when unset. */
    uniqueAngle?: string;
    /** Generator's answer-ready brief. Empty on older rows, manual adds, and before migration 130. */
    answerBrief?: AnswerBrief;
    /** Production date (YYYY-MM-DD). Empty when unset. */
    scheduledFor?: string;
    /** Completeness of the spec. Separate from approval status. */
    specStatus?: SpecStatus;
    /** Where the record came from. Empty on rows created before migration 083. */
    source?: RecordSource;
    status: MapRecordStatus;
    /**
     * Content lifecycle. Null when unset, and null when migration 124 is not applied.
     * Plan approval stays on `status`.
     */
    productionStatus?: ProductionStatus | null;
    /** Calendar month, YYYY-MM. Null when unset. Does not fill the dates. */
    workMonth?: string | null;
    /** Calendar due date, YYYY-MM-DD. Null when unset. */
    dueDate?: string | null;
    /** Calendar publish date, YYYY-MM-DD. Null when unset. */
    publishedOn?: string | null;
    /** http(s) draft link. Null when unset. */
    draftUrl?: string | null;
    /** http(s) live link. Null when unset. */
    liveUrl?: string | null;
    sitePageId?: string;
    matchedUrl?: string;
    taskId?: string;
    reviewerNotes?: string;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
}

export interface MapScopeExclusion {
    url: string;
    reason?: string;
}

export interface MapOutgoingLink {
    anchorText: string;
    destinationUrl: string;
    destinationRecordId?: string;
}

export interface TopicalMapProfile {
    brandName: string;
    businessDescription: string;
    contentLanguage: string;
    focusTopics: string[];
    rivals: string[];
    /** Searches chosen for the topic map. Empty until someone picks them. */
    keywords?: string[];
    profileGeneratedAt?: string;
}

// ─── Content Approval Portal (migration 057) ────────────────────────────────

export type ApprovalBatchStatus = 'draft' | 'in_review' | 'completed' | 'archived';

/**
 * Per-document decision. `approved_with_edits` exists because clients routinely say
 * "fine, just fix the two comments" — forcing that into a binary manufactures a fake
 * extra review round. It still counts as delivered; the outstanding edits become Tasks.
 */
export type ApprovalDocStatus =
    | 'pending'
    | 'approved'
    | 'approved_with_edits'
    | 'changes_requested';

export type CommentAuthorType = 'internal' | 'client';
export type CommentStatus = 'open' | 'resolved' | 'orphaned';
export type SuggestionKind = 'insert' | 'delete' | 'replace';
export type SuggestionOrigin = 'client' | 'internal' | 'ai';
export type SuggestionStatus = 'pending' | 'accepted' | 'rejected';

/**
 * Where a comment or suggestion attaches. `from`/`to` are live ProseMirror positions
 * carried forward through `tr.mapping`; the text fields are the repair kit used to
 * detect and report orphaning. See lib/approvals/anchoring.ts.
 */
export interface ContentAnchor {
    from: number;
    to: number;
    quotedText: string;
    prefix?: string;
    suffix?: string;
}

export interface ContentApprovalBatch {
    id: string;
    organizationId: string;
    clientId: string;
    name: string;
    status: ApprovalBatchStatus;
    dueDate?: string;
    createdBy?: string;
    sentAt?: string;
    completedAt?: string;
    createdAt: string;
    updatedAt: string;
}

export interface ContentApprovalDoc {
    id: string;
    batchId: string;
    organizationId: string;
    /** Required — a document with no deliverable is invisible to the fulfillment matrix. */
    deliverableId: string;
    title: string;
    subtype?: DeliverableSubtype;
    position: number;
    /** The live internal draft. Clients never see this — only published versions. */
    workingJson: Record<string, unknown>;
    currentVersionId?: string;
    /** True while a review round is open; the internal editor is read-only. */
    reviewLocked: boolean;
    status: ApprovalDocStatus;
    decidedAt?: string;
    decidedByLabel?: string;
    seoMeta: ContentSeoMeta;
    gdocDocumentId?: string;
    gdocRevisionId?: string;
    gdocImportedAt?: string;
    archivedAt?: string;
    createdAt: string;
    updatedAt: string;
}

export interface ContentSeoMeta {
    targetKeyword?: string;
    metaTitle?: string;
    metaDescription?: string;
    slug?: string;
    internalLinkTargets?: string[];
}

export interface ContentDocVersion {
    id: string;
    docId: string;
    organizationId: string;
    versionNo: number;
    contentJson: Record<string, unknown>;
    contentHtml?: string;
    wordCount: number;
    publishedBy?: string;
    createdAt: string;
}

export interface ContentComment {
    id: string;
    docId: string;
    organizationId: string;
    versionId?: string;
    threadRootId?: string;
    parentId?: string;
    authorType: CommentAuthorType;
    authorUserId?: string;
    authorLabel: string;
    body: string;
    anchor?: ContentAnchor;
    status: CommentStatus;
    resolvedBy?: string;
    resolvedAt?: string;
    taskId?: string;
    editedAt?: string;
    createdAt: string;
}

export interface ContentSuggestion {
    id: string;
    docId: string;
    organizationId: string;
    versionId?: string;
    commentId?: string;
    kind: SuggestionKind;
    anchor: ContentAnchor;
    payload: string;
    origin: SuggestionOrigin;
    authorLabel: string;
    status: SuggestionStatus;
    decidedBy?: string;
    decidedAt?: string;
    appliedInVersionId?: string;
    createdAt: string;
}

export interface ContentShareLink {
    id: string;
    batchId: string;
    organizationId: string;
    /** sha-256 of the token. The raw token is shown once and never stored. */
    tokenHash: string;
    allowComments: boolean;
    expiresAt?: string;
    revokedAt?: string;
    firstViewedAt?: string;
    lastViewedAt?: string;
    viewCount: number;
    createdBy?: string;
    createdAt: string;
}

export interface ContentShareReviewer {
    id: string;
    shareLinkId: string;
    organizationId: string;
    name: string;
    email?: string;
    firstSeenAt: string;
    lastSeenAt: string;
}
