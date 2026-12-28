-- Access model: only users with an admin or staff row in user_roles can read or write timetable data.
-- Safe to re-run (everything is IF NOT EXISTS / OR REPLACE / DROP IF EXISTS).

DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('admin', 'staff');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.user_roles (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT user_roles_user_id_role_key UNIQUE (user_id, role)
);
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$function$;

CREATE OR REPLACE FUNCTION public.can_edit_timetable(_user_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role IN ('admin', 'staff'))
$function$;

-- The first account ever created becomes admin; later sign-ups get no role until an admin grants one.
CREATE OR REPLACE FUNCTION public.bootstrap_first_admin()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles) THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'admin');
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS bootstrap_first_admin_on_signup ON auth.users;
CREATE TRIGGER bootstrap_first_admin_on_signup AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.bootstrap_first_admin();

-- Remove every older policy the repo migrations created.
DROP POLICY IF EXISTS "Anyone can manage adjustment history" ON public.adjustment_history;
DROP POLICY IF EXISTS "Admin can delete leaves" ON public.leaves;
DROP POLICY IF EXISTS "Admin can delete schedule slots" ON public.schedule_slots;
DROP POLICY IF EXISTS "Admin can delete substitutions" ON public.substitutions;
DROP POLICY IF EXISTS "Admin can delete teachers" ON public.teachers;
DROP POLICY IF EXISTS "Admin can insert adjustment history" ON public.adjustment_history;
DROP POLICY IF EXISTS "Admin can insert leaves" ON public.leaves;
DROP POLICY IF EXISTS "Admin can insert schedule slots" ON public.schedule_slots;
DROP POLICY IF EXISTS "Admin can insert substitutions" ON public.substitutions;
DROP POLICY IF EXISTS "Admin can insert teachers" ON public.teachers;
DROP POLICY IF EXISTS "Admin can update leaves" ON public.leaves;
DROP POLICY IF EXISTS "Admin can update schedule slots" ON public.schedule_slots;
DROP POLICY IF EXISTS "Admin can update substitutions" ON public.substitutions;
DROP POLICY IF EXISTS "Admin can update teachers" ON public.teachers;
DROP POLICY IF EXISTS "Anyone can manage leaves" ON public.leaves;
DROP POLICY IF EXISTS "Anyone can manage schedule slots" ON public.schedule_slots;
DROP POLICY IF EXISTS "Anyone can manage substitutions" ON public.substitutions;
DROP POLICY IF EXISTS "Anyone can manage teachers" ON public.teachers;
DROP POLICY IF EXISTS "Anyone can view adjustment history" ON public.adjustment_history;
DROP POLICY IF EXISTS "Anyone can view leaves" ON public.leaves;
DROP POLICY IF EXISTS "Anyone can view schedule slots" ON public.schedule_slots;
DROP POLICY IF EXISTS "Anyone can view substitutions" ON public.substitutions;
DROP POLICY IF EXISTS "Anyone can view teachers" ON public.teachers;
DROP POLICY IF EXISTS "Authenticated can delete leaves" ON public.leaves;
DROP POLICY IF EXISTS "Authenticated can delete schedule slots" ON public.schedule_slots;
DROP POLICY IF EXISTS "Authenticated can delete substitutions" ON public.substitutions;
DROP POLICY IF EXISTS "Authenticated can delete teachers" ON public.teachers;
DROP POLICY IF EXISTS "Authenticated can insert leaves" ON public.leaves;
DROP POLICY IF EXISTS "Authenticated can insert schedule slots" ON public.schedule_slots;
DROP POLICY IF EXISTS "Authenticated can insert substitutions" ON public.substitutions;
DROP POLICY IF EXISTS "Authenticated can insert teachers" ON public.teachers;
DROP POLICY IF EXISTS "Authenticated can update leaves" ON public.leaves;
DROP POLICY IF EXISTS "Authenticated can update schedule slots" ON public.schedule_slots;
DROP POLICY IF EXISTS "Authenticated can update substitutions" ON public.substitutions;
DROP POLICY IF EXISTS "Authenticated can update teachers" ON public.teachers;

