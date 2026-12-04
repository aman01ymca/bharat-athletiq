begin;

create schema athletiq;
revoke all on schema athletiq from public, anon, authenticated;

create table athletiq.intake_jobs (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete restrict,
  fingerprint text unique,
  filename text not null,
  role text not null check (role in ('organizer', 'athlete_portal')),
  kind text not null check (kind in ('manual', 'csv', 'xlsx', 'document')),
  mime text,
  language text,
  provider_id text,
  status text not null check (status in ('review', 'extracting', 'published')),
  drafts jsonb not null,
  warning text,
  published_count integer not null default 0,
  created_at timestamptz not null default now()
);
create index intake_jobs_owner_recent on athletiq.intake_jobs (owner_id, created_at desc);

create table athletiq.approved_results (
  id text primary key,
  job_id uuid not null references athletiq.intake_jobs(id) on delete cascade,
  location text not null,
  record jsonb not null
);
create index approved_results_job on athletiq.approved_results (job_id);

create table athletiq.athlete_submissions (
  job_id uuid primary key references athletiq.intake_jobs(id) on delete cascade,
  profile jsonb not null,
  name_check jsonb not null,
  submitted_at timestamptz not null default now()
);

alter table athletiq.intake_jobs enable row level security;
alter table athletiq.approved_results enable row level security;
alter table athletiq.athlete_submissions enable row level security;
revoke all on all tables in schema athletiq from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('performance-proof', 'performance-proof', false, 3145728,
  array['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/pdf', 'image/png', 'image/jpeg', 'image/tiff']);

commit;
