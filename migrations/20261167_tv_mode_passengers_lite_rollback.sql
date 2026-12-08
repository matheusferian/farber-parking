-- Rollback of 20261167: the TV falls back to get_tv_mode_passengers() by itself when this function is missing.
drop function if exists public.get_tv_mode_passengers_lite();
