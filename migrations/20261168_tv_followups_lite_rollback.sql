-- Rollback of 20261168: the TV falls back to airvalet_tv_followups() by itself when this function is missing.
drop function if exists public.airvalet_tv_followups_lite(bigint[]);
