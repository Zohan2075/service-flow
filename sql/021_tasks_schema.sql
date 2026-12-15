-- =============================================================================
-- ServiceFlow — Tasks (Tareas) schema
-- Run after 020_program_gap_before_minute.sql
-- =============================================================================

-- 1. Task lists (Google Tasks-style categories)
CREATE TABLE IF NOT EXISTS public.task_lists (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL DEFAULT '',
  color       TEXT NOT NULL DEFAULT '#2094f3',
  icon        TEXT NOT NULL DEFAULT 'checklist',
  sort_order  INT NOT NULL DEFAULT 0,
  is_default  BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Labels (cross-cutting tags)
CREATE TABLE IF NOT EXISTS public.task_labels (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  color       TEXT NOT NULL DEFAULT '#64748b',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Tasks (subtasks are tasks with parent_id; one level enforced by the app)
CREATE TABLE IF NOT EXISTS public.tasks (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  list_id            UUID NOT NULL REFERENCES public.task_lists(id) ON DELETE CASCADE,
  parent_id          UUID REFERENCES public.tasks(id) ON DELETE CASCADE,
  title              TEXT NOT NULL DEFAULT '',
  notes              TEXT,
  due_date           DATE,
  due_time           TIME,
  completed          BOOLEAN NOT NULL DEFAULT false,
  completed_at       TIMESTAMPTZ,
  starred            BOOLEAN NOT NULL DEFAULT false,
  recurrence         TEXT NOT NULL DEFAULT 'none'
                     CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly')),
  recurrence_spawned BOOLEAN NOT NULL DEFAULT false,
  label_ids          UUID[] NOT NULL DEFAULT '{}'::uuid[],
  sort_order         INT NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_task_lists_user_order
  ON public.task_lists(user_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_task_labels_user
  ON public.task_labels(user_id);

CREATE INDEX IF NOT EXISTS idx_tasks_user_due
  ON public.tasks(user_id, completed, due_date);

CREATE INDEX IF NOT EXISTS idx_tasks_user_list_order
  ON public.tasks(user_id, list_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_tasks_parent
  ON public.tasks(parent_id);

CREATE INDEX IF NOT EXISTS idx_tasks_labels
  ON public.tasks USING GIN(label_ids);
