-- AT-002: phone sessions are always playback-only, including previously issued leases.
update botd_device_private.sessions set editing=false where category='phone' and editing;
alter table botd_device_private.sessions add constraint botd_phone_never_edits check(category<>'phone' or not editing);
CREATE OR REPLACE FUNCTION public.botd_device_session(p_owner uuid, p_session uuid, p_category text, p_action text, p_target text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare current_row botd_device_private.sessions%rowtype; now_at timestamptz:=clock_timestamp(); target_category text; result jsonb; blocked boolean:=false; reason text; editor text; device_rows jsonb;
begin
 if p_owner is null or p_session is null or p_category not in ('computer','tablet','phone') or p_action not in ('status','transfer','edit','release','revoke') then raise exception 'Invalid device operation'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,7721));
 update botd_device_private.sessions set editing=false where owner_id=p_owner and expires_at<=now_at and editing;
 select * into current_row from botd_device_private.sessions where owner_id=p_owner and session_id=p_session;
 target_category:=case when p_category='phone' or current_row.category='phone' then 'phone' else coalesce(current_row.category,p_category) end;
 if target_category='phone' then update botd_device_private.sessions set category='phone',editing=false where owner_id=p_owner and session_id=p_session;end if;
 if p_action='release' then
   update botd_device_private.sessions set revoked=true,editing=false,expires_at=now_at where owner_id=p_owner and session_id=p_session;
   return jsonb_build_object('active',false,'editing',false,'category',target_category,'reason','signed_out','devices','[]'::jsonb);
 end if;
 if p_action='transfer' then
   update botd_device_private.sessions set revoked=true,editing=false,expires_at=now_at where owner_id=p_owner and category=target_category and session_id<>p_session and not revoked;
 elsif current_row.revoked then blocked:=true;reason:='session_transferred';
 elsif exists(select 1 from botd_device_private.sessions where owner_id=p_owner and category=target_category and session_id<>p_session and not revoked and expires_at>now_at) then blocked:=true;reason:='duplicate_device';
 end if;
 if not blocked then
   insert into botd_device_private.sessions(owner_id,session_id,category,expires_at,editing,revoked)
   values(p_owner,p_session,target_category,now_at+interval '10 minutes',false,false)
   on conflict(owner_id,session_id) do update set expires_at=excluded.expires_at,revoked=false;
   if p_action='revoke' and target_category<>'phone' and p_target in ('computer','tablet','phone') and p_target<>target_category then
     update botd_device_private.sessions set revoked=true,editing=false,expires_at=now_at where owner_id=p_owner and category=p_target and not revoked;
   end if;
   if p_action='edit' and target_category<>'phone' then update botd_device_private.sessions set editing=false where owner_id=p_owner and session_id<>p_session and editing; end if;
   if target_category<>'phone' and not exists(select 1 from botd_device_private.sessions where owner_id=p_owner and editing and not revoked and expires_at>now_at) then
     update botd_device_private.sessions set editing=true where owner_id=p_owner and session_id=p_session;
   end if;
 end if;
 select category into editor from botd_device_private.sessions where owner_id=p_owner and editing and not revoked and expires_at>now_at limit 1;
 select coalesce(jsonb_agg(jsonb_build_object('category',category,'current',session_id=p_session,'editing',editing,'expiresAt',expires_at) order by category),'[]'::jsonb) into device_rows from botd_device_private.sessions where owner_id=p_owner and not revoked and expires_at>now_at;
 return jsonb_build_object('active',not blocked,'editing',not blocked and exists(select 1 from botd_device_private.sessions where owner_id=p_owner and session_id=p_session and editing and not revoked and expires_at>now_at),'category',target_category,'reason',reason,'editorCategory',editor,'devices',device_rows);
end;
$function$
;
CREATE OR REPLACE FUNCTION botd_device_private.session_allowed(p_edit boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare owner uuid:=auth.uid(); sid text:=auth.jwt()->>'session_id';
begin
 if owner is null or sid is null then return false;end if;
 perform pg_advisory_xact_lock_shared(hashtextextended(owner::text,7721));
 return exists(select 1 from botd_device_private.sessions s where s.owner_id=owner and s.session_id::text=sid and not s.revoked and s.expires_at>clock_timestamp() and (not p_edit or (s.editing and s.category<>'phone')));
end;
$function$
;
