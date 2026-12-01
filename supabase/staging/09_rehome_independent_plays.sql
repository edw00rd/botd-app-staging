-- Playbooks are containers: retain independent plays in a normal active playbook if no other membership survives.
create function botd_history_private.rehome_orphaned_plays() returns trigger language plpgsql security definer set search_path='' as $$
declare destination uuid;
begin
 if old.archived_at is null or not exists(select 1 from auth.users u where u.id=old.owner_id) then return old;end if;
 perform pg_advisory_xact_lock(hashtextextended(old.owner_id::text,8075));
 if exists(select 1 from public.botd_playbook_entries e join public.botd_plays p on p.id=e.play_id where e.playbook_id=old.id and p.owner_id=old.owner_id and not exists(select 1 from public.botd_playbook_entries other where other.play_id=e.play_id and other.playbook_id<>old.id)) then
   select b.id into destination from public.botd_playbooks b where b.owner_id=old.owner_id and b.archived_at is null and b.name='Unfiled Plays' and b.id<>old.id order by b.created_at,b.id limit 1;
   if destination is null then insert into public.botd_playbooks(owner_id,name,description) values(old.owner_id,'Unfiled Plays','Independent plays retained when their only playbook was deleted.') returning id into destination;end if;
   insert into public.botd_playbook_entries(playbook_id,play_id,sort_order)
   select destination,e.play_id,e.sort_order from public.botd_playbook_entries e join public.botd_plays p on p.id=e.play_id where e.playbook_id=old.id and p.owner_id=old.owner_id and not exists(select 1 from public.botd_playbook_entries other where other.play_id=e.play_id and other.playbook_id<>old.id) on conflict do nothing;
 end if;
 return old;
end;$$;
revoke all on function botd_history_private.rehome_orphaned_plays() from public,anon,authenticated;
create trigger botd_rehome_orphaned_plays before delete on public.botd_playbooks for each row execute function botd_history_private.rehome_orphaned_plays();