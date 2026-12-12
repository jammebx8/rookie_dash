-- ============================================================
-- Email Campaign Tables Migration
-- Run this once in Supabase SQL Editor (service role)
-- ============================================================

-- Main campaigns table
create table if not exists public.email_campaigns (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  subject         text not null,
  html_body       text not null,
  plain_body      text not null default '',
  banner_url      text,
  status          text not null default 'draft',  -- draft | sending | sent | failed
  sent_count      integer not null default 0,
  delivered_count integer not null default 0,
  failed_count    integer not null default 0,
  opened_count    integer not null default 0,
  returned_count  integer not null default 0,   -- visited website after email
  active_count    integer not null default 0,   -- solved at least one question after email
  sent_at         timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- If the table already exists, add the new column safely
alter table public.email_campaigns
  add column if not exists active_count integer not null default 0;

-- Per-recipient send log
create table if not exists public.campaign_recipients (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null references public.email_campaigns(id) on delete cascade,
  user_id      text not null,
  email        text not null,
  name         text not null default '',
  status       text not null default 'sent',   -- sent | failed | dry_run
  error_msg    text,
  sent_at      timestamptz not null default now(),
  returned_at  timestamptz,   -- set when user visits website after email
  active_at    timestamptz,   -- set when user solves a question after email
  opened_at    timestamptz    -- future: pixel/webhook tracking
);

-- If the table already exists, add the new column safely
alter table public.campaign_recipients
  add column if not exists active_at timestamptz;

-- Indexes
create index if not exists idx_campaign_recipients_campaign_id on public.campaign_recipients(campaign_id);
create index if not exists idx_campaign_recipients_user_id      on public.campaign_recipients(user_id);
create index if not exists idx_campaign_recipients_status       on public.campaign_recipients(status);

-- Disable RLS (admin-only dash, service role used)
alter table public.email_campaigns      disable row level security;
alter table public.campaign_recipients  disable row level security;
