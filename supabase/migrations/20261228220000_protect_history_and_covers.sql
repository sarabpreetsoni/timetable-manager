-- Safe to re-run. Changes no timetable data.

-- The adjustment history is a record of who covered whom: people may read it and add to it,
-- but not rewrite or erase it.
DROP POLICY IF EXISTS "Staff can update adjustment history" ON public.adjustment_history;
DROP POLICY IF EXISTS "Staff can delete adjustment history" ON public.adjustment_history;
REVOKE UPDATE, DELETE ON public.adjustment_history FROM authenticated;

-- The 7-day clean-up still has to delete old rows, so it now runs with its owner's rights.
CREATE OR REPLACE FUNCTION public.prune_adjustment_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.adjustment_history WHERE created_at < now() - interval '7 days';
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.prune_adjustment_history() FROM PUBLIC, anon, authenticated;

-- One teacher can cover only one class in a period, even if two people save at the same time.
-- Deferrable, so swapping two substitutes in one save still works.
ALTER TABLE public.substitutions
  DROP CONSTRAINT IF EXISTS substitutions_one_cover_per_period;
ALTER TABLE public.substitutions
  ADD CONSTRAINT substitutions_one_cover_per_period
  UNIQUE (day, period, sub_teacher_id) DEFERRABLE INITIALLY IMMEDIATE;
