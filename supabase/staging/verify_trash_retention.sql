begin;
do $test$
declare u uuid; b uuid; b2 uuid; src uuid; fork uuid; v uuid; recent uuid; n integer; receipt_id uuid:=gen_random_uuid();
begin
 select id into u from auth.users limit 1;
 if u is null then raise exception 'Test requires a staging user';end if;
 insert into public.botd_playbooks(owner_id,name) values(u,'Trash test temporary') returning id into b;
 insert into public.botd_playbooks(owner_id,name) values(u,'Trash test shared membership') returning id into b2;
 insert into public.botd_plays(owner_id,title,kind,content) values(u,'Trash test source','drill','{"test":"source"}') returning id into src;
 insert into public.botd_plays(owner_id,title,kind,content) values(u,'Trash test fork','drill','{"test":"fork"}') returning id into fork;
 insert into public.botd_plays(owner_id,title,kind,content) values(u,'Trash test recent','play','{}') returning id into recent;
 select id into v from public.botd_play_versions where play_id=src;
 insert into public.botd_play_sources(derived_play_id,source_version_id,contribution) values(fork,v,'Test');
 insert into public.botd_playbook_entries(playbook_id,play_id) values(b,src),(b,fork),(b2,fork);
 update public.botd_plays set archived_at=now()-interval '721 hours',revision=revision+1 where id=src;
 update public.botd_plays set archived_at=now()-interval '719 hours',revision=revision+1 where id=recent;
 update public.botd_playbooks set archived_at=now()-interval '721 hours',revision=revision+1 where id=b;
 n:=botd_history_private.purge_expired_trash();
 if n<2 or exists(select 1 from public.botd_plays where id=src) or exists(select 1 from public.botd_play_versions where play_id=src) or exists(select 1 from public.botd_playbooks where id=b) then raise exception 'Purge failed';end if;
 if not exists(select 1 from public.botd_plays where id=fork and content='{"test":"fork"}') or not exists(select 1 from public.botd_play_sources where derived_play_id=fork and source_version_id=v and source_live_version_id is null and source_title='Trash test source' and source_version_number=1) then raise exception 'Fork or attribution damaged';end if;
 if not exists(select 1 from public.botd_playbook_entries where playbook_id=b2 and play_id=fork) or not exists(select 1 from public.botd_plays where id=recent) then raise exception 'Unexpired play or other book membership lost';end if;
 begin
  insert into public.botd_plays(id,owner_id,title,kind,content) values(src,u,'Replay','play','{}');
  raise exception 'Purged identity reused';
 exception when sqlstate '55000' then null; end;
 begin
  perform public.botd_delete_trash('play',recent,2);
  raise exception 'Unauthenticated manual purge succeeded';
 exception when insufficient_privilege then null;end;
end $test$;
rollback;