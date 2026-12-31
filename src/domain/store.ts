import { getLogicalDay, isValidDayString } from './dates.ts';
import { isLogActive } from './schedule.ts';
import type {
  Goal,
  GoalStatus,
  Milestone,
  Task,
  TaskLog,
  TasksStore,
  TaskType,
  TodoItem,
} from './types.ts';

export function getStoreStorageKey(username: string): string {
  const normalized = String(username || 'local').trim().toLowerCase();
  return `spaced:tasks:${normalized}:store`;
}

export function getLegacyTrackerStorageKey(username: string): string {
  const normalized = String(username || 'local').trim().toLowerCase();
  return `spaced:tracker:${normalized}:store`;
}

export function createEmptyStore(): TasksStore {
  return {
    version: 1,
    goals: [],
    milestones: [],
    tasks: [],
    logs: [],
    todos: [],
    lastSyncedAt: null,
  };
}

function parseStoreJson(raw: string | null): TasksStore | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<TasksStore>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      version: 1,
      goals: Array.isArray(parsed.goals) ? parsed.goals : [],
      milestones: Array.isArray(parsed.milestones) ? parsed.milestones : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      todos: Array.isArray(parsed.todos) ? parsed.todos : [],
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
    };
  } catch {
    return null;
  }
}

export function loadTasksStore(username: string): TasksStore {
  try {
    const key = getStoreStorageKey(username);
    const current = parseStoreJson(localStorage.getItem(key));
    if (current) return current;

    // Non-destructive migration from Phase 1 spaced:tracker:{username}:store key
    const legacyKey = getLegacyTrackerStorageKey(username);
    const legacy = parseStoreJson(localStorage.getItem(legacyKey));
    if (legacy) {
      saveTasksStore(username, legacy);
      return legacy;
    }

    return createEmptyStore();
  } catch {
    return createEmptyStore();
  }
}

export function saveTasksStore(username: string, store: TasksStore): void {
  try {
    localStorage.setItem(getStoreStorageKey(username), JSON.stringify(store));
  } catch {
    // Storage quota or restricted mode; keep in-memory state responsive.
  }
}

export function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export interface GoalInput {
  title: string;
  deadline: string;
  outcome?: string | null;
  dailyMinutes?: number | null;
  description?: string | null;
}

export function validateGoalInput(input: GoalInput): string | null {
  if (!input.title.trim()) return 'Title required';
  if (!isValidDayString(input.deadline)) return 'Deadline must be DD/MM/YYYY';
  return null;
}

export function addGoal(
  store: TasksStore,
  input: GoalInput,
  now: Date = new Date()
): { store: TasksStore; goal: Goal } {
  const ts = now.toISOString();
  const goal: Goal = {
    id: makeId('goal'),
    title: input.title.trim(),
    deadline: input.deadline.trim(),
    status: 'active',
    outcome: input.outcome !== undefined ? input.outcome : null,
    dailyMinutes: input.dailyMinutes !== undefined ? input.dailyMinutes : null,
    description: input.description !== undefined ? input.description : null,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
  };
  return {
    goal,
    store: {
      ...store,
      goals: [...store.goals, goal],
    },
  };
}

export function updateGoal(
  store: TasksStore,
  goalId: string,
  patch: Partial<
    Pick<Goal, 'title' | 'deadline' | 'status' | 'deletedAt' | 'outcome' | 'dailyMinutes' | 'description'>
  >,
  now: Date = new Date()
): TasksStore {
  const ts = now.toISOString();
  return {
    ...store,
    goals: store.goals.map((g) =>
      g.id === goalId
        ? {
            ...g,
            ...patch,
            title: patch.title !== undefined ? patch.title.trim() : g.title,
            updatedAt: ts,
          }
        : g
    ),
  };
}

export function setGoalStatus(
  store: TasksStore,
  goalId: string,
  status: GoalStatus,
  now: Date = new Date()
): TasksStore {
  return updateGoal(store, goalId, { status }, now);
}

