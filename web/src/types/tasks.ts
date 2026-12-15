// ─── Tasks (Tareas) domain types ─────────────────────────────────────────────

export type TaskRecurrence = "none" | "daily" | "weekly" | "monthly";

export interface TaskList {
  id: string;
  name: string;
  color: string;
  icon: string;
  sort_order: number;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface TaskLabel {
  id: string;
  name: string;
  color: string;
  created_at: string;
  updated_at: string;
}

export interface Task {
  id: string;
  list_id: string;
  parent_id: string | null;
  title: string;
  notes: string | null;
  due_date: string | null; // local YYYY-MM-DD
  due_time: string | null; // local HH:MM
  completed: boolean;
  completed_at: string | null;
  starred: boolean;
  recurrence: TaskRecurrence;
  recurrence_spawned: boolean;
  label_ids: string[];
  sort_order: number;
  created_at: string;
  updated_at: string;
}
