\t on
insert into public.passengers values (5,'PENDING','+15550005'),(6,'PENDING','+15550006');
insert into public.airvalet_sms_enrollments (passenger_id) values (5),(6);
update public.airvalet_pass_links set revoked_at = now(), revoke_reason = 'test_reset' where passenger_id = 1 and revoked_at is null;
select public.airvalet_pass_mint(1) as b \gset
select public.airvalet_pass_mint(1) as c \gset
select public.t_eq('T1 two active links', public.t_active(1), 2);
select public.t_eq('T1 old link still opens', public.t_state(:'b'), 'ok');
select public.t_eq('T1 new link opens', public.t_state(:'c'), 'ok');
select public.airvalet_pass_mint(1) as d \gset
select public.t_eq('T2 three active', public.t_active(1), 3);
select public.airvalet_pass_mint(1) as e \gset
select public.t_eq('T2 4th mint: still 3 active', public.t_active(1), 3);
select public.t_eq('T2 oldest (b) revoked', public.t_state(:'b'), 'expired');
select public.t_eq('T2 oldest reason', (select revoke_reason from public.airvalet_pass_links where token_hash = extensions.digest(:'b','sha256')), 'rotated');
select public.t_eq('T2 c still opens', public.t_state(:'c'), 'ok');
select public.t_eq('T2 d still opens', public.t_state(:'d'), 'ok');
select public.t_eq('T2 e opens', public.t_state(:'e'), 'ok');
-- T3 restore after a failed send: the 5th mint pushes c out, the send fails → e5 revoked, c back
begin;
select public.airvalet_pass_mint(1) as f \gset
select public.t_eq('T3 c pushed out by 5th mint', public.t_state(:'c'), 'expired');
commit;
select public.t_eq('T3 restore returns true', public.airvalet_pass_restore_after_failed_send(1, :'f'), true);
select public.t_eq('T3 failed-send link dead', public.t_state(:'f'), 'expired');
select public.t_eq('T3 failed-send reason', (select revoke_reason from public.airvalet_pass_links where token_hash = extensions.digest(:'f','sha256')), 'send_failed');
select public.t_eq('T3 c is back', public.t_state(:'c'), 'ok');
select public.t_eq('T3 still 3 active', public.t_active(1), 3);
-- restore when nothing was pushed out (guest had < 3): new link dies, returns false
select public.airvalet_pass_mint(2) as p2a \gset
select public.airvalet_pass_mint(2) as p2b \gset
select public.t_eq('T3b restore without eviction → false', public.airvalet_pass_restore_after_failed_send(2, :'p2b'), false);
select public.t_eq('T3b p2a untouched', public.t_state(:'p2a'), 'ok');
select public.t_eq('T3b p2b dead', public.t_state(:'p2b'), 'expired');
-- T4 DELIVERED → every active link gets 7 days; still open; reopen → no expiry
update public.passengers set status = 'DELIVERED' where id = 1;
select public.t_eq('T4 all 3 active have expiry ~7d', (select count(*)::int from public.airvalet_pass_links where passenger_id = 1 and revoked_at is null and expires_at between now() + interval '6 days 23 hours' and now() + interval '7 days 1 minute'), 3);
select public.t_eq('T4 delivered links still open (c)', public.t_state(:'c'), 'ok');
select public.t_eq('T4 delivered links still open (e)', public.t_state(:'e'), 'ok');
select public.airvalet_pass_mint(1) as g \gset
select public.t_eq('T4 mint while DELIVERED: 7-day expiry, cap 3', (select count(*)::int from public.airvalet_pass_links where passenger_id = 1 and revoked_at is null and expires_at is not null), 3);
update public.airvalet_pass_links set expires_at = now() - interval '1 second' where passenger_id = 1 and revoked_at is null;
select public.t_eq('T4 after 7 days: c expired', public.t_state(:'c'), 'expired');
select public.t_eq('T4 after 7 days: g expired', public.t_state(:'g'), 'expired');
update public.passengers set status = 'PENDING' where id = 1;
select public.t_eq('T4 reopened after expiry: expired links stay expired (critic P3-2)', (select count(*)::int from public.airvalet_pass_links where passenger_id = 1 and revoked_at is null and expires_at is null), 0);
select public.t_eq('T4 reopened after expiry: g still dead', public.t_state(:'g'), 'expired');
-- reopen while the 7 days still run → every active link back to no expiry
update public.passengers set status = 'DELIVERED' where id = 2;
update public.passengers set status = 'PENDING' where id = 2;
select public.t_eq('T4 reopened in time: expiry cleared', (select count(*)::int from public.airvalet_pass_links where passenger_id = 2 and revoked_at is null and expires_at is null), public.t_active(2));
select public.t_eq('T4 reopened in time: p2a opens', public.t_state(:'p2a'), 'ok');
-- T5 staff revoke kills ALL; not allowed without an ops role
select public.airvalet_pass_mint(3) as s1 \gset
select public.airvalet_pass_mint(3) as s2 \gset
select public.airvalet_pass_mint(3) as s3 \gset
select public.t_eq('T5 three active before revoke', public.t_active(3), 3);
do $$ begin perform public.airvalet_pass_revoke(3); raise exception 'should have failed'; exception when insufficient_privilege then null; end $$;
select set_config('test.role', 'IPAD_OPS', false), set_config('test.uid', '00000000-0000-0000-0000-000000000001', false) \g /dev/null
select public.t_eq('T5 staff revoke count', public.airvalet_pass_revoke(3), 3);
select set_config('test.role', '', false) \g /dev/null
select public.t_eq('T5 none active', public.t_active(3), 0);
select public.t_eq('T5 s1 dead', public.t_state(:'s1'), 'expired');
select public.t_eq('T5 s3 dead', public.t_state(:'s3'), 'expired');
select public.t_eq('T5 reason staff on all', (select count(*)::int from public.airvalet_pass_links where passenger_id = 3 and revoke_reason = 'staff'), 3);
-- T6 archived / phone change revoke all
select public.airvalet_pass_mint(4) as q1 \gset
select public.airvalet_pass_mint(4) as q2 \gset
update public.passengers set phone = '+15559999' where id = 4;
select public.t_eq('T6 phone change kills all', public.t_active(4), 0);
select public.airvalet_pass_mint(4) as q3 \gset
select public.airvalet_pass_mint(4) as q4 \gset
update public.passengers set status = 'ARCHIVED' where id = 4;
select public.t_eq('T6 archived kills all', public.t_active(4), 0);
select public.t_eq('T6 archived: no new link', public.airvalet_pass_mint(4), null::text);
-- T7 rate limiter unchanged: valid opens count only the client bucket; wrong tokens count failures
delete from public.airvalet_pass_rate;
select public.t_state_c(:'p2a','test-client') \g /dev/null
select public.t_state_c(:'p2a','test-client') \g /dev/null
select public.t_eq('T7 valid opens: 2 client hits', (select sum(hits)::int from public.airvalet_pass_rate where bucket = 'c:test-client'), 2);
select public.t_eq('T7 valid opens: 0 failure hits', (select count(*)::int from public.airvalet_pass_rate where bucket like 'f:%'), 0);
select public.t_state_c(:'b','test-client') \g /dev/null
select public.t_eq('T7 revoked link counts as a failure', (select hits from public.airvalet_pass_rate where bucket = 'f:test-client'), 1);
-- index swap
select public.t_eq('T8 one_active index gone', (select count(*)::int from pg_indexes where indexname = 'airvalet_pass_links_one_active'), 0);
select public.t_eq('T8 active index present', (select count(*)::int from pg_indexes where indexname = 'airvalet_pass_links_active_by_passenger'), 1);
select public.t_eq('T8 mint ACL unchanged', (select proacl::text from pg_proc where proname = 'airvalet_pass_mint'), '{postgres=X/postgres,service_role=X/postgres}');
-- T9 view airvalet_sms_pass_status: ONE row per passenger; an unopened new link never hides an opened old one
insert into public.passengers values (7,'PENDING','+15550007'); insert into public.airvalet_sms_enrollments (passenger_id) values (7);
select public.airvalet_pass_mint(7) as v1 \gset
update public.airvalet_pass_links set first_opened_at = now() - interval '1 hour', last_opened_at = now() - interval '10 minutes', open_count = 4
 where token_hash = extensions.digest(:'v1', 'sha256');