export function softDeleteGoal(
  store: TasksStore,
  goalId: string,
  now: Date = new Date()
): { store: TasksStore; snapshot: TasksStore } {
  const ts = now.toISOString();
  const snapshot = store;
  const next: TasksStore = {
    ...store,
    goals: store.goals.map((g) =>
      g.id === goalId ? { ...g, deletedAt: ts, updatedAt: ts } : g
    ),
    milestones: store.milestones.map((m) =>
      m.goalId === goalId && m.deletedAt === null ? { ...m, deletedAt: ts, updatedAt: ts } : m
    ),
    tasks: store.tasks.map((t) =>
      t.goalId === goalId && t.deletedAt === null ? { ...t, deletedAt: ts, updatedAt: ts } : t
    ),
  };
  return { store: next, snapshot };
}

export function addMilestone(
  store: TasksStore,
  goalId: string,
  title: string,
  now: Date = new Date()
): { store: TasksStore; milestone: Milestone } {
  const ts = now.toISOString();
  const existingOrders = store.milestones
    .filter((m) => m.goalId === goalId && m.deletedAt === null)
    .map((m) => m.order);
  const nextOrder = existingOrders.length > 0 ? Math.max(...existingOrders) + 1 : 1;
  const milestone: Milestone = {
    id: makeId('ms'),
    goalId,
    title: title.trim(),
    order: nextOrder,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
  };
  return {
    milestone,
    store: {
      ...store,
      milestones: [...store.milestones, milestone],
    },
  };
}

export function updateMilestone(
  store: TasksStore,
  milestoneId: string,
  patch: Partial<Pick<Milestone, 'title' | 'order' | 'deletedAt'>>,
  now: Date = new Date()
): TasksStore {
  const ts = now.toISOString();
  return {
    ...store,
    milestones: store.milestones.map((m) =>
      m.id === milestoneId
        ? {
            ...m,
            ...patch,
            title: patch.title !== undefined ? patch.title.trim() : m.title,
            updatedAt: ts,
          }
        : m
    ),
  };
}

export function moveMilestoneOrder(
  store: TasksStore,
  goalId: string,
  milestoneId: string,
  direction: 'up' | 'down',
  now: Date = new Date()
): TasksStore {
  const list = store.milestones
    .filter((m) => m.goalId === goalId && m.deletedAt === null)
    .slice()
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));

  const idx = list.findIndex((m) => m.id === milestoneId);
  if (idx === -1) return store;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= list.length) return store;

  const swapped = list.slice();
  const [moved] = swapped.splice(idx, 1);
  swapped.splice(targetIdx, 0, moved);

  const ts = now.toISOString();
  const orderMap = new Map<string, number>();
  swapped.forEach((m, i) => orderMap.set(m.id, i + 1));

  return {
    ...store,
    milestones: store.milestones.map((m) => {
      const nextOrder = orderMap.get(m.id);
      if (nextOrder !== undefined && nextOrder !== m.order) {
        return { ...m, order: nextOrder, updatedAt: ts };
      }
      return m;
    }),
  };
}

export function softDeleteMilestone(
  store: TasksStore,
  milestoneId: string,
  now: Date = new Date()
): { store: TasksStore; snapshot: TasksStore } {
  const ts = now.toISOString();
  const snapshot = store;
  const next: TasksStore = {
    ...store,
    milestones: store.milestones.map((m) =>
      m.id === milestoneId ? { ...m, deletedAt: ts, updatedAt: ts } : m
    ),
    tasks: store.tasks.map((t) =>
      t.milestoneId === milestoneId && t.deletedAt === null
        ? { ...t, milestoneId: null, updatedAt: ts }
        : t
    ),
  };
  return { store: next, snapshot };
}

export interface TaskInput {
  goalId: string;
  milestoneId: string | null;
  title: string;
  type: TaskType;
  minutes: number;
  startDate: string;
  endDate: string | null;
  timesPerWeek: number | null;
}

export function validateTaskInput(input: TaskInput): string | null {
  if (!input.title.trim()) return 'Title required';
  if (!Number.isFinite(input.minutes) || input.minutes < 1 || input.minutes > 600) {
    return 'Minutes must be 1–600';
  }
  if (!isValidDayString(input.startDate)) {
    return input.type === 'once'
      ? 'Scheduled date must be DD/MM/YYYY'
      : 'Start date must be DD/MM/YYYY';
  }
  if (input.type === 'weekly') {
    const t = input.timesPerWeek;
    if (!Number.isInteger(t) || t === null || t < 1 || t > 6) {
      return 'Weekly target 1–6';
    }
  }
  if (input.type !== 'once' && input.endDate !== null && input.endDate !== '') {
    if (!isValidDayString(input.endDate)) return 'End date must be DD/MM/YYYY';
    if (input.endDate < input.startDate) return 'End date before start';
  }
  return null;
}

