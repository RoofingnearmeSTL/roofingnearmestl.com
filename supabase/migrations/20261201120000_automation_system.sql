-- supabase/migrations/20261201120000_automation_system.sql
-- Automation system foundation (work queue, facts, memory, skills, files, projects, social, reports, autoship).
-- RoofingnearmeSTL, Dec 1 2026. Run ONCE in Supabase -> SQL Editor -> New query -> paste -> Run. The app never runs it.
-- Safe to run twice (if not exists everywhere). Additive only: no existing table loses a column or row.
-- Security: RLS is on for every table and there are NO policies, so anon and authenticated read/write nothing.
-- Only the website server (service role key, server-only) uses these tables, exactly like leads.
-- Never store customer names, phones, emails or addresses in these tables (site_projects photos are stripped of GPS/EXIF
-- by the publish step before they are stored).

begin;

-- ---------------------------------------------------------------------------------------------------------------
-- work_queue: the single queue. Content columns come from Brain-Data queue/queue.json (synced, overwritten on sync).
-- Runtime columns (decision .. note) are written by the cockpit/autoship and are NEVER touched by the sync.
-- runtime_status values in use: ready | building | shipped | failed | rolled_back | declined (null = untouched).
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.work_queue (
  id              text primary key check (id ~ '^[A-Z]{1,6}-[0-9]{1,5}$' or id ~ '^[A-Z]{2,8}$'),
  title           text not null check (char_length(title) between 1 and 300),
  detail          text check (char_length(detail) <= 4000),
  evidence        text check (char_length(evidence) <= 4000),
  source          text check (char_length(source) <= 300),
  area            text not null default 'website' check (area in ('website','ads','tracking','data','brain','reports','social','gbp','ops')),
  lane            text not null default 'auto' check (lane in ('auto','fact','decision','external')),
  priority        integer not null default 3 check (priority between 1 and 5),
  status          text not null default 'queued' check (status in ('queued','in_progress','shipped','done','blocked','declined','needs_fact','needs_decision')),
  facts_needed    text[] not null default '{}',
  decision_question text check (char_length(decision_question) <= 1000),
  target_files    text[] not null default '{}',
  verify          text check (char_length(verify) <= 2000),
  metric          text check (char_length(metric) <= 500),
  links           text[] not null default '{}',
  wp              text check (char_length(wp) <= 20),
  -- runtime columns (never overwritten by the Brain sync)
  decision        text check (decision in ('yes','no')),
  decided_by      text check (char_length(decided_by) <= 60),
  decided_at      timestamptz,
  runtime_status  text check (char_length(runtime_status) <= 40),
  pr_url          text check (char_length(pr_url) <= 300),
  shipped_at      timestamptz,
  note            text check (char_length(note) <= 2000),
  -- bookkeeping
  origin          text not null default 'brain-data' check (origin in ('brain-data','cockpit','mcp','analyzer')),
  synced_at       timestamptz,
  updated_at      timestamptz not null default now()
);
create index if not exists work_queue_pick_idx on public.work_queue (lane, status, priority, id);
create index if not exists work_queue_runtime_idx on public.work_queue (runtime_status);

