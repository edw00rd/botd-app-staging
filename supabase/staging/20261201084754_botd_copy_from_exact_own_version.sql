create function botd_history_private.copy_own_version(p_version uuid,p_book uuid,p_title text,p_kind text,p_content jsonb)
returns table(play_id uuid,revision integer,committed_version integer) language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); new_id uuid;
begin
 if actor is null or not public.botd_coach_entitled() or not botd_device_private.session_allowed(true) then raise exception 'Active editor required' using errcode='42501';end if;
 if not exists(select 1 from public.botd_play_versions v join public.botd_plays p on p.id=v.play_id where v.id=p_version and p.owner_id=actor) then raise exception 'Source version unavailable' using errcode='42501';end if;
 if not exists(select 1 from public.botd_playbooks where id=p_book and owner_id=actor and archived_at is null) then raise exception 'Destination unavailable' using errcode='42501';end if;
 insert into public.botd_plays(owner_id,title,kind,content) values(actor,p_title,p_kind,p_content) returning id into new_id;
 insert into public.botd_playbook_entries(playbook_id,play_id) values(p_book,new_id);
 insert into public.botd_play_sources(derived_play_id,source_version_id,contribution) values(new_id,p_version,'Derived from selected immutable source version; may include draft edits');
 return query select p.id,p.revision,p.committed_version from public.botd_plays p where p.id=new_id;
end;
$$;
revoke all on function botd_history_private.copy_own_version(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function botd_history_private.copy_own_version(uuid,uuid,text,text,jsonb) to authenticated;
create function public.botd_copy_own_version(p_version uuid,p_book uuid,p_title text,p_kind text,p_content jsonb)
returns table(play_id uuid,revision integer,committed_version integer) language sql security invoker set search_path='' as $$
 select * from botd_history_private.copy_own_version(p_version,p_book,p_title,p_kind,p_content)
$$;
revoke all on function public.botd_copy_own_version(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.botd_copy_own_version(uuid,uuid,text,text,jsonb) to authenticated;