export function normalizeTaskInput(input: TaskInput): TaskInput {
  const cleanEnd =
    input.type === 'once'
      ? input.startDate.trim()
      : input.endDate && input.endDate.trim()
        ? input.endDate.trim()
        : null;
  return {
    ...input,
    title: input.title.trim(),
    minutes: Math.round(input.minutes),
    startDate: input.startDate.trim(),
    endDate: cleanEnd,
    timesPerWeek: input.type === 'weekly' ? Number(input.timesPerWeek) : null,
  };
}

export function addTask(
  store: TasksStore,
  rawInput: TaskInput,
  now: Date = new Date()
): { store: TasksStore; task: Task } {
  const input = normalizeTaskInput(rawInput);
  const ts = now.toISOString();
  const task: Task = {
    id: makeId('task'),
    goalId: input.goalId,
    milestoneId: input.milestoneId || null,
    title: input.title,
    type: input.type,
    minutes: input.minutes,
    startDate: input.startDate,
    endDate: input.endDate,
    timesPerWeek: input.timesPerWeek,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
  };
  return {
    task,
    store: {
      ...store,
      tasks: [...store.tasks, task],
    },
  };
}

export function updateTask(
  store: TasksStore,
  taskId: string,
  rawInput: TaskInput,
  now: Date = new Date()
): TasksStore {
  const input = normalizeTaskInput(rawInput);
  const ts = now.toISOString();
  return {
    ...store,
    tasks: store.tasks.map((t) =>
      t.id === taskId
        ? {
            ...t,
            milestoneId: input.milestoneId || null,
            title: input.title,
            type: input.type,
            minutes: input.minutes,
            startDate: input.startDate,
            endDate: input.endDate,
            timesPerWeek: input.timesPerWeek,
            updatedAt: ts,
          }
        : t
    ),
  };
}

export function softDeleteTask(
  store: TasksStore,
  taskId: string,
  now: Date = new Date()
): { store: TasksStore; snapshot: TasksStore } {
  const ts = now.toISOString();
  const snapshot = store;
  const next: TasksStore = {
    ...store,
    tasks: store.tasks.map((t) =>
      t.id === taskId ? { ...t, deletedAt: ts, updatedAt: ts } : t
    ),
  };
  return { store: next, snapshot };
}

/**
 * Toggle task completion for a given logical day.
 * Preserves immutable snapshots on past logs and supports instant UNDO.
 */
export function toggleTaskLog(
  store: TasksStore,
  taskId: string,
  logicalDay: string,
  now: Date = new Date()
): { store: TasksStore; done: boolean; snapshot: TasksStore } {
  const task = store.tasks.find((t) => t.id === taskId);
  if (!task) {
    return { store, done: false, snapshot: store };
  }
  const goal = store.goals.find((g) => g.id === task.goalId);
  const ts = now.toISOString();
  const logId = `${taskId}__${logicalDay}`;
  const existingIdx = store.logs.findIndex((l) => l.id === logId);
  const existing = existingIdx >= 0 ? store.logs[existingIdx] : null;
  const snapshot = store;

  if (existing && isLogActive(existing)) {
    const updatedLog: TaskLog = {
      ...existing,
      undoneAt: ts,
      updatedAt: ts,
    };
    const nextLogs = store.logs.slice();
    nextLogs[existingIdx] = updatedLog;
    return {
      done: false,
      snapshot,
      store: {
        ...store,
        logs: nextLogs,
      },
    };
  }

  const nextLog: TaskLog = {
    id: logId,
    taskId: task.id,
    goalId: task.goalId,
    milestoneId: task.milestoneId,
    taskTitleSnapshot: task.title,
    goalTitleSnapshot: goal?.title ?? '',
    taskTypeSnapshot: task.type,
    minutesSnapshot: task.minutes,
    day: logicalDay,
    tickedAt: ts,
    undoneAt: null,
    updatedAt: ts,
  };

  const nextLogs = store.logs.slice();
  if (existingIdx >= 0) {
    nextLogs[existingIdx] = nextLog;
  } else {
    nextLogs.push(nextLog);
  }

  return {
    done: true,
    snapshot,
    store: {
      ...store,
      logs: nextLogs,
    },
  };
}

