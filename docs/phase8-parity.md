# Phase 8 · owner acceptance

Baseline 3bc70bc7. This inventory records how each staff route and client section was checked against Classic. "Verified" names the evidence. "Same component" means the redesign renders the Classic page itself inside the new shell, so its actions, filters and permissions are Classic's by construction; only navigation and styling differ. A route listed here is not proof of visual parity with representative production data. The approved references are Overview, client Priorities → Rankings, and keyword research in the SEO Ops design handoff. No prototype records or public portal switch are included.

## Entry and rollback

The redesign needs the single configured owner user, the owner organization, the owner role, every Phase 7 operational switch and `SEO_OPS_OWNER_DESIGN=true` exactly, all checked on the server for each request (`ownerDesignExperience` in `lib/dashboard/owner-design.ts`). Open **Open redesigned workspace** on /dashboard. The opt-in cookie selects presentation only; on its own it grants nothing. Operations → **Back to Classic** always clears it, even for a session that is no longer eligible. Disable the switch and redeploy to remove entry. Phase 7 routes are retained. `SEO_OPS_OWNER_DESIGN` stays off in production defaults.

Verified: `lib/dashboard/owner-design.test.ts` (signed out, second staff user, admin/member/viewer in the owner org, owner of another org, portal or client user with no membership, no selected org, every missing Phase 7 switch, `SEO_OPS_OWNER_DESIGN` values other than exactly `true`, portal/public/token routes, client-side org switch), `owner-pilot.test.ts`, `task-workspace.test.ts`, and the owner-design smoke (opt in, Back to Classic) — fixed in 68b50f09.

## Staff pages