-- Staff-only policies.
DROP POLICY IF EXISTS "Staff can view adjustment history" ON public.adjustment_history;
CREATE POLICY "Staff can view adjustment history" ON public.adjustment_history FOR SELECT TO authenticated USING (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can insert adjustment history" ON public.adjustment_history;
CREATE POLICY "Staff can insert adjustment history" ON public.adjustment_history FOR INSERT TO authenticated WITH CHECK (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can update adjustment history" ON public.adjustment_history;
CREATE POLICY "Staff can update adjustment history" ON public.adjustment_history FOR UPDATE TO authenticated USING (public.can_edit_timetable(auth.uid())) WITH CHECK (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can delete adjustment history" ON public.adjustment_history;
CREATE POLICY "Staff can delete adjustment history" ON public.adjustment_history FOR DELETE TO authenticated USING (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can view leaves" ON public.leaves;
CREATE POLICY "Staff can view leaves" ON public.leaves FOR SELECT TO authenticated USING (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can insert leaves" ON public.leaves;
CREATE POLICY "Staff can insert leaves" ON public.leaves FOR INSERT TO authenticated WITH CHECK (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can update leaves" ON public.leaves;
CREATE POLICY "Staff can update leaves" ON public.leaves FOR UPDATE TO authenticated USING (public.can_edit_timetable(auth.uid())) WITH CHECK (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can delete leaves" ON public.leaves;
CREATE POLICY "Staff can delete leaves" ON public.leaves FOR DELETE TO authenticated USING (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can view schedule slots" ON public.schedule_slots;
CREATE POLICY "Staff can view schedule slots" ON public.schedule_slots FOR SELECT TO authenticated USING (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can insert schedule slots" ON public.schedule_slots;
CREATE POLICY "Staff can insert schedule slots" ON public.schedule_slots FOR INSERT TO authenticated WITH CHECK (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can update schedule slots" ON public.schedule_slots;
CREATE POLICY "Staff can update schedule slots" ON public.schedule_slots FOR UPDATE TO authenticated USING (public.can_edit_timetable(auth.uid())) WITH CHECK (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can delete schedule slots" ON public.schedule_slots;
CREATE POLICY "Staff can delete schedule slots" ON public.schedule_slots FOR DELETE TO authenticated USING (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can view substitutions" ON public.substitutions;
CREATE POLICY "Staff can view substitutions" ON public.substitutions FOR SELECT TO authenticated USING (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can insert substitutions" ON public.substitutions;
CREATE POLICY "Staff can insert substitutions" ON public.substitutions FOR INSERT TO authenticated WITH CHECK (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can update substitutions" ON public.substitutions;
CREATE POLICY "Staff can update substitutions" ON public.substitutions FOR UPDATE TO authenticated USING (public.can_edit_timetable(auth.uid())) WITH CHECK (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can delete substitutions" ON public.substitutions;
CREATE POLICY "Staff can delete substitutions" ON public.substitutions FOR DELETE TO authenticated USING (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can view teachers" ON public.teachers;
CREATE POLICY "Staff can view teachers" ON public.teachers FOR SELECT TO authenticated USING (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can insert teachers" ON public.teachers;
CREATE POLICY "Staff can insert teachers" ON public.teachers FOR INSERT TO authenticated WITH CHECK (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can update teachers" ON public.teachers;
CREATE POLICY "Staff can update teachers" ON public.teachers FOR UPDATE TO authenticated USING (public.can_edit_timetable(auth.uid())) WITH CHECK (public.can_edit_timetable(auth.uid()));
DROP POLICY IF EXISTS "Staff can delete teachers" ON public.teachers;
CREATE POLICY "Staff can delete teachers" ON public.teachers FOR DELETE TO authenticated USING (public.can_edit_timetable(auth.uid()));

-- Role management: users see their own roles; only admins can grant, change or remove roles.
DROP POLICY IF EXISTS "Users can view their own roles" ON public.user_roles;
CREATE POLICY "Users can view their own roles" ON public.user_roles FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Admins can insert roles" ON public.user_roles;
CREATE POLICY "Admins can insert roles" ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Admins can update roles" ON public.user_roles;
CREATE POLICY "Admins can update roles" ON public.user_roles FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Admins can delete roles" ON public.user_roles;
CREATE POLICY "Admins can delete roles" ON public.user_roles FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
