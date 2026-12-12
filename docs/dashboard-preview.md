# SEO Ops dashboard pilot

The pilot is available on authenticated routes `/dashboard`, `/workspace`, `/workspace/[id]`, `/agency`, `/tasks` and `/deliverables`. It is disabled by default. The server passes only the active organization’s matching configuration to the shell. The client verifies the active organization and route again. Existing authorization, report flags and data policies continue to apply.

## Local or preview setup

Use a configured sandbox checkout. Add the following server settings to the local environment or an isolated preview deployment. Replace the example ID with the UUID of the sandbox organization. Use comma-separated UUIDs for more than one organization.

```dotenv
SEO_OPS_PREVIEW=true
SEO_OPS_PREVIEW_ORGS=00000000-0000-0000-0000-000000000000
SEO_OPS_COBALT_ORGS=00000000-0000-0000-0000-000000000000
```

The first two settings enable the design. The third selects the approved cobalt palette for the pilot. Omit the third to inherit the organization’s own accents. No stored theme is overwritten. Restart the local server with `npm run dev`, sign in as a sandbox member and visit /dashboard. If the session cannot resolve the organization on the server, the legacy view is used. To roll back, unset the first setting, restart or redeploy, and reload the dashboard.

## Review

- Check the existing dashboard with the pilot off, with a non-listed organization and after switching organizations. Compare counts for the same organization, date and user.
- Check light, charcoal, the compact sidebar, the mobile menu and the notification, search and timer controls. Verify the existing organization selection survives navigation. The shell returns to its existing appearance on other routes.
- Pick a deadline bar by pointer and keyboard. The list includes open top-level tasks for the local calendar date across the organization. Clear the selection and open a task. The Upcoming Tasks widget is personalized, so its count can differ.
- Check the search performance link with agency reporting enabled and disabled. The reporting permission check is independent of this pilot.
- Check task and deliverable read failures and Retry, empty results, and timer refresh. Counts use the dashboard’s existing Supabase result sets and share their row limits. No new analytics queries, records or schema are introduced.
- On /workspace, check manager, search and My Clients filters. Sort each overview column both ways. Missing summaries should stay distinct from zero. Health filters apply only to the overview. All columns & time logs restores the original table. Verify the sort buttons fit at 390px.
- Open a client and follow the task, deliverable, campaign and search links. Confirm that the selected client persists and that nested setup pages retain the existing layout.
- In search performance, use arrow keys on the date slider. Check missing values, zero clicks, Latest and ranking direction. Lower positions should appear higher on the plot. Agency reporting and GA4 still require their own access settings.
- Run `node --import tsx --test lib/dashboard/experience.test.ts lib/workspace/directory.test.ts`, `npm test`, `npm run typecheck` and `npm run build`. A production build requires the public Supabase browser configuration.

## Tasks and deliverables

- Search matches title, client and tags within the current client or linked deliverable. Filter counts use those results. Check My tasks, All Tasks, board and calendar. A linked task list shows existing top-level tasks. Use Create production task in the deliverable panel to add a linked task.
- From task details, verify Workspace, Campaign and Linked deliverable. Unlinked client tasks lead to Client deliverables instead. Campaign uses the enabled campaign destination for the client.
- In Deliverables, check the month and three scopes. My Queue measures completed work against assigned records. My Clients and Agency use promises. Approved and published items count as delivered. An absent or zero denominator shows a dash. Progress above 100% keeps its numeric value.
- Turn off Only clients with work to see clients without scheduled work. Open a matrix cell, then a record, and check Linked tasks. Check overdue and upcoming items in Needs Attention. Check keyboard focus, charcoal contrast and mobile wrapping.