| Route | Redesigned experience and retained actions | Status |
| --- | --- | --- |
| /dashboard | Overview, date controls, comparison, Priorities, saved suggestions, task drafts; Classic workload, deliverables and time widgets under "Workload, deliverables and time" | Verified (code audit of `AgencyOverview` links and filters; owner-chart and sources tests; smoke light/dark 1440/390). Partial or preliminary Search Console windows no longer produce "fell X%" priorities — fixed in a53f255e. Stars and saves remain device-local. |
| /agency | Same component | Verified (same component). GA4-only properties and partial GSC history use the existing agency rules. |
| /workspace | Redesigned directory with sort and health filters; "Manage clients & planning" opens Classic search, status, manager, My clients, List/Planning and Add client; "All columns & time logs" opens the Classic table | Verified (code audit; directory test; task-workspace smoke restores directory search on return). Known Classic workspace bugs (manager duplicates, My clients name match) are unchanged. |
| /workspace/activation | Owner-only campaign activation preview (not in Classic); returns 404 unless the owner pilot and redesigned experience both pass on the server | Pending signed-in QA (PR #483). |
| /workspace/[id] | Redesigned overview with client navigation; "Client details & setup" returns to the Classic page | Verified (smoke light/dark 1440/390). See client sections. |
| /workspace/[id]/setup | Same component | Verified (same component; render smoke). |
| /workspace/[id]/strategy/[planId] | Same component | Verified (same component). |
| /tasks | Task hub: new/edit, status, search, client/priority/owner filters, list/board, bulk edits, Basecamp-linked and deliverable filters; the Classic task dialog for subtasks, comments, timer and Basecamp | Verified (code audit; task-workspace smoke create/edit/reload/mobile). Calendar view and templates are reachable only through View options → "Calendar & templates" — not blocking, easy to miss. |
| /deliverables | Monthly delivery cards per client; "Fulfillment matrix" opens the full Classic block (KPI strip, matrix, at-risk rail, My Queue/My Clients/Agency lenses, month controls); same detail panel | Verified (code audit; smoke). Commitments, create and History live on the client Deliverables tab, as in Classic. |
| /reports | Same component with an optional client scope | Verified (same component). |
| /reports/[id] | Same component (builder, preview, PDF) | Verified (same component). |
| /reports/close | Same component | Verified (same component). |
| /reports/position-tracking | Same component | Verified (same component). No paid refresh from the redesign. |
| /approvals | Same component (staff queue and filters) | Verified (same component). |
| /approvals/[id] | Same component; focused review keeps its own shell | Verified (same component; approval-links test for return to client and filters). |
| /client-portal/[id] | Same component | Verified (same component). No live invitations in QA. |
| /planner | Same component | Verified (same component; reachable from Operations). |
| /operations | Owner-only time, audit decisions, check-ins, measurement, event drafts and AI search. Vercel previews simulate edits. | Component checks with fixtures. Authenticated preview and persistent workflow QA pending. |
| /timesheets | Same component | Verified (same component; reachable from Operations). |
| /page-templates | Same component | Verified (same component; reachable from Operations). |
| /training | Same component | Verified (same component; reachable from Operations). |
| /settings | Same component | Verified (same component; reachable from Operations). |

Shared controls: Rail links (Overview, Priorities, Clients, Tasks, Portfolio, Deliverables, Reports), Operations (Time, Planner, Approvals, Page Playbooks, Training, Settings, All navigation, Back to Classic), org switcher, user menu (Settings, Themes, Track Time, Notepad, Reminders, My Tasks, Feedback, Log out), top bar search, theme and notifications. The overdue-task and approvals counts were missing from the rail — fixed in c31aeb25. Client switcher and per-client Classic sections remain reachable through All navigation.

## Client sections

| Production area | Redesign route and limits | Status |
| --- | --- | --- |
| overview | Client switcher, date range, Search Console and Analytics cards, connections, setup and time | Verified (owner-chart and sources tests: measured zero vs no data, partial coverage, preliminary, GA4-only cards; smoke). Search report summary no longer turns a partial window into a click drop — fixed in a53f255e. |
| campaign, campaign-workspace | Strategy, goals, KPIs, presentation, roadmap; Work monthly board; Results | Verified (smoke). Opening Monthly Work makes no Search Console, status or provider request — fixed in 0c74e239 (`monthly-work.test.ts`, smoke). Classic pink chart and accents mapped to cobalt — fixed in 466a86ab. Overview and Results read saved Search Console data only: every history request carries `savedOnly=1`, so viewing never queues a sync or calls Google, and the page says how fresh the saved data is or that none is saved yet — fixed in d7189e72 (handler) and 352a5c48 (views), smoke in 40fe5dd4, sync time limited to the selected property in f089b9cd, tests hardened in c971bc21. Verified: `history-read.test.ts` (no sync queue or provider call with `savedOnly=1`; default reads, sync and response fields unchanged; same auth rejections), `saved-only-requests.test.ts` (redesign makes only saved-data GETs; Classic URLs unchanged), smoke, and mutation checks. Integration status is a database read that never syncs, so it is unchanged. Classic keeps its existing history read. |
| projects, tasks, deliverables | Tasks open the scoped task hub; Deliverables is the Classic tab with client shortcuts | Verified (task-workspace smoke; work.test). Direct Content shortcut from client Delivery — fixed in 4f723e7a. Projects via All navigation. |
| insights, inventory, rankings, keyword-rankings | Performance tab, audit → Site inventory, ranking review with CSV import | Verified (rank-review test; same Classic components for insights and inventory). No automatic provider refresh. |
| topical-map, content | Planner, keywords, map, briefs; Classic production board via Content links | Verified (Dot: empty map and empty month; smoke content route light/dark 1440/390). |
| approvals, portal | Client queue and read-only portal preview | Verified (approval-links test; portal preview gate shares `ownerDesignExperience` — 68b50f09). Public recipients keep their pages. |
| changes, vault, integrations | Integrations from client shortcuts; change log and vault through All navigation | Verified (shortcut test). Saved evidence does not prove fresh sync. |

## Other surfaces

The /experience pilot pages remain comparison paths with client-scoped links to Tasks, Campaigns, Deliverables, Monthly work and Content. The owner preview at /portal-preview/[clientId]/[[...path]] is read-only. Auth, marketing, legal, tools, client login, portal pages, public event/review/roadmap/report tokens and internal review links keep their existing routes and never render the redesign (gate test). API handlers, cron, provider authorization, storage and RLS are unchanged by this work. No migrations or new credentials.

## Release evidence

`npm test`, `npx tsc --noEmit`, `NEXT_PUBLIC_CAMPAIGN_WORKSPACE=true npm run smoke:build`, `npm run smoke:render -- --task-workspace` (now including the owner-design route, theme and 390px walk) and `npm run smoke:render -- --pilot-only`, all against the disposable mock server. Keep any production owner smoke read-only: no approvals, publishing, provider syncs, invitations or fixture edits.

## Production QA follow-up (Dec 2026)

Three bugs from signed-in owner QA of 49553fed. Each is verified by unit tests, the full suite on the default Node and on Node 22 with the CI env, and the render smokes above.

- **Dark Work tab unreadable** — fixed in "Map the campaign workspace's light literals to dark tokens in the redesign". The stage list, drawers and initiative chips paint literal hex classes; `bg-[#ffffff]` is not `.bg-white`, so the panel stayed white, and borders, hover fills and red/amber/green status text had no dark mapping. A dark-only block in `internal.css` maps each one to the charcoal tokens (light mode and Classic untouched). `redesign-dark-palette.test.ts` fails when a light literal in the campaign workspace, SEO Plan list or timer strip has no dark mapping, or a dark status colour drops below 4.5:1. The owner-design smoke opens Work, Roadmap, Overview and Results in dark at 1440 and 390 and asserts a dark panel, no light surface, every visible text element (chips, task titles, due dates) at 4.5:1 or better against the colour actually behind it, and checkbox outlines at 3:1. That smoke also found task titles squeezed to zero width at 390 — fixed in "Keep Work task titles visible on phones in the redesign".
- **Heading said Roadmap on Work** — fixed in "Name the campaign heading and breadcrumb after the selected tab in the redesign". The h1, breadcrumb leaf (now `aria-current="page"`) and tab list name follow the selected tab in the redesign; Classic keeps "Roadmap" (`ui.test.ts` covers all four views both ways; the smoke checks heading and breadcrumb).
- **Change column always a dash** — fixed in "Show per-client Search Console change from the card's own windows". The row gate read the separate previous-period request, so when it failed or its buckets did not line up every row lost its change, and the reason was computed but never shown. The change now comes from the card itself, which shares windows, property and days with the agency total. Partial, preliminary, missing or short previous windows and a zero previous period are a dash with the reason on hover and for screen readers; a missing change sorts after measured ones. **Preliminary windows** — resolved in "Show preliminary per-client changes with a visible label" (approved by Carlos). Saved windows end on Google's still-settling days, so the column had read "Preliminary data" for most clients while the agency total showed a change over the same days. Now a client whose current or previous window is only preliminary shows its change with a visible "· preliminary" label (muted token, AA in light and dark, read by screen readers), and those values sort with measured ones. A dash with its reason remains only for what cannot be compared: no saved data, a partial current window (it wins over preliminary because it can read as a false drop), a missing or short previous window, and a zero previous value. The Overview chart tiles keep their existing rule. `client-change.test.ts` covers comparable (both signs), preliminary current and previous, preliminary plus partial, partial, missing, short and zero previous, sort order, and agreement with the agency total with preliminary clients included; the owner-design smoke checks the label and its contrast on Overview and the Clients list in light and dark at 1440 and 390.

## Remaining gaps (none block an owner-only release)

- Calendar view and templates on /tasks sit behind View options.
- Validation with representative production records (long names, legacy managers, real partial GSC history) is still owner acceptance work.
