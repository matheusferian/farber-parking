-- Rollback of 20261166 (TV simply stops showing HERE/READY when the RPC is gone).
drop function if exists public.airvalet_makers_bags_today();
drop function if exists public.airvalet_makers_bags_push(text, date, jsonb);
drop table if exists public.airvalet_makers_bags_key;
drop table if exists public.airvalet_makers_bags;
