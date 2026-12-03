-- Allow storing a non-secret Semrush project mapping per existing client.
-- The API key is deployment-scoped and is never inserted into this table.
begin;
alter table public.client_integrations
    drop constraint if exists client_integrations_service_check;
alter table public.client_integrations
    add constraint client_integrations_service_check
    check (service in ('ga4', 'gsc', 'gbp', 'ahrefs', 'bing', 'gtm', 'semrush'));
commit;
