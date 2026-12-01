-- B.O.T.D. 30-day trash retention. Existing plays remain independent of playbooks.
alter table public.botd_play_sources add column source_live_version_id uuid, add column source_play_id uuid, add column source_version_number integer, add column source_title text, add column source_author_id uuid, add column source_content_sha256 text;
update public.botd_play_sources s set source_live_version_id=v.id,source_play_id=v.play_id,source_version_number=v.version_number,source_title=v.title,source_author_id=v.authored_by,source_content_sha256=v.content_sha256 from public.botd_play_versions v where v.id=s.source_version_id;
alter table public.botd_play_sources add constraint botd_source_live_version_fkey foreign key(source_live_version_id) references public.botd_play_versions(id) on delete set null;
alter table public.botd_play_sources drop constraint botd_play_sources_source_version_id_fkey;
create index botd_source_live_version_idx on public.botd_play_sources(source_live_version_id);
create function botd_history_private.capture_source_metadata() returns trigger language plpgsql set search_path='' as $$
begin
 select v.id,v.play_id,v.version_number,v.title,v.authored_by,v.content_sha256 into new.source_live_version_id,new.source_play_id,new.source_version_number,new.source_title,new.source_author_id,new.source_content_sha256 from public.botd_play_versions v join public.botd_plays p on p.id=v.play_id where v.id=new.source_version_id and p.archived_at is null for key share of v;
 if not found then raise exception 'Source version unavailable' using errcode='23503';end if;
 return new;
end;$$;
create trigger botd_capture_source_metadata before insert on public.botd_play_sources for each row execute function botd_history_private.capture_source_metadata();
revoke all on function botd_history_private.capture_source_metadata() from public,anon,authenticated;
create table botd_history_private.purged_ids(kind text not null check(kind in ('play','playbook')), id uuid not null, primary key(kind,id));
alter table botd_history_private.purged_ids enable row level security;
revoke all on botd_history_private.purged_ids from public,anon,authenticated;
create function botd_history_private.guard_trash_lifecycle() returns trigger language plpgsql security definer set search_path='' as $$
declare k text:=case when tg_table_name='botd_plays' then 'play' else 'playbook' end;
begin
 if tg_op='DELETE' then
   insert into botd_history_private.purged_ids(kind,id) values(k,old.id) on conflict do nothing;
   return old;
 elsif tg_op='INSERT' then
   if exists(select 1 from botd_history_private.purged_ids t where t.kind=k and t.id=new.id) then raise exception 'Permanently deleted identity cannot be reused' using errcode='55000';end if;
   if auth.uid() is not null and new.archived_at is not null then raise exception 'New content must be active' using errcode='22023';end if;
   return new;
 end if;
 if new.id<>old.id or new.owner_id<>old.owner_id then raise exception 'Identity immutable' using errcode='42501';end if;
 if auth.uid() is not null then
   if old.archived_at is null and new.archived_at is not null then
     new.archived_at:=now();
   elsif old.archived_at is not null then
     if new.archived_at is null then
       if old.archived_at<=now()-interval '720 hours' then raise exception 'Recovery period has expired' using errcode='55000';end if;
     elsif new.archived_at is distinct from old.archived_at then raise exception 'Deletion date cannot be extended' using errcode='55000';
     else raise exception 'Restore deleted content before editing' using errcode='55000';end if;
   end if;
   if new.archived_at is distinct from old.archived_at and new.revision<>old.revision+1 then raise exception 'Archive revision must advance' using errcode='23514';end if;
 end if;
 return new;
end;$$;
revoke all on function botd_history_private.guard_trash_lifecycle() from public,anon,authenticated;
create trigger botd_guard_play_trash before insert or update or delete on public.botd_plays for each row execute function botd_history_private.guard_trash_lifecycle();
create trigger botd_guard_book_trash before insert or update or delete on public.botd_playbooks for each row execute function botd_history_private.guard_trash_lifecycle();
create index botd_plays_trash_expiry_idx on public.botd_plays(archived_at) where archived_at is not null;
create index botd_books_trash_expiry_idx on public.botd_playbooks(archived_at) where archived_at is not null;
CREATE OR REPLACE FUNCTION botd_history_private.save_once(p_request uuid, p_book uuid, p_play uuid, p_expected integer, p_source uuid, p_title text, p_kind text, p_content jsonb, p_commit boolean)
 RETURNS TABLE(play_id uuid, revision integer, committed_version integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); digest text; receipt botd_history_private.save_receipts%rowtype; result_id uuid; result_revision integer; result_version integer;
