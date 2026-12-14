# Phase 8 · owner acceptance

Baseline 3bc70bc7. This is a source inventory. A shared control still needs acceptance testing with representative records. A route appearing here does not establish visual parity. The approved references are Overview, client Priorities → Rankings, and keyword research in the SEO Ops design handoff. Production supplies the data. No prototype records or public portal switch are included.

## Entry and rollback

Require the existing single-user, organization, owner role and all Phase 7 operational switches plus SEO_OPS_OWNER_DESIGN=true on the server. Open **Open redesigned workspace** on /dashboard. The session cookie selects presentation only. The server checks eligibility independently. Operations → Back to Classic clears the preference. Disable the new switch and redeploy to remove entry. Retain Phase 7 routes. Recheck a second user, wrong organization, signed-out requests, role changes and the disabled flag before broader rollout.

## Staff pages

| Route | Approved experience and retained production actions | Remaining acceptance |
| --- | --- | --- |
| /dashboard | Overview, date controls, comparison, Priorities, saved suggestions, task drafts, workload and time | Compare incomplete periods and missing connections. Stars and saves are device-local. |
| /agency | Portfolio, existing agency filters and reporting permissions | Compare GA4-only properties, partial GSC history and ranges |
| /workspace | Client performance, roster, filters, manager, add/edit and archive controls | Check legacy managers and non-active accounts |
| /workspace/[id] | See client table | Check browser history, keyboard and mobile |
| /workspace/[id]/setup | Guided onboarding with existing eligibility | Exercise all setup branches on synthetic clients |
| /workspace/[id]/strategy/[planId] | Existing read-only strategy permalink | Keep current-plan validation and return to owner campaign page |
| /tasks | Task hub, related deliverables, evidence links, new/edit, filters, existing task views, assignees, subtasks, comments, time | Check concurrent changes, Basecamp and notification side effects in isolation |
| /deliverables | Monthly cards, fulfillment matrix, queue, my clients, commitments, editor and linked tasks | Compare month, cadence, progress, overdue and History |
| /reports | Client-filtered library, templates and reporting redirect | Confirm report permissions and month |
| /reports/[id] | Existing builder, block configuration, preview and PDF | Compare printed output and shared snapshots |
| /reports/close | Existing month close board | Confirm horizontal and vertical scrolling |
| /reports/position-tracking | Existing Semrush tools and CSV controls | Check configured and disconnected states without paid refresh |
| /approvals | Staff queue and filters | Compare counts for each state |
| /approvals/[id] | Focused review, return to originating client and filters | Check drafts and feedback with synthetic records |
| /client-portal/[id] | Staff management and invitations | No live invitations during QA |
| /planner | Existing scheduling and rails | Verify drag and drop in fixture |
| /timesheets | Existing time entries, filters and exports | Verify timer persistence and totals |
| /page-templates | Existing template access and redirects | Check visibility by entitlement |
| /training | Existing training hub and navigation | Check scrolling and keyboard |
| /settings | Existing organization, integrations, team and preferences | Confirm stored branding stays intact |

Shared controls include quick search, theme, navigation, account switch, notifications, notes, reminders, feedback, timer, starred clients and All navigation. Validate focus return, overlays, long names, dark charcoal and light mode at desktop and 390px. Treat a missing action as a release blocker even if the page renders.

## Client features

| Production area | Implementation and limits |
| --- | --- |
| overview | Client switcher, date range, Search Console and Analytics cards, account details, setup and time |
| campaign, campaign-workspace | Strategy, goals, KPIs, presentation, roadmap, Work monthly checklist, results and initiative tasks. Strategy documents are separate from operational roadmaps. |
| projects, tasks, deliverables | Existing projects, assignments, board, task editor, commitments and gated history. Retain Phase 7 creation shortcuts. |
| insights, inventory, rankings, keyword-rankings | Existing investigations, crawl health and ranking tools, technical audit, competitors, AI visibility, recommendations and CSV review. No automatic provider refresh or replacement scores. |
| topical-map, content | Planner, keywords, map, briefs and task links. Existing production board remains available. Verify missing-map and empty-month states. |
| approvals, portal | Client queue, task references, staff management and read-only preview. Public recipients keep their current pages. |
| changes, vault, integrations | Preserve change log and vault entitlement through All navigation. Check GSC, GA4, GTM event coverage, Basecamp, Semrush, Ahrefs and GBP independently. Saved evidence does not prove fresh sync. |

## Other surfaces

The /experience pilot, clients, campaigns, tasks and deliverables remain comparison paths. Test filtering to a single client, cross-links to all work, returning to the directory, and switching clients. The owner preview at /portal-preview/[clientId]/[[...path]] uses the approved home, plan, presentation, pending queue and report views, with existing messages. No contact session changes, sends or public route activation.

Leave auth, setup-organization, marketing, legal, tools, client login, portal home/messages/pending/plan/reports, public events/review/roadmap tokens, internal review links, public report tokens, developer samples and training previews on existing routes. API handlers, cron, provider authorization, storage and RLS remain separate from page approval. The staff approval list adds a scoped owner query. No migrations or new provider credentials.

## Release evidence

Run npm test, npx tsc --noEmit, NEXT_PUBLIC_CAMPAIGN_WORKSPACE=true npm run smoke:build, then npm run smoke:render -- --task-workspace and --pilot-only against the disposable server. Dot independently checks the same revision. Keep the production owner smoke read-only. Do not send approvals, publish content, sync providers, invite users, or edit production fixtures. Record failures and untested cases separately.
