-- Staging only: transaction receipts and reversible archive.
create table botd_history_private.save_receipts (
 owner_id uuid not null references auth.users(id) on delete cascade,
 request_id uuid not null,
 request_hash text not null,
 play_id uuid not null,
 revision integer not null,
 committed_version integer not null,
 created_at timestamptz not null default now(),
 primary key(owner_id,request_id)
);
alter table botd_history_private.save_receipts enable row level security;
revoke all on botd_history_private.save_receipts from public,anon,authenticated;

create function botd_history_private.save_once(p_request uuid,p_book uuid,p_play uuid,p_expected integer,p_source uuid,p_title text,p_kind text,p_content jsonb,p_commit boolean)
returns table(play_id uuid,revision integer,committed_version integer) language plpgsql security definer set search_path='' as $$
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
$$;
revoke all on function botd_history_private.save_once(uuid,uuid,uuid,integer,uuid,text,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function botd_history_private.save_once(uuid,uuid,uuid,integer,uuid,text,text,jsonb,boolean) to authenticated;
create function public.botd_save_play_once(p_request uuid,p_book uuid,p_play uuid,p_expected integer,p_source uuid,p_title text,p_kind text,p_content jsonb,p_commit boolean)
returns table(play_id uuid,revision integer,committed_version integer) language sql security invoker set search_path='' as $$
 select * from botd_history_private.save_once(p_request,p_book,p_play,p_expected,p_source,p_title,p_kind,p_content,p_commit)
$$;
revoke all on function public.botd_save_play_once(uuid,uuid,uuid,integer,uuid,text,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.botd_save_play_once(uuid,uuid,uuid,integer,uuid,text,text,jsonb,boolean) to authenticated;

create function public.botd_set_play_archived(p_play uuid,p_expected integer,p_archive boolean)
returns table(play_id uuid,revision integer,committed_version integer,archived_at timestamptz) language plpgsql security invoker set search_path='' as $$
begin
 if auth.uid() is null or not public.botd_coach_entitled() or not botd_device_private.session_allowed(true) then raise exception 'Active editor required' using errcode='42501';end if;
 if p_archive is null or p_expected is null or p_expected<1 then raise exception 'Invalid archive request' using errcode='22023';end if;
 return query update public.botd_plays p set archived_at=case when p_archive then now() else null end,revision=p.revision+1
 where p.id=p_play and p.owner_id=auth.uid() and p.revision=p_expected and ((p_archive and p.archived_at is null) or (not p_archive and p.archived_at is not null))
 returning p.id,p.revision,p.committed_version,p.archived_at;
end;
$$;
revoke all on function public.botd_set_play_archived(uuid,integer,boolean) from public,anon,authenticated;
grant execute on function public.botd_set_play_archived(uuid,integer,boolean) to authenticated;
create index botd_plays_owner_archived_idx on public.botd_plays(owner_id,archived_at desc) where archived_at is not null;
