-- =============================================================================
-- ServiceFlow — Tasks RLS
-- Run after 021_tasks_schema.sql
-- =============================================================================

ALTER TABLE public.task_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;

-- ── Task lists ───────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "task_lists_select_own" ON public.task_lists;
CREATE POLICY "task_lists_select_own"
  ON public.task_lists FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "task_lists_insert_own" ON public.task_lists;
CREATE POLICY "task_lists_insert_own"
  ON public.task_lists FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "task_lists_update_own" ON public.task_lists;
CREATE POLICY "task_lists_update_own"
  ON public.task_lists FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "task_lists_delete_own" ON public.task_lists;
CREATE POLICY "task_lists_delete_own"
  ON public.task_lists FOR DELETE
  USING (auth.uid() = user_id);

-- ── Task labels ──────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "task_labels_select_own" ON public.task_labels;
CREATE POLICY "task_labels_select_own"
  ON public.task_labels FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "task_labels_insert_own" ON public.task_labels;
CREATE POLICY "task_labels_insert_own"
  ON public.task_labels FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "task_labels_update_own" ON public.task_labels;
CREATE POLICY "task_labels_update_own"
  ON public.task_labels FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "task_labels_delete_own" ON public.task_labels;
CREATE POLICY "task_labels_delete_own"
  ON public.task_labels FOR DELETE
  USING (auth.uid() = user_id);

-- ── Tasks ────────────────────────────────────────────────────────────────────
-- Updates/inserts also require the target list to belong to the same user.
DROP POLICY IF EXISTS "tasks_select_own" ON public.tasks;
CREATE POLICY "tasks_select_own"
  ON public.tasks FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "tasks_insert_own" ON public.tasks;
CREATE POLICY "tasks_insert_own"
  ON public.tasks FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.task_lists l
      WHERE l.id = list_id AND l.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "tasks_update_own" ON public.tasks;
CREATE POLICY "tasks_update_own"
  ON public.tasks FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.task_lists l
      WHERE l.id = list_id AND l.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "tasks_delete_own" ON public.tasks;
CREATE POLICY "tasks_delete_own"
  ON public.tasks FOR DELETE
  USING (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_lists TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_labels TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tasks TO authenticated;