/**
 * Mark an existing completion log record as deleted/undone using a sync-safe tombstone.
 * Works even if the underlying task was later edited or soft-deleted.
 */
export function removeTaskLogById(
  store: TasksStore,
  logId: string,
  now: Date = new Date()
): { store: TasksStore; snapshot: TasksStore; removed: boolean } {
  const idx = store.logs.findIndex((l) => l.id === logId);
  if (idx === -1 || !isLogActive(store.logs[idx])) {
    return { store, snapshot: store, removed: false };
  }
  const ts = now.toISOString();
  const snapshot = store;
  const nextLogs = store.logs.slice();
  nextLogs[idx] = {
    ...nextLogs[idx],
    undoneAt: ts,
    updatedAt: ts,
  };
  return {
    removed: true,
    snapshot,
    store: {
      ...store,
      logs: nextLogs,
    },
  };
}

function nextMonotonicIso(prevIso: string | undefined, nowMs: number): string {
  const prevMs = prevIso ? Date.parse(prevIso) : NaN;
  const targetMs = Number.isFinite(prevMs) ? Math.max(nowMs, prevMs + 1) : nowMs;
  return new Date(targetMs).toISOString();
}

function recordChangedExceptUpdatedAt<T extends { updatedAt: string }>(a: T, b: T): boolean {
  const aObj = a as Record<string, unknown>;
  const bObj = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(aObj), ...Object.keys(bObj)]);
  for (const key of keys) {
    if (key === 'updatedAt') continue;
    if (aObj[key] !== bObj[key]) return true;
  }
  return false;
}

function reconcileRecordList<T extends { id: string; updatedAt: string }>(
  prevList: T[],
  nextList: T[],
  nowMs: number,
  onMissingPrev?: (missing: T, ts: string) => T | null
): T[] {
  const prevMap = new Map<string, T>();
  for (const item of prevList) prevMap.set(item.id, item);

  const seenIds = new Set<string>();
  const out = nextList.map((item) => {
    seenIds.add(item.id);
    const prev = prevMap.get(item.id);
    if (!prev) return item;
    if (recordChangedExceptUpdatedAt(prev, item) && item.updatedAt <= prev.updatedAt) {
      return { ...item, updatedAt: nextMonotonicIso(prev.updatedAt, nowMs) };
    }
    return item;
  });

  if (onMissingPrev) {
    for (const prev of prevList) {
      if (!seenIds.has(prev.id)) {
        const replacement = onMissingPrev(prev, nextMonotonicIso(prev.updatedAt, nowMs));
        if (replacement) out.push(replacement);
      }
    }
  }

  return out;
}

export interface TodoInput {
  title: string;
  dueDate?: string | null;
  pinned?: boolean;
  notes?: string | null;
}

export function validateTodoInput(input: TodoInput): string | null {
  if (!input.title.trim()) return 'Title required';
  if (input.dueDate !== undefined && input.dueDate !== null && input.dueDate !== '') {
    if (!isValidDayString(input.dueDate)) return 'Due date must be DD/MM/YYYY';
  }
  return null;
}

function normalizeTodoInput(input: TodoInput): {
  title: string;
  dueDate: string | null;
  pinned: boolean;
  notes: string | null;
} {
  const rawDue = input.dueDate ? input.dueDate.trim() : '';
  const rawNotes = input.notes ? input.notes.trim() : '';
  return {
    title: input.title.trim(),
    dueDate: rawDue ? rawDue : null,
    pinned: Boolean(input.pinned),
    notes: rawNotes ? rawNotes : null,
  };
}

