create table public.botd_team_profiles (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 profile jsonb not null check (jsonb_typeof(profile)='object' and jsonb_typeof(profile->'teams')='array' and jsonb_typeof(profile->'rosters')='object' and octet_length(profile::text)<=131072),
 revision integer not null default 1 check(revision>0),
 updated_at timestamptz not null default now()
);
alter table public.botd_team_profiles enable row level security;
revoke all on public.botd_team_profiles from public, anon, authenticated;
grant select, insert, update on public.botd_team_profiles to authenticated;
create policy botd_team_profile_read on public.botd_team_profiles for select to authenticated using ((select auth.uid())=owner_id);
create policy botd_team_profile_insert on public.botd_team_profiles for insert to authenticated with check ((select auth.uid())=owner_id and (select public.botd_coach_entitled()));
create policy botd_team_profile_update on public.botd_team_profiles for update to authenticated using ((select auth.uid())=owner_id and (select public.botd_coach_entitled())) with check ((select auth.uid())=owner_id and (select public.botd_coach_entitled()));
create function public.botd_save_team_profile(p_profile jsonb,p_expected_revision integer)
returns table(revision integer) language plpgsql security invoker set search_path='' as $$
begin
 if p_expected_revision=0 then
  return query insert into public.botd_team_profiles as t(owner_id,profile) values ((select auth.uid()),p_profile) on conflict (owner_id) do nothing returning t.revision;
 elsif p_expected_revision>0 then
  return query update public.botd_team_profiles as t set profile=p_profile,revision=t.revision+1,updated_at=now() where t.owner_id=(select auth.uid()) and t.revision=p_expected_revision returning t.revision;
 end if;
end;
$$;
revoke all on function public.botd_save_team_profile(jsonb,integer) from public,anon,authenticated;
grant execute on function public.botd_save_team_profile(jsonb,integer) to authenticated;
