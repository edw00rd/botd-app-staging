alter table public.botd_plays add column committed_version integer not null default 1 check(committed_version>0);
update public.botd_plays p set committed_version=coalesce((select max(v.version_number) from public.botd_play_versions v where v.play_id=p.id),1);
create or replace function botd_history_private.record_play_version()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and auth.uid()<>new.owner_id then raise exception 'Invalid author' using errcode='42501';end if;
 if tg_op='UPDATE' then
  if new.id<>old.id or new.owner_id<>old.owner_id then raise exception 'Play identity immutable' using errcode='42501';end if;
  if new.revision=old.revision then
   if new.title is distinct from old.title or new.kind is distinct from old.kind or new.content is distinct from old.content or new.committed_version<>old.committed_version then raise exception 'Revision must advance for content changes' using errcode='23514';end if;
   return new;
  end if;
  if new.revision<>old.revision+1 then raise exception 'Revision must advance by one' using errcode='23514';end if;
  if new.committed_version=old.committed_version then return new;end if;
  if new.committed_version<>old.committed_version+1 then raise exception 'Commit must advance by one' using errcode='23514';end if;
 elsif new.revision<>1 or new.committed_version<>1 then raise exception 'New play must start at revision and version 1' using errcode='23514';
 end if;
 insert into public.botd_play_versions(play_id,version_number,authored_by,content,content_sha256,title,kind,created_at)
 values(new.id,new.committed_version,new.owner_id,new.content,encode(sha256(convert_to(new.content::text,'UTF8')),'hex'),new.title,new.kind,new.updated_at);
 return new;
end;
$$;
-- Backfill only plays lacking any historical snapshot; preserve all existing versions.
insert into public.botd_play_versions(play_id,version_number,authored_by,content,content_sha256,title,kind,created_at)
select p.id,1,p.owner_id,p.content,encode(sha256(convert_to(p.content::text,'UTF8')),'hex'),p.title,p.kind,p.updated_at
from public.botd_plays p where not exists(select 1 from public.botd_play_versions v where v.play_id=p.id);
create function public.botd_save_play_draft(p_play_id uuid,p_expected_revision integer,p_title text,p_kind text,p_content jsonb,p_commit boolean)
returns table(play_id uuid,revision integer,committed_version integer,updated_at timestamptz) language plpgsql security invoker set search_path='' as $$
declare current_play public.botd_plays%rowtype; last_version public.botd_play_versions%rowtype; changed boolean; commit_changed boolean;
begin
 if not public.botd_coach_entitled() or not botd_device_private.session_allowed(true) then raise exception 'Active editor required' using errcode='42501';end if;
 select p.* into current_play from public.botd_plays p where p.id=p_play_id and p.owner_id=auth.uid() and p.archived_at is null for update;
 if not found or current_play.revision<>p_expected_revision then return;end if;
 changed:=current_play.title is distinct from p_title or current_play.kind is distinct from p_kind or (current_play.content-'id'-'savedAt') is distinct from (p_content-'id'-'savedAt');
 select v.* into last_version from public.botd_play_versions v where v.play_id=p_play_id and v.version_number=current_play.committed_version;
 commit_changed:=p_commit and (last_version.id is null or last_version.title is distinct from p_title or last_version.kind is distinct from p_kind or (last_version.content-'id'-'savedAt') is distinct from (p_content-'id'-'savedAt'));
 if changed or commit_changed then
  return query update public.botd_plays p set title=p_title,kind=p_kind,content=case when changed then p_content else p.content end,revision=p.revision+1,committed_version=p.committed_version+case when commit_changed then 1 else 0 end where p.id=p_play_id returning p.id,p.revision,p.committed_version,p.updated_at;
 else
  return query select current_play.id,current_play.revision,current_play.committed_version,current_play.updated_at;
 end if;
end;
$$;
revoke all on function public.botd_save_play_draft(uuid,integer,text,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.botd_save_play_draft(uuid,integer,text,text,jsonb,boolean) to authenticated;
create or replace function public.botd_cloud_update_play(p_play_id uuid,p_expected_revision integer,p_title text,p_content jsonb)
returns table(play_id uuid,revision integer,updated_at timestamptz) language sql security invoker set search_path='' as $$
 select x.play_id,x.revision,x.updated_at from public.botd_save_play_draft(p_play_id,p_expected_revision,p_title,(select p.kind from public.botd_plays p where p.id=p_play_id),p_content,true) x
$$;
create or replace function public.botd_restore_play_version(p_play_id uuid,p_version_id uuid,p_expected_revision integer)
returns table(play_id uuid,revision integer,updated_at timestamptz) language plpgsql security invoker set search_path='' as $$
declare src public.botd_play_versions%rowtype;
begin
 if not public.botd_coach_entitled() or not botd_device_private.session_allowed(true) then raise exception 'Active editor required' using errcode='42501';end if;
 select v.* into src from public.botd_play_versions v where v.id=p_version_id and v.play_id=p_play_id;
 if not found then raise exception 'Version unavailable' using errcode='42501';end if;
 return query update public.botd_plays p set title=src.title,kind=src.kind,content=src.content,revision=p.revision+1,committed_version=p.committed_version+1 where p.id=p_play_id and p.owner_id=auth.uid() and p.revision=p_expected_revision and p.archived_at is null returning p.id,p.revision,p.updated_at;
end;
$$;
create function botd_history_private.copy_own_draft(p_source_play uuid,p_source_revision integer,p_book uuid,p_title text,p_kind text,p_content jsonb)
returns table(play_id uuid,revision integer,committed_version integer) language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); source_id uuid; new_id uuid;
begin
 if actor is null or not public.botd_coach_entitled() or not botd_device_private.session_allowed(true) then raise exception 'Active editor required' using errcode='42501';end if;
 select v.id into source_id from public.botd_plays p join public.botd_play_versions v on v.play_id=p.id and v.version_number=p.committed_version where p.id=p_source_play and p.owner_id=actor and p.revision=p_source_revision and p.archived_at is null for share of p;
 if not found then return;end if;
 if not exists(select 1 from public.botd_playbooks where id=p_book and owner_id=actor and archived_at is null) then raise exception 'Destination unavailable' using errcode='42501';end if;
 insert into public.botd_plays(owner_id,title,kind,content) values(actor,p_title,p_kind,p_content) returning id into new_id;
 insert into public.botd_playbook_entries(playbook_id,play_id) values(p_book,new_id);
 insert into public.botd_play_sources(derived_play_id,source_version_id,contribution) values(new_id,source_id,'Save As based on last committed source version; may include draft edits');
 return query select p.id,p.revision,p.committed_version from public.botd_plays p where p.id=new_id;
end;
$$;
revoke all on function botd_history_private.copy_own_draft(uuid,integer,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function botd_history_private.copy_own_draft(uuid,integer,uuid,text,text,jsonb) to authenticated;
create function public.botd_copy_own_draft(p_source_play uuid,p_source_revision integer,p_book uuid,p_title text,p_kind text,p_content jsonb)
returns table(play_id uuid,revision integer,committed_version integer) language sql security invoker set search_path='' as $$
 select * from botd_history_private.copy_own_draft(p_source_play,p_source_revision,p_book,p_title,p_kind,p_content)
$$;
revoke all on function public.botd_copy_own_draft(uuid,integer,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.botd_copy_own_draft(uuid,integer,uuid,text,text,jsonb) to authenticated;

