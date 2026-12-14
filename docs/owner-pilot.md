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

## Optional client directory

The owner pilot can also expose a read-only directory at `/experience/clients`. The server requires the same verified owner and organization plus the separate exact opt-in `SEO_OPS_CLIENT_DIRECTORY=true`. Leave this unset to hide the link and return 404 on direct requests. No migration is needed.

The directory reads client and manager display fields in the selected organization. As in Classic, Current includes active and onboarding clients, including legacy pending rows. All statuses also shows paused, archived and unknown statuses. My clients resolves the account manager ID first and uses legacy names only when unambiguous. Search covers name, domain and manager. Performance links appear only on active rows. The original performance switcher stays active-only.

Check direct access while signed out, with the directory disabled, and with a different organization selected. Compare filtered counts with Classic. Test duplicate display names, missing ownership and a stale manager name with a valid ID. Open a client in Classic and confirm its ID. Classic retains its normal permissions. Do not exercise mutation actions during read-only QA.

## Optional task review

With the client directory enabled, the additional server-only switch `SEO_OPS_TASK_PILOT=true` makes Tasks available to the same verified owner at `/experience/tasks`. The directory links to each client with `?client=<id>`. The global view starts on Assigned to me and client links start on All Tasks. Explicit invalid, repeated or out-of-scope client IDs return 404. Disable the task switch to hide both entry points without affecting the directory.

Compare the top-level tasks with Classic, excluding subtasks. Filter by client, assignee, status or local due date. Search task, client, assignee or linked deliverable names. Expand Details for blockers, saved status changes and the linked deliverable. Missing or mismatched links must not expose another client's data. Task and deliverable management stays in Classic. Do not edit, import or send to Basecamp during review.

## Monthly deliverables

Enable the server-only switch `SEO_OPS_DELIVERABLE_PILOT=true` alongside the owner pilot and client directory for `/experience/deliverables`. Disable the switch to hide the directory link and return 404 on direct navigation. The page defaults to the first client by name and the current Pacific month. Select a client and month, then choose View. Repeated or unknown client IDs and malformed months return 404.

Compare the same client, month and type with the Classic fulfillment matrix. Monthly quantities are prorated. One-time quantities use the end month when present, otherwise the start month. Issued records set a minimum promise for each commitment. An em dash means no commitment was configured. Approved and Published count as delivered. Overdue uses the Pacific calendar date. Historical monthly records come from the selected month. The separate Classic History ledger retains its existing allowlist. Keep all edits in Classic outside this read-only review.

## Campaign review

With the owner pilot and client directory enabled, set the server-only flag `SEO_OPS_CAMPAIGN_PILOT=true` to expose `/experience/campaigns`. It defaults to the first client by name. Use View to apply a selection. Disable the flag to hide the directory link and return 404 on direct access.

Compare the newest non-archived plan, start and review dates with the read-only Classic strategy page. The independent roadmap uses Classic initiative dates, priority, owner, verification rules and next milestone calculation with today's Pacific date. Missing plan and roadmap records differ from read failures. The Classic roadmap link requires the existing Campaign workspace flag. The pilot omits edits, evidence links, research, checklist detail and task generation. Keep Classic for full workflows.

In the redesign, the campaign workspace Overview and Results tabs read saved Search Console data only (`savedOnly=1` on the history handler). Opening them never queues a sync or asks Google for data. They show the last sync date, or say that no data is saved yet. Classic keeps its existing read.

Use **View strategy in Classic** on a current strategy to open its read-only workspace page. Both pages select the newest non-archived plan using the same organization and client. A changed, archived or mismatched record returns 404. **Classic checklist** remains the separate monthly SEO board. Compare the strategy title, summary, dates and status, then verify the checklist and roadmap independently.

## Phase 7 · Owner task workspace

The Tasks page stays read-only unless `SEO_OPS_TASK_WORKSPACE=true` is set on the server alongside the existing owner, organization, directory and task gates. The owner must still have the owner role in the active organization. Disabling the workspace flag and redeploying restores the read-only task list. Reload existing tabs. Without the additional operations switch, other pilot pages remain read-only.

On Tasks, choose **New task** or expand a task and choose **Edit task**. The server checks membership and client scope again before opening the form. The shared task dialogs use the same signed-in writes, notifications, timers and optional Basecamp behavior as Classic. The feature flag controls access to this interface. It does not change Classic permissions or create a separate database role. Changes are visible in Classic to staff with existing access. Campaigns and Deliverables link to the current client's task list. This navigation does not attach a new task to a campaign phase or deliverable.

### Owner operations

Set `SEO_OPS_OPERATIONS_WORKSPACE=true` alongside the task workspace gates to enable client creation and editing. Deliverable controls additionally require the existing deliverable pilot. Roadmap controls require the campaign pilot and the existing `NEXT_PUBLIC_CAMPAIGN_WORKSPACE=true` build setting. Do not enable an organization-wide flag to grant access. If any prerequisite is missing the corresponding owner controls stay hidden.

- **Clients** opens shared setup and profile forms. The server checks the launch-date lock against deliverable pieces. A failed lock lookup blocks editing.
- **Deliverables** creates manual records for the chosen month, supports edits and creates linked production tasks from a deliverable. Choose a due date in a different month to file it there.
- **Campaigns** manages roadmap initiatives. **Add task** on an initiative pins the selected client and saves the initiative ID. The strategy document and monthly checklist stay in Classic.
- The shared editors include timer, deletion and integration actions. A pilot write uses the same records as Classic. Keep live verification read-only unless test changes are explicitly authorized.

Disable the operations switch and redeploy to revert the three pages. Disable the task workspace too to restore the complete read-only pilot. Reload existing tabs.

### Isolated browser verification

Use a clean checkout with no live environment files. With dependencies installed, run the following commands. Set `CHROME_PATH` to the Chromium executable if it is outside PATH.

```sh
NEXT_PUBLIC_CAMPAIGN_WORKSPACE=true npm run smoke:build
npm run smoke:render -- --task-workspace
```

This starts a loopback-only app and disposable mock database on ports 3100 and 54321. It exercises task creation, editing, reload, mobile submission, focus restoration, client forms, deliverable and initiative task links, and read-only rollback. Run `node --import tsx --test lib/dashboard/*.test.ts lib/tasks/*.test.ts` for additional role, filter and shared task behavior coverage. These checks do not validate real RLS, notification delivery or provider sync. Never use real client records for destructive QA.
