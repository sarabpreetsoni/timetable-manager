-- Security hardening. Safe to re-run.

-- Never auto-promote a new account. Add the first admin by hand (see README).
DROP TRIGGER IF EXISTS bootstrap_first_admin_on_signup ON auth.users;
DROP FUNCTION IF EXISTS public.bootstrap_first_admin();

-- Signed-out visitors need no table access at all (row rules already hide every row).
REVOKE ALL ON public.teachers, public.schedule_slots, public.leaves, public.substitutions,
  public.adjustment_history, public.user_roles FROM anon;

-- Row rules don't cover TRUNCATE, TRIGGER or REFERENCES; signed-in users never need them.
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.teachers, public.schedule_slots, public.leaves,
  public.substitutions, public.adjustment_history, public.user_roles FROM authenticated;

-- Role-check helpers are for row rules only, not for anyone to call over the API.
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.can_edit_timetable(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_edit_timetable(uuid) TO authenticated;
