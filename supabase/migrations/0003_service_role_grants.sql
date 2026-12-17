-- =====================================================================
-- Table privileges for the API's service role.
-- Newer Supabase projects no longer grant the Data API roles access to
-- tables created in SQL, so the API gets "permission denied for table ...".
-- Only service_role (used by the API server) is granted; anon and
-- authenticated stay locked out, as designed in 0001. Safe to re-run.
-- =====================================================================

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Tables, sequences and functions added by later migrations get the same.
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
