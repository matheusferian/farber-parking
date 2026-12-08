-- Owner 2026-12-08 ("deixar a TV o mais leve possível"): airvalet_tv_followups() sends every Follow-Up photo
-- (~100 KB each) every 2 minutes even when nothing changed (~6 MB/hour with 2 photos). This one answers the
-- list without images when p_ids is null, and only the images of p_ids otherwise, so the TV downloads a photo
-- once, when it is new. Same rows and same access rule as airvalet_tv_followups(), which stays as it is.
create or replace function public.airvalet_tv_followups_lite(p_ids bigint[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if auth.uid() is null or public.current_user_role() is null
     or not (public.current_user_role() = any (array['ADMIN','IPAD_OPS','IPHONE_OPS','MANAGER','TV_ONLY']::public.account_role[])) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('passenger_id', f.passenger_id, 'note', f.note, 'detail', f.detail, 'at', f.created_at,
                                        'has_image', f.image_b64 is not null,
                                        'image_b64', case when p_ids is not null then f.image_b64 end) order by f.created_at)
      from public.airvalet_tv_followup f join public.passengers p on p.id = f.passenger_id
     where p.status in ('PENDING', 'NO DATE')
       and (p_ids is null or f.passenger_id = any (p_ids))), '[]'::jsonb);
end $fn$;
revoke all on function public.airvalet_tv_followups_lite(bigint[]) from public, anon;
grant execute on function public.airvalet_tv_followups_lite(bigint[]) to authenticated, service_role;