begin
 if actor is null or not public.botd_coach_entitled() or not botd_device_private.session_allowed(true) then raise exception 'Active editor required' using errcode='42501';end if;
 if p_request is null or p_title is null or p_kind not in ('play','drill') or p_kind is null or p_content is null or p_commit is null or
    (p_play is null and (p_book is null or p_expected is not null)) or
    (p_play is not null and (p_expected is null or p_expected<1 or p_book is not null or p_source is not null)) then
    raise exception 'Invalid save request' using errcode='22023';end if;
 digest:=encode(sha256(convert_to(jsonb_build_array(p_book,p_play,p_expected,p_source,p_title,p_kind,p_content,p_commit)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_request::text,8074));
 select r.* into receipt from botd_history_private.save_receipts r where r.owner_id=actor and r.request_id=p_request;
 if found then
   if receipt.request_hash<>digest then raise exception 'Request ID already used with different content' using errcode='22023';end if;
   if not exists(select 1 from public.botd_plays p where p.id=receipt.play_id and p.owner_id=actor and p.archived_at is null) then raise exception 'Saved play has been deleted or moved to Recently Deleted' using errcode='55000';end if;
   return query select receipt.play_id,receipt.revision,receipt.committed_version;return;
 end if;
 if p_play is null then
   if not exists(select 1 from public.botd_playbooks b where b.id=p_book and b.owner_id=actor and b.archived_at is null) then raise exception 'Destination unavailable' using errcode='42501';end if;
   if p_source is not null then
     if not exists(select 1 from public.botd_play_versions v join public.botd_plays p on p.id=v.play_id where v.id=p_source and p.owner_id=actor and p.archived_at is null) then raise exception 'Source unavailable' using errcode='42501';end if;
     select x.play_id,x.revision,x.committed_version into result_id,result_revision,result_version from public.botd_copy_own_version(p_source,p_book,p_title,p_kind,p_content) x;
   else
     select x.play_id,x.revision,1 into result_id,result_revision,result_version from public.botd_cloud_create_play(p_book,p_title,p_kind,p_content) x;
   end if;
 else
   select x.play_id,x.revision,x.committed_version into result_id,result_revision,result_version from public.botd_save_play_draft(p_play,p_expected,p_title,p_kind,p_content,p_commit) x;
 end if;
 if result_id is null then return;end if;
 insert into botd_history_private.save_receipts(owner_id,request_id,request_hash,play_id,revision,committed_version)
 values(actor,p_request,digest,result_id,result_revision,result_version);
 return query select result_id,result_revision,result_version;
end;
$function$
;
create function public.botd_set_playbook_archived(p_book uuid,p_expected integer,p_archive boolean) returns table(playbook_id uuid,revision integer,archived_at timestamptz) language plpgsql set search_path='' as $$
begin
 if auth.uid() is null or not public.botd_coach_entitled() or not botd_device_private.session_allowed(true) then raise exception 'Active editor required' using errcode='42501';end if;
 if p_archive is null or p_expected is null or p_expected<1 then raise exception 'Invalid archive request' using errcode='22023';end if;
 return query update public.botd_playbooks b set archived_at=case when p_archive then now() else null end,revision=b.revision+1 where b.id=p_book and b.owner_id=auth.uid() and b.revision=p_expected and ((p_archive and b.archived_at is null) or (not p_archive and b.archived_at>now()-interval '720 hours')) returning b.id,b.revision,b.archived_at;
end;$$;
revoke all on function public.botd_set_playbook_archived(uuid,integer,boolean) from public,anon;
grant execute on function public.botd_set_playbook_archived(uuid,integer,boolean) to authenticated;
create function botd_history_private.delete_trash(p_kind text,p_id uuid,p_expected integer) returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); n integer:=0; m integer:=0;
begin
 if actor is null or not public.botd_coach_entitled() or not botd_device_private.session_allowed(true) then raise exception 'Active editor required' using errcode='42501';end if;
 if p_kind='all' and p_id is null and p_expected is null then
   delete from public.botd_plays p where p.owner_id=actor and p.archived_at is not null;get diagnostics n=row_count;
   delete from public.botd_playbooks b where b.owner_id=actor and b.archived_at is not null;get diagnostics m=row_count;
 elsif p_kind='play' and p_id is not null and p_expected>0 then
   delete from public.botd_plays p where p.owner_id=actor and p.id=p_id and p.revision=p_expected and p.archived_at is not null;get diagnostics n=row_count;
 elsif p_kind='playbook' and p_id is not null and p_expected>0 then
   delete from public.botd_playbooks b where b.owner_id=actor and b.id=p_id and b.revision=p_expected and b.archived_at is not null;get diagnostics n=row_count;
 else raise exception 'Invalid permanent deletion request' using errcode='22023';end if;
 return n+m;
end;$$;
revoke all on function botd_history_private.delete_trash(text,uuid,integer) from public,anon;
grant execute on function botd_history_private.delete_trash(text,uuid,integer) to authenticated;
create function public.botd_delete_trash(p_kind text,p_id uuid,p_expected integer) returns integer language sql set search_path='' as $$select botd_history_private.delete_trash(p_kind,p_id,p_expected)$$;
revoke all on function public.botd_delete_trash(text,uuid,integer) from public,anon;
grant execute on function public.botd_delete_trash(text,uuid,integer) to authenticated;
create function botd_history_private.purge_expired_trash() returns integer language plpgsql set search_path='' as $$
declare n integer; m integer;
begin
 delete from public.botd_plays where archived_at<=now()-interval '720 hours';get diagnostics n=row_count;
 delete from public.botd_playbooks where archived_at<=now()-interval '720 hours';get diagnostics m=row_count;
 return n+m;
end;$$;
revoke all on function botd_history_private.purge_expired_trash() from public,anon,authenticated;
