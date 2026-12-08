-- Rollback of 20261169: the iPad / iPhone go back to the full table refresh by themselves when this is missing.
drop function if exists public.get_ops_passengers_active();
