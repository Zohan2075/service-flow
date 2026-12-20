-- Special option for interested people statuses and golden-card flag on people.
-- Run after 022_tasks_rls.sql.

ALTER TABLE public.interested_statuses
  ADD COLUMN IF NOT EXISTS special_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.interested_people
  ADD COLUMN IF NOT EXISTS is_special BOOLEAN NOT NULL DEFAULT false;
