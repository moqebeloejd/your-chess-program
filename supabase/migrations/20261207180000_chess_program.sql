-- "Your chess program": profiles, task ticks and day reports.
-- Players read and write only their own rows. The parent reads every row and writes none.
-- Accounts and profiles are created by the owner with the admin API; the browser cannot.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  role text not null check (role in ('player', 'parent'))
);

create table if not exists public.task_ticks (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null,
  task_index int not null check (task_index between 0 and 50),
  done boolean not null default false,
  ticked_at timestamptz not null default now(),
  primary key (user_id, day, task_index)
);

create table if not exists public.day_reports (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null,
  puzzles_right int check (puzzles_right between 0 and 500),
  puzzles_total int check (puzzles_total between 0 and 500),
  where_stage text check (where_stage in ('opening', 'middlegame', 'endgame', 'combination')),
  where_note text check (char_length(where_note) <= 300),
  note text check (char_length(note) <= 1000),
  updated_at timestamptz not null default now(),
  primary key (user_id, day),
  check (puzzles_right is null or puzzles_total is null or puzzles_right <= puzzles_total)
);

-- The tick time is always the server's clock, so a catch-up tick shows when it was really made.
create or replace function private.stamp_tick()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.ticked_at = pg_catalog.now();
  return new;
end;
$$;

create or replace function private.stamp_report()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists task_ticks_stamp on public.task_ticks;
create trigger task_ticks_stamp before insert or update on public.task_ticks
for each row execute function private.stamp_tick();

drop trigger if exists day_reports_stamp on public.day_reports;
create trigger day_reports_stamp before insert or update on public.day_reports
for each row execute function private.stamp_report();

-- Security definer so the policies can check the caller's role without recursing into profiles' RLS.
create or replace function private.is_parent()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'parent'
  );
$$;

create or replace function private.is_player()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'player'
  );
$$;

revoke all on function private.is_parent() from public, anon;
revoke all on function private.is_player() from public, anon;
grant execute on function private.is_parent() to authenticated;
grant execute on function private.is_player() to authenticated;

alter table public.profiles enable row level security;
alter table public.task_ticks enable row level security;
alter table public.day_reports enable row level security;

revoke all on table public.profiles, public.task_ticks, public.day_reports from anon, authenticated;
grant select on table public.profiles to authenticated;
grant select, insert, update on table public.task_ticks to authenticated;
grant select, insert, update on table public.day_reports to authenticated;

-- profiles: your own row; the parent sees all. No browser writes.
drop policy if exists "Read own profile or parent reads all" on public.profiles;
create policy "Read own profile or parent reads all" on public.profiles
for select to authenticated
using (id = (select auth.uid()) or (select private.is_parent()));

-- task_ticks
drop policy if exists "Read own ticks or parent reads all" on public.task_ticks;
create policy "Read own ticks or parent reads all" on public.task_ticks
for select to authenticated
using (user_id = (select auth.uid()) or (select private.is_parent()));

drop policy if exists "Players add own ticks" on public.task_ticks;
create policy "Players add own ticks" on public.task_ticks
for insert to authenticated
with check (user_id = (select auth.uid()) and (select private.is_player()));

drop policy if exists "Players change own ticks" on public.task_ticks;
create policy "Players change own ticks" on public.task_ticks
for update to authenticated
using (user_id = (select auth.uid()) and (select private.is_player()))
with check (user_id = (select auth.uid()) and (select private.is_player()));

-- day_reports
drop policy if exists "Read own reports or parent reads all" on public.day_reports;
create policy "Read own reports or parent reads all" on public.day_reports
for select to authenticated
using (user_id = (select auth.uid()) or (select private.is_parent()));

drop policy if exists "Players add own reports" on public.day_reports;
create policy "Players add own reports" on public.day_reports
for insert to authenticated
with check (user_id = (select auth.uid()) and (select private.is_player()));

drop policy if exists "Players change own reports" on public.day_reports;
create policy "Players change own reports" on public.day_reports
for update to authenticated
using (user_id = (select auth.uid()) and (select private.is_player()))
with check (user_id = (select auth.uid()) and (select private.is_player()));

notify pgrst, 'reload schema';
