# SEO Ops dashboard pilot

## Owner acceptance pilot

This is a separate read-only page at `/experience`. Classic remains the default. The **Try new experience** link appears on the dashboard, client list and active client workspaces only when the server session matches every check. Use **Open client in Classic** to compare the same client or **Back to Classic** to exit. Classic retains its normal permissions and actions.

Set the following server-only values on the intended deployment. Resolve Carlos's authenticated user UUID from the verified owner membership in the intended organization. Do not substitute the membership row ID, an email, a wildcard or a comma-separated list.

```dotenv
SEO_OPS_OWNER_PILOT=true
SEO_OPS_OWNER_USER_ID=<verified-auth-user-uuid>
SEO_OPS_OWNER_ORG_ID=<selected-organization-uuid>
```

The server checks the active organization, membership role and user on every page request. Only active clients in that organization are listed. No new grants, migrations or integration secrets are needed. The organization-wide design is suppressed when this switch is on and is always suppressed in production. Portal users and public links stay on their existing experience.

1. Confirm Classic opens by default and the pilot entry is absent for another staff account, an owner in another organization and the client portal. A direct request from an ineligible signed-in staff user must return 404.
2. Compare the 7- and 28-day charts for three active clients, including Ecoworkz if active. The existing agency dashboard and GA4 feature flags still apply. Compare the same dates and properties. Check a client with missing data.
3. Check top-level task counts, Basecamp links and deliverables against Classic. Event coverage uses the newest matching snapshot among the latest 12 reports. Semrush and Basecamp use saved settings only. Refresh must not start imports, request paid rankings, send messages or push tasks.
4. Disable `SEO_OPS_OWNER_PILOT` and redeploy to stop new pilot requests. Reload open tabs and verify the link disappears. Keep the organization preview switch off outside the sandbox.

## Organization-wide sandbox

The sandbox is available on authenticated routes `/dashboard`, `/workspace`, `/workspace/[id]`, `/agency`, `/tasks` and `/deliverables`. It is disabled by default. The server passes only the active organization’s matching configuration to the shell. The client verifies the active organization and route again. Existing authorization, report flags and data policies continue to apply.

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
