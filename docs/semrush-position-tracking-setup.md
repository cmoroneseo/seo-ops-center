# Semrush Position Tracking setup

Position Tracking uses Semrush Projects API v4 and reads the campaigns that already run in Semrush. It does not create projects, edit campaigns, or add keywords. Search Console remains a separate average-position view.

## Set up an environment

1. Confirm the agency's Semrush API key has Projects API access, not just access to the Semrush web app. See [Semrush Projects API access and Position Tracking](https://developer.semrush.com/api/v4/projects/position-tracking/overview/).
2. Run the repository's migration `161_semrush_position_tracking.sql` through the normal Supabase migration process. It adds Semrush to the existing integration type constraint; existing rows and permissions do not change. No credentials are seeded.
3. Add `SEMRUSH_API_KEY` as a private server-side environment variable in the selected Vercel environment and set `SEMRUSH_ORGANIZATION_ID` to the authorized organization UUID. Do not prefix either value with `NEXT_PUBLIC_`, paste the key into chat, or commit it. Use a preview-branch-scoped key and Sandbox organization UUID for sandbox verification. The key will not be used for any other organization.
4. Redeploy only that environment so it receives the new values.

## Link each client

In the client's **Integrations → Semrush Position Tracking**, save the numeric ID of the client's existing Semrush project. Save the project ID, not a specific location's campaign ID. Existing device, location, language and search engine choices come from the campaigns in that project. Verify the project belongs to the correct client before saving. The ID is the only Semrush value stored in the client integration row; the API key remains on the server.

## Run the report

In **Reports → Position Tracking**, choose the client and load its Semrush tracking setups. If the project has multiple locations, all are checked by default in the **Locations** checklist. Uncheck any you want to leave out and select up to 10. Find saved check dates, pick two that every selected location shares, then select **Load Semrush rankings**. Each page uses up to 250 API units per location, so multiply by the number of locations you select.

For rollout, link one sandbox or demo project first. Check several comparison rows against that project in Semrush before linking the rest of the client roster. Use Search Console when you want impression-weighted averages rather than location- and device-specific rank snapshots.
