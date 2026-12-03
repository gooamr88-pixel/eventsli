-- VIP Services: bring a FIRST-version vip_service_requests table up to date
-- (2026-12-03).
--
-- 20261222090000_vip_services.sql was shipped twice under the same name:
-- first for organizers only (18c8a9f), then with visitor requests from the
-- public /vip page (cbbae56: organizer_id optional, source, company,
-- ip_hash). Production ran the first version, so the second's CREATE TABLE
-- IF NOT EXISTS did nothing, and Admin › VIP requests failed with "column
-- vip_service_requests.source does not exist".
--
-- Safe to run on any state: each step only adds what is missing. Every
-- existing request is an organizer's, so the new rule holds for all of them.

ALTER TABLE vip_service_requests ALTER COLUMN organizer_id DROP NOT NULL;

ALTER TABLE vip_service_requests
  ADD COLUMN IF NOT EXISTS source  TEXT NOT NULL DEFAULT 'organizer' CHECK (source IN ('organizer', 'visitor')),
  ADD COLUMN IF NOT EXISTS company TEXT CHECK (company IS NULL OR char_length(company) <= 160),
  ADD COLUMN IF NOT EXISTS ip_hash TEXT CHECK (ip_hash IS NULL OR char_length(ip_hash) <= 128);

ALTER TABLE vip_service_requests DROP CONSTRAINT IF EXISTS vip_request_owner;
ALTER TABLE vip_service_requests ADD CONSTRAINT vip_request_owner
  CHECK ((source = 'organizer') = (organizer_id IS NOT NULL));

NOTIFY pgrst, 'reload schema';