export function addTodo(
  store: TasksStore,
  rawInput: TodoInput,
  now: Date = new Date()
): { store: TasksStore; todo: TodoItem } {
  const input = normalizeTodoInput(rawInput);
  const ts = now.toISOString();
  const todo: TodoItem = {
    id: makeId('todo'),
    title: input.title,
    dueDate: input.dueDate,
    pinned: input.pinned,
    notes: input.notes,
    completedAt: null,
    completedDay: null,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
  };
  return {
    todo,
    store: {
      ...store,
      todos: [...(store.todos ?? []), todo],
    },
  };
}

export function updateTodo(
  store: TasksStore,
  todoId: string,
  rawInput: TodoInput,
  now: Date = new Date()
): TasksStore {
  const input = normalizeTodoInput(rawInput);
  const ts = now.toISOString();
  return {
    ...store,
    todos: (store.todos ?? []).map((t) =>
      t.id === todoId
        ? {
            ...t,
            title: input.title,
            dueDate: input.dueDate,
            pinned: input.pinned,
            notes: input.notes,
            updatedAt: ts,
          }
        : t
    ),
  };
}

export function toggleTodo(
  store: TasksStore,
  todoId: string,
  logicalDay: string = getLogicalDay(),
  now: Date = new Date()
): { store: TasksStore; done: boolean; snapshot: TasksStore } {
  const todos = store.todos ?? [];
  const existing = todos.find((t) => t.id === todoId && t.deletedAt === null);
  if (!existing) {
    return { store, done: false, snapshot: store };
  }
  const ts = now.toISOString();
  const nextDone = existing.completedAt === null;
  const snapshot = store;
  const nextTodos = todos.map((t) =>
    t.id === todoId
      ? {
          ...t,
          completedAt: nextDone ? ts : null,
          completedDay: nextDone ? logicalDay : null,
          updatedAt: ts,
        }
      : t
  );
  return {
    done: nextDone,
    snapshot,
    store: {
      ...store,
      todos: nextTodos,
    },
  };
}

export function toggleTodoPin(
  store: TasksStore,
  todoId: string,
  now: Date = new Date()
): TasksStore {
  const ts = now.toISOString();
  return {
    ...store,
    todos: (store.todos ?? []).map((t) =>
      t.id === todoId && t.deletedAt === null
        ? { ...t, pinned: !t.pinned, updatedAt: ts }
        : t
    ),
  };
}

export function softDeleteTodo(
  store: TasksStore,
  todoId: string,
  now: Date = new Date()
): { store: TasksStore; snapshot: TasksStore } {
  const ts = now.toISOString();
  const snapshot = store;
  return {
    snapshot,
    store: {
      ...store,
      todos: (store.todos ?? []).map((t) =>
        t.id === todoId ? { ...t, deletedAt: ts, updatedAt: ts } : t
      ),
    },
  };
}

export function clearCompletedTodos(
  store: TasksStore,
  now: Date = new Date()
): { store: TasksStore; clearedCount: number; snapshot: TasksStore } {
  const ts = now.toISOString();
  const snapshot = store;
  let clearedCount = 0;
  const nextTodos = (store.todos ?? []).map((t) => {
    if (t.deletedAt === null && t.completedAt !== null) {
      clearedCount += 1;
      return { ...t, deletedAt: ts, updatedAt: ts };
    }
    return t;
  });
  return {
    clearedCount,
    snapshot,
    store: clearedCount > 0 ? { ...store, todos: nextTodos } : store,
  };
}

export const TODO_AUTO_DELETE_MS = 24 * 60 * 60 * 1000;

export function getTodoLastTouchedMs(todo: TodoItem): number | null {
  if (todo.completedAt === null) return null;
  const completedMs = Date.parse(todo.completedAt);
  const updatedMs = Date.parse(todo.updatedAt);
  if (!Number.isFinite(completedMs) && !Number.isFinite(updatedMs)) return null;
  if (!Number.isFinite(completedMs)) return updatedMs;
  if (!Number.isFinite(updatedMs)) return completedMs;
  return Math.max(completedMs, updatedMs);
}