-- ---------------------------------------------------------------------------------------------------------------
-- site_facts: facts only Mike can supply (discounts, crew, financing terms...). Autoship mirrors them into src/lib/facts.ts.
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.site_facts (
  key     text primary key check (key ~ '^[a-z0-9_]{1,60}$'),
  value   jsonb,
  note    text check (char_length(note) <= 1000),
  set_by  text check (char_length(set_by) <= 60),
  set_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------------------------
-- departments: folders for the brain (memory, skills, files).
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.departments (
  slug        text primary key check (slug ~ '^[a-z0-9-]{1,60}$'),
  name        text not null check (char_length(name) <= 120),
  parent      text references public.departments (slug) on delete set null,
  description text check (char_length(description) <= 500)
);
insert into public.departments (slug, name, parent, description) values
  ('marketing',          'Marketing',            null,        'Everything marketing'),
  ('marketing-research', 'Marketing research',   'marketing', 'Market and competitor research'),
  ('marketing-data',     'Marketing data',       'marketing', 'Numbers: GA4, ads, rankings, exports'),
  ('marketing-scrapes',  'Marketing scrapes',    'marketing', 'Raw scrape output'),
  ('marketing-insights', 'Marketing insights',   'marketing', 'Analysis and takeaways'),
  ('website',            'Website',              null,        'The public website'),
  ('website-repairs',    'Website repairs',      'website',   'Fixes and repairs to the site'),
  ('seo',                'SEO',                  null,        'Search engine optimisation'),
  ('seo-audits',         'SEO audits',           'seo',       'Audit reports'),
  ('ads',                'Ads',                  null,        'Google and Meta ads'),
  ('operations',         'Operations',           null,        'Running the business'),
  ('field',              'Field',                null,        'Jobs, inspections and photos')
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------------------------------------------
-- brain_memory: facts, decisions, pending changes, preferences loaded into every chat (context_pack).
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.brain_memory (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('fact','decision','pending_change','preference','note')),
  department  text references public.departments (slug) on delete set null,
  title       text not null check (char_length(title) between 1 and 300),
  body        text not null default '' check (char_length(body) <= 8000),
  tags        text[] not null default '{}',
  created_by  text not null default 'mcp' check (created_by in ('mcp','cockpit','analyzer','sync')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  archived    boolean not null default false
);
create index if not exists brain_memory_kind_idx on public.brain_memory (kind, archived, created_at desc);

-- ---------------------------------------------------------------------------------------------------------------
-- brain_skills: "remember this as a skill" prompt flows.
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.brain_skills (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique check (name ~ '^[a-z0-9-]{1,60}$'),
  department   text references public.departments (slug) on delete set null,
  description  text not null default '' check (char_length(description) <= 500),
  when_to_use  text not null default '' check (char_length(when_to_use) <= 1000),
  steps        text not null default '' check (char_length(steps) <= 12000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  archived     boolean not null default false
);

-- ---------------------------------------------------------------------------------------------------------------
-- brain_files: index of files kept in the private Storage bucket "brain-files" (scrape output, reports, exports).
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.brain_files (
  id           uuid primary key default gen_random_uuid(),
  department   text references public.departments (slug) on delete set null,
  storage_path text not null unique check (char_length(storage_path) <= 400 and storage_path !~ '(^|/)\.\.(/|$)'),
  title        text not null check (char_length(title) <= 300),
  mime         text not null default 'application/octet-stream' check (char_length(mime) <= 120),
  bytes        bigint not null default 0 check (bytes >= 0),
  source       text check (char_length(source) <= 120),
  created_at   timestamptz not null default now()
);
create index if not exists brain_files_dept_idx on public.brain_files (department, created_at desc);

insert into storage.buckets (id, name, public) values ('brain-files', 'brain-files', false)
  on conflict (id) do nothing;

-- ---------------------------------------------------------------------------------------------------------------
-- site_projects: published job pages ("Our work"). Photos live in the private bucket "site-projects" and are served only
-- through a route, and only for published projects with permission_confirmed = true. No street addresses.
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.site_projects (
  slug                 text primary key check (slug ~ '^[a-z0-9-]{1,80}$'),
  title                text not null check (char_length(title) <= 200),
  state                text not null check (state in ('MO','IL','METRO')),
  service              text not null check (char_length(service) <= 80),
  summary              text not null default '' check (char_length(summary) <= 4000),
  photos               jsonb not null default '[]'::jsonb check (jsonb_typeof(photos) = 'array'),
  permission_confirmed boolean not null default false,
  permission_note      text check (char_length(permission_note) <= 500),
  published            boolean not null default false,
  published_at         timestamptz,
  created_at           timestamptz not null default now(),
  -- a project can never be published without the homeowner's confirmed permission
  check (not published or permission_confirmed)
);
create index if not exists site_projects_pub_idx on public.site_projects (published, published_at desc);

insert into storage.buckets (id, name, public) values ('site-projects', 'site-projects', false)
  on conflict (id) do nothing;

-- ---------------------------------------------------------------------------------------------------------------
-- social_posts: Facebook, Instagram and Google Business Profile posts (draft -> scheduled -> posted).
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.social_posts (
  id            uuid primary key default gen_random_uuid(),
  channel       text not null check (channel in ('facebook','instagram','gbp')),
  body          text not null check (char_length(body) between 1 and 5000),
  media         jsonb not null default '[]'::jsonb check (jsonb_typeof(media) = 'array'),
  source_ref    text check (char_length(source_ref) <= 200),
  status        text not null default 'draft' check (status in ('draft','scheduled','posted','failed','blocked')),
  lint_errors   text[] not null default '{}',
  scheduled_for timestamptz,
  posted_at     timestamptz,
  external_id   text check (char_length(external_id) <= 200),
  created_at    timestamptz not null default now()
);
create index if not exists social_posts_due_idx on public.social_posts (status, scheduled_for);
create index if not exists social_posts_ref_idx on public.social_posts (source_ref, channel);

-- ---------------------------------------------------------------------------------------------------------------
-- weekly_reports: the Monday report.
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.weekly_reports (
  id          uuid primary key default gen_random_uuid(),
  week_start  date not null unique,
  summary_md  text not null default '',
  data        jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  emailed_at  timestamptz,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------------------------
-- autoship_runs: one row per automatic change attempt.
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.autoship_runs (
  id          uuid primary key default gen_random_uuid(),
  queue_id    text not null check (queue_id ~ '^[A-Z]{1,6}-[0-9]{1,5}$' or queue_id ~ '^[A-Z]{2,8}$'),
  branch      text check (char_length(branch) <= 200),
  pr_number   integer check (pr_number > 0),
  state       text not null default 'planned' check (state in ('planned','building','gates','merged','promoted','rolled_back','failed','shadow')),
  detail      text check (char_length(detail) <= 2000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists autoship_runs_state_idx on public.autoship_runs (state, created_at desc);
create index if not exists autoship_runs_queue_idx on public.autoship_runs (queue_id, created_at desc);

-- ---------------------------------------------------------------------------------------------------------------
-- leads (created outside migrations, exists already): attribution columns the lead route already writes, plus the test
-- flag (dashboard/brain stop counting test leads) and quick/full completion for the shorter two-step form.
-- ---------------------------------------------------------------------------------------------------------------
alter table if exists public.leads add column if not exists gbraid text;
alter table if exists public.leads add column if not exists wbraid text;
alter table if exists public.leads add column if not exists referrer text;
alter table if exists public.leads add column if not exists zip text;
alter table if exists public.leads add column if not exists is_test boolean not null default false;
alter table if exists public.leads add column if not exists completion text not null default 'full'
  check (completion in ('quick','full'));

-- ---------------------------------------------------------------------------------------------------------------
-- Server-only, like leads: RLS on with no policies, and no table rights for the public roles.
-- ---------------------------------------------------------------------------------------------------------------
alter table public.work_queue     enable row level security;
alter table public.site_facts     enable row level security;
alter table public.departments    enable row level security;
alter table public.brain_memory   enable row level security;
alter table public.brain_skills   enable row level security;
alter table public.brain_files    enable row level security;
alter table public.site_projects  enable row level security;
alter table public.social_posts   enable row level security;
alter table public.weekly_reports enable row level security;
alter table public.autoship_runs  enable row level security;

revoke all on table public.work_queue, public.site_facts, public.departments, public.brain_memory, public.brain_skills,
  public.brain_files, public.site_projects, public.social_posts, public.weekly_reports, public.autoship_runs
  from anon, authenticated;
grant select, insert, update, delete on table public.work_queue, public.site_facts, public.departments,
  public.brain_memory, public.brain_skills, public.brain_files, public.site_projects, public.social_posts,
  public.weekly_reports, public.autoship_runs to service_role;

notify pgrst, 'reload schema';

commit;