select public.airvalet_pass_mint(7) as v2 \gset
select public.t_eq('T9 one row for 2 active links', (select count(*)::int from public.airvalet_sms_pass_status where passenger_id = 7), 1);
select public.t_eq('T9 opened = true', (select opened from public.airvalet_sms_pass_status where passenger_id = 7), true);
select public.t_eq('T9 first_opened_at from the old link', (select first_opened_at is not null from public.airvalet_sms_pass_status where passenger_id = 7), true);
select public.t_eq('T9 open_count summed', (select open_count from public.airvalet_sms_pass_status where passenger_id = 7), 4);
select public.t_eq('T9 link_count', (select link_count from public.airvalet_sms_pass_status where passenger_id = 7), 2);
select public.t_eq('T9 created_at = newest link', (select created_at from public.airvalet_sms_pass_status where passenger_id = 7),
  (select max(created_at) from public.airvalet_pass_links where passenger_id = 7 and revoked_at is null));
select public.t_eq('T9 active, no expiry', (select active and expires_at is null from public.airvalet_sms_pass_status where passenger_id = 7), true);
select public.t_eq('T9 still one row per passenger overall', (select count(*) = count(distinct passenger_id) from public.airvalet_sms_pass_status), true);
select public.t_eq('T9 columns (app compatible + 2 new)', (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_name = 'airvalet_sms_pass_status'),
  'passenger_id,created_at,expires_at,first_opened_at,last_opened_at,open_count,active,opened,link_count');
-- T10 the 4th mint never pushes out the link the guest opened (critic P3-3): v1 opened (oldest), v2/v3 unopened
select public.airvalet_pass_mint(7) as v3 \gset
select public.airvalet_pass_mint(7) as v4 \gset
select public.t_eq('T10 3 active', public.t_active(7), 3);
select public.t_eq('T10 opened oldest v1 kept', public.t_state(:'v1'), 'ok');
select public.t_eq('T10 oldest unopened v2 pushed out', public.t_state(:'v2'), 'expired');
select public.t_eq('T10 v3 kept', public.t_state(:'v3'), 'ok');
select public.t_eq('T10 new v4 kept', public.t_state(:'v4'), 'ok');
-- restore still finds what this mint pushed out
select public.airvalet_pass_mint(7) as v5 \gset
select public.t_eq('T10 v5 pushed out v3', public.t_state(:'v3'), 'expired');
select public.t_eq('T10 restore after failed send', public.airvalet_pass_restore_after_failed_send(7, :'v5'), true);
select public.t_eq('T10 v3 back', public.t_state(:'v3'), 'ok');
select public.t_eq('T10 v1 still kept', public.t_state(:'v1'), 'ok');