export function pruneExpiredCompletedTodos(
  store: TasksStore,
  now: Date = new Date()
): { store: TasksStore; prunedCount: number } {
  const todos = store.todos ?? [];
  const nowMs = now.getTime();
  const ts = now.toISOString();
  let prunedCount = 0;

  const nextTodos = todos.map((todo) => {
    if (todo.deletedAt !== null || todo.completedAt === null) return todo;
    const lastTouchedMs = getTodoLastTouchedMs(todo);
    if (lastTouchedMs === null) return todo;
    if (nowMs - lastTouchedMs >= TODO_AUTO_DELETE_MS) {
      prunedCount += 1;
      return {
        ...todo,
        deletedAt: ts,
        updatedAt: ts,
      };
    }
    return todo;
  });

  return prunedCount > 0
    ? { store: { ...store, todos: nextTodos }, prunedCount }
    : { store, prunedCount: 0 };
}

export function getNextCompletedTodoExpiryMs(
  store: TasksStore,
  now: Date = new Date()
): number | null {
  const nowMs = now.getTime();
  let minRemaining: number | null = null;
  for (const todo of store.todos ?? []) {
    if (todo.deletedAt !== null || todo.completedAt === null) continue;
    const lastTouchedMs = getTodoLastTouchedMs(todo);
    if (lastTouchedMs === null) continue;
    const remaining = Math.max(0, lastTouchedMs + TODO_AUTO_DELETE_MS - nowMs);
    if (minRemaining === null || remaining < minRemaining) {
      minRemaining = remaining;
    }
  }
  return minRemaining;
}

export function convertTodoToGoalTask(
  store: TasksStore,
  todoId: string,
  goalId: string,
  logicalDay: string = getLogicalDay(),
  now: Date = new Date()
): { store: TasksStore; task: Task | null; snapshot: TasksStore } {
  const todos = store.todos ?? [];
  const todo = todos.find((t) => t.id === todoId && t.deletedAt === null);
  const goal = store.goals.find((g) => g.id === goalId && g.deletedAt === null);
  if (!todo || !goal) {
    return { store, task: null, snapshot: store };
  }
  const snapshot = store;
  const scheduledDay = todo.dueDate ?? logicalDay;
  const added = addTask(
    store,
    {
      goalId: goal.id,
      milestoneId: null,
      title: todo.title,
      type: 'once',
      minutes: 20,
      startDate: scheduledDay,
      endDate: scheduledDay,
      timesPerWeek: null,
    },
    now
  );
  const ts = now.toISOString();
  const nextStore: TasksStore = {
    ...added.store,
    todos: (added.store.todos ?? []).map((t) =>
      t.id === todoId ? { ...t, deletedAt: ts, updatedAt: ts } : t
    ),
  };
  return { store: nextStore, task: added.task, snapshot };
}

/**
 * Reconcile a local commit against the previous store so UNDO snapshots
 * always win Last-Write-Wins (LWW) sync against older remote records.
 */
export function reconcileStoreCommit(
  prev: TasksStore | null,
  next: TasksStore,
  now: Date = new Date()
): TasksStore {
  if (!prev) return next;
  const nowMs = now.getTime();
  const tombstoneDeleted = <T extends { deletedAt: string | null; updatedAt: string }>(
    missing: T,
    ts: string
  ): T =>
    missing.deletedAt === null
      ? {
          ...missing,
          deletedAt: ts,
          updatedAt: ts,
        }
      : {
          ...missing,
          updatedAt: missing.updatedAt >= ts ? missing.updatedAt : ts,
        };

  return {
    ...next,
    goals: reconcileRecordList(prev.goals, next.goals, nowMs, tombstoneDeleted),
    milestones: reconcileRecordList(prev.milestones, next.milestones, nowMs, tombstoneDeleted),
    tasks: reconcileRecordList(prev.tasks, next.tasks, nowMs, tombstoneDeleted),
    todos: reconcileRecordList(prev.todos ?? [], next.todos ?? [], nowMs, tombstoneDeleted),
    logs: reconcileRecordList(prev.logs, next.logs, nowMs, (missingLog, ts) =>
      missingLog.undoneAt === null
        ? {
            ...missingLog,
            undoneAt: ts,
            updatedAt: ts,
          }
        : {
            ...missingLog,
            updatedAt: missingLog.updatedAt >= ts ? missingLog.updatedAt : ts,
          }
    ),
  };
}
