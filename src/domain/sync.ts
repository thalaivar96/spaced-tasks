import { isValidDayString } from './dates.ts';
import { createEmptyStore } from './store.ts';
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

export const FIRESTORE_BASE_URL =
  'https://firestore.googleapis.com/v1/projects/spaced-2027/databases/(default)/documents';

const envRtdbUrl =
  typeof import.meta !== 'undefined' &&
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_FIREBASE_RTDB_URL;

export const RTDB_BASE_URL = String(
  envRtdbUrl || 'https://spaced-2027-default-rtdb.asia-southeast1.firebasedatabase.app'
).replace(/\/+$/, '');

const REQUEST_TIMEOUT_MS = 8000;
const CLOUD_SYNC_ENABLED_KEY = 'spaced:tasks:cloudSync';

export type FetchImpl = typeof fetch;

export type ThemeValue = 'dark' | 'light';

export interface TasksPreferences {
  theme: ThemeValue;
  heatmapFullYear: boolean;
  updatedAt: string | null;
}

export interface StoreMergeResult {
  merged: TasksStore;
  changedLocal: boolean;
  changedRemote: boolean;
}

export interface PreferencesMergeResult {
  merged: TasksPreferences;
  changedLocal: boolean;
  changedRemote: boolean;
}

export interface FirestoreSyncResult {
  ok: boolean;
  store: TasksStore;
  changedLocal: boolean;
  pushedRemote: boolean;
  syncedAt: string | null;
  error?: string;
}

export interface RtdbPrefsSyncResult {
  ok: boolean;
  prefs: TasksPreferences;
  changedLocal: boolean;
  pushedRemote: boolean;
  error?: string;
}

export interface FullSyncResult {
  ok: boolean;
  storeResult: FirestoreSyncResult;
  prefsResult: RtdbPrefsSyncResult;
  syncedAt: string | null;
  error?: string;
}

export function isCloudSyncEnabled(): boolean {
  try {
    return localStorage.getItem(CLOUD_SYNC_ENABLED_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setCloudSyncEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(CLOUD_SYNC_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors cleanly.
  }
}

export function getPrefsUpdatedAtStorageKey(username: string): string {
  const normalized = String(username || 'local').trim().toLowerCase();
  return `spaced:tasks:${normalized}:prefsUpdatedAt`;
}

export function readPrefsUpdatedAt(username: string): string | null {
  try {
    const val = localStorage.getItem(getPrefsUpdatedAtStorageKey(username));
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function savePrefsUpdatedAt(username: string, iso: string | null): void {
  try {
    const key = getPrefsUpdatedAtStorageKey(username);
    if (iso) {
      localStorage.setItem(key, iso);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors cleanly.
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  return String(baseUrl || '').replace(/\/+$/, '');
}

export function firestoreTasksStoreUrl(
  username: string,
  baseUrl: string = FIRESTORE_BASE_URL
): string {
  return `${normalizeBaseUrl(baseUrl)}/accounts/${encodeURIComponent(username)}/tasks/store`;
}

export function firestoreTasksTodosUrl(
  username: string,
  baseUrl: string = FIRESTORE_BASE_URL
): string {
  return `${normalizeBaseUrl(baseUrl)}/accounts/${encodeURIComponent(username)}/tasks/todos`;
}

export function rtdbTasksPrefsUrl(
  username: string,
  baseUrl: string = RTDB_BASE_URL
): string {
  return `${normalizeBaseUrl(baseUrl)}/accounts/${encodeURIComponent(username)}/tasks/prefs.json`;
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  fetchImpl: FetchImpl = fetch
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, {
      ...options,
      signal: controller.signal,
      cache: 'no-store',
    });
  } finally {
    clearTimeout(timer);
  }
}

/* =========================================================================
 * FIRESTORE REST API v1 VALUE ENCODER / DECODER
 * ========================================================================= */
type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export interface FirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val)
      ? { integerValue: String(Math.trunc(val)) }
      : { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) {
    const n = Number.parseInt(String(val.integerValue), 10);
    return Number.isFinite(n) ? n : 0;
  }
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    const list = val.arrayValue?.values;
    return Array.isArray(list) ? list.map((item) => fromFirestoreValue(item)) : [];
  }
  if ('mapValue' in val) {
    const rawFields = val.mapValue?.fields;
    const out: Record<string, unknown> = {};
    if (rawFields && typeof rawFields === 'object') {
      for (const [k, v] of Object.entries(rawFields)) {
        out[k] = fromFirestoreValue(v);
      }
    }
    return out;
  }
  return undefined;
}

function asStr(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function asNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function parseGoalRecord(raw: unknown): Goal | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = asStr(r.id);
  const title = asStr(r.title);
  const deadline = asStr(r.deadline);
  const createdAt = asStr(r.createdAt);
  const updatedAt = asStr(r.updatedAt);
  const status: GoalStatus = r.status === 'archived' ? 'archived' : 'active';
  if (!id || title === null || !deadline || !isValidDayString(deadline) || !createdAt || !updatedAt) {
    return null;
  }
  return {
    id,
    title,
    deadline,
    status,
    outcome: r.outcome === null || r.outcome === undefined ? null : String(r.outcome),
    dailyMinutes: asNum(r.dailyMinutes),
    description: r.description === null || r.description === undefined ? null : String(r.description),
    createdAt,
    updatedAt,
    deletedAt: asStr(r.deletedAt),
  };
}

function parseMilestoneRecord(raw: unknown): Milestone | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = asStr(r.id);
  const goalId = asStr(r.goalId);
  const title = asStr(r.title);
  const order = asNum(r.order);
  const createdAt = asStr(r.createdAt);
  const updatedAt = asStr(r.updatedAt);
  if (!id || !goalId || title === null || order === null || !createdAt || !updatedAt) {
    return null;
  }
  return {
    id,
    goalId,
    title,
    order: Math.trunc(order),
    createdAt,
    updatedAt,
    deletedAt: asStr(r.deletedAt),
  };
}

function parseTaskType(v: unknown): TaskType | null {
  return v === 'once' || v === 'daily' || v === 'weekly' ? v : null;
}

function parseTaskRecord(raw: unknown): Task | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = asStr(r.id);
  const goalId = asStr(r.goalId);
  const title = asStr(r.title);
  const type = parseTaskType(r.type);
  const minutes = asNum(r.minutes);
  const startDate = asStr(r.startDate);
  const createdAt = asStr(r.createdAt);
  const updatedAt = asStr(r.updatedAt);
  if (
    !id ||
    !goalId ||
    title === null ||
    !type ||
    minutes === null ||
    !startDate ||
    !isValidDayString(startDate) ||
    !createdAt ||
    !updatedAt
  ) {
    return null;
  }
  const rawEnd = asStr(r.endDate);
  const endDate = rawEnd && isValidDayString(rawEnd) ? rawEnd : null;
  const rawTpw = asNum(r.timesPerWeek);
  return {
    id,
    goalId,
    milestoneId: asStr(r.milestoneId),
    title,
    type,
    minutes: Math.max(1, Math.round(minutes)),
    startDate,
    endDate,
    timesPerWeek: type === 'weekly' && rawTpw !== null ? Math.trunc(rawTpw) : null,
    createdAt,
    updatedAt,
    deletedAt: asStr(r.deletedAt),
  };
}

function parseTaskLogRecord(raw: unknown): TaskLog | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = asStr(r.id);
  const taskId = asStr(r.taskId);
  const goalId = asStr(r.goalId);
  const taskTitleSnapshot = asStr(r.taskTitleSnapshot);
  const goalTitleSnapshot = asStr(r.goalTitleSnapshot);
  const taskTypeSnapshot = parseTaskType(r.taskTypeSnapshot);
  const minutesSnapshot = asNum(r.minutesSnapshot);
  const day = asStr(r.day);
  const tickedAt = asStr(r.tickedAt);
  const updatedAt = asStr(r.updatedAt);
  if (
    !id ||
    !taskId ||
    !goalId ||
    taskTitleSnapshot === null ||
    goalTitleSnapshot === null ||
    !taskTypeSnapshot ||
    minutesSnapshot === null ||
    !day ||
    !isValidDayString(day) ||
    !tickedAt ||
    !updatedAt
  ) {
    return null;
  }
  return {
    id,
    taskId,
    goalId,
    milestoneId: asStr(r.milestoneId),
    taskTitleSnapshot,
    goalTitleSnapshot,
    taskTypeSnapshot,
    minutesSnapshot: Math.max(1, Math.round(minutesSnapshot)),
    day,
    tickedAt,
    undoneAt: asStr(r.undoneAt),
    updatedAt,
  };
}

function parseTodoRecord(raw: unknown): TodoItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = asStr(r.id);
  const title = asStr(r.title);
  const createdAt = asStr(r.createdAt);
  const updatedAt = asStr(r.updatedAt);
  if (!id || title === null || !createdAt || !updatedAt) {
    return null;
  }
  const rawDue = asStr(r.dueDate);
  const dueDate = rawDue && isValidDayString(rawDue) ? rawDue : null;
  const rawCompletedDay = asStr(r.completedDay);
  const completedDay = rawCompletedDay && isValidDayString(rawCompletedDay) ? rawCompletedDay : null;
  return {
    id,
    title,
    dueDate,
    pinned: r.pinned === true,
    notes: r.notes === null || r.notes === undefined ? null : String(r.notes),
    completedAt: asStr(r.completedAt),
    completedDay,
    createdAt,
    updatedAt,
    deletedAt: asStr(r.deletedAt),
  };
}

export function encodeFirestoreTodosDoc(
  todos: TodoItem[],
  now: Date = new Date()
): FirestoreDocument {
  let maxUpdatedAt = '';
  for (const item of todos) {
    if (item.updatedAt > maxUpdatedAt) maxUpdatedAt = item.updatedAt;
  }
  const updatedAt = maxUpdatedAt || now.toISOString();
  const normalizedTodos = todos.map((t) => ({
    id: t.id,
    title: t.title,
    dueDate: t.dueDate ?? null,
    pinned: Boolean(t.pinned),
    notes: t.notes ?? null,
    completedAt: t.completedAt ?? null,
    completedDay: t.completedDay ?? null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    deletedAt: t.deletedAt ?? null,
  }));

  return {
    fields: {
      version: toFirestoreValue(1),
      updatedAt: toFirestoreValue(updatedAt),
      todos: toFirestoreValue(normalizedTodos),
    },
  };
}

export function decodeFirestoreTodosDoc(doc: FirestoreDocument): TodoItem[] | null {
  if (!doc || typeof doc !== 'object' || !doc.fields || typeof doc.fields !== 'object') {
    return null;
  }
  const rawTodos = fromFirestoreValue(doc.fields.todos);
  if (!Array.isArray(rawTodos)) return null;
  return rawTodos.map(parseTodoRecord).filter((t): t is TodoItem => t !== null);
}

export function encodeFirestoreTasksStore(
  store: TasksStore,
  now: Date = new Date()
): FirestoreDocument {
  let maxUpdatedAt = '';
  for (const list of [store.goals, store.milestones, store.tasks, store.logs]) {
    for (const item of list) {
      if (item.updatedAt > maxUpdatedAt) maxUpdatedAt = item.updatedAt;
    }
  }
  const updatedAt = maxUpdatedAt || store.lastSyncedAt || now.toISOString();

  const normalizedGoals = store.goals.map((g) => ({
    id: g.id,
    title: g.title,
    deadline: g.deadline,
    status: g.status,
    outcome: g.outcome ?? null,
    dailyMinutes: g.dailyMinutes ?? null,
    description: g.description ?? null,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
    deletedAt: g.deletedAt,
  }));

  return {
    fields: {
      version: toFirestoreValue(1),
      updatedAt: toFirestoreValue(updatedAt),
      goals: toFirestoreValue(normalizedGoals),
      milestones: toFirestoreValue(store.milestones),
      tasks: toFirestoreValue(store.tasks),
      logs: toFirestoreValue(store.logs),
    },
  };
}

export function decodeFirestoreTasksStore(doc: FirestoreDocument): TasksStore | null {
  if (!doc || typeof doc !== 'object' || !doc.fields || typeof doc.fields !== 'object') {
    return null;
  }
  const f = doc.fields;
  const rawGoals = fromFirestoreValue(f.goals);
  const rawMilestones = fromFirestoreValue(f.milestones);
  const rawTasks = fromFirestoreValue(f.tasks);
  const rawLogs = fromFirestoreValue(f.logs);
  if (
    !Array.isArray(rawGoals) ||
    !Array.isArray(rawMilestones) ||
    !Array.isArray(rawTasks) ||
    !Array.isArray(rawLogs)
  ) {
    return null;
  }

  const goals = rawGoals.map(parseGoalRecord).filter((g): g is Goal => g !== null);
  const milestones = rawMilestones
    .map(parseMilestoneRecord)
    .filter((m): m is Milestone => m !== null);
  const tasks = rawTasks.map(parseTaskRecord).filter((t): t is Task => t !== null);
  const logs = rawLogs.map(parseTaskLogRecord).filter((l): l is TaskLog => l !== null);
  const rawTodos = fromFirestoreValue(f.todos);
  const todos = Array.isArray(rawTodos)
    ? rawTodos.map(parseTodoRecord).filter((t): t is TodoItem => t !== null)
    : [];
  const updatedAt = asStr(fromFirestoreValue(f.updatedAt));

  return {
    version: 1,
    goals,
    milestones,
    tasks,
    logs,
    todos,
    lastSyncedAt: updatedAt,
  };
}

/* =========================================================================
 * LAST-WRITE-WINS (LWW) MERGE LOGIC
 * ========================================================================= */
function storeHasData(store: TasksStore): boolean {
  return (
    store.goals.length > 0 ||
    store.milestones.length > 0 ||
    store.tasks.length > 0 ||
    store.logs.length > 0
  );
}

function mergeByIdLWW<T extends { id: string; updatedAt: string }>(
  localList: T[],
  remoteList: T[]
): { merged: T[]; changedLocal: boolean; changedRemote: boolean } {
  const localMap = new Map<string, T>();
  for (const item of localList) localMap.set(item.id, item);

  const remoteMap = new Map<string, T>();
  for (const item of remoteList) remoteMap.set(item.id, item);

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const item of localList) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      orderedIds.push(item.id);
    }
  }
  for (const item of remoteList) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      orderedIds.push(item.id);
    }
  }

  const merged: T[] = [];
  let changedLocal = false;
  let changedRemote = false;

  for (const id of orderedIds) {
    const l = localMap.get(id);
    const r = remoteMap.get(id);
    if (l && !r) {
      merged.push(l);
      changedRemote = true;
    } else if (!l && r) {
      merged.push(r);
      changedLocal = true;
    } else if (l && r) {
      if (r.updatedAt > l.updatedAt) {
        merged.push(r);
        changedLocal = true;
      } else if (l.updatedAt > r.updatedAt) {
        merged.push(l);
        changedRemote = true;
      } else {
        merged.push(l);
      }
    }
  }

  return { merged, changedLocal, changedRemote };
}

export function mergeTasksStores(local: TasksStore, remote: TasksStore): StoreMergeResult {
  const goalsRes = mergeByIdLWW(local.goals, remote.goals);
  const msRes = mergeByIdLWW(local.milestones, remote.milestones);
  const tasksRes = mergeByIdLWW(local.tasks, remote.tasks);
  const logsRes = mergeByIdLWW(local.logs, remote.logs);
  const todosRes = mergeByIdLWW(local.todos ?? [], remote.todos ?? []);

  return {
    merged: {
      version: 1,
      goals: goalsRes.merged,
      milestones: msRes.merged,
      tasks: tasksRes.merged,
      logs: logsRes.merged,
      todos: todosRes.merged,
      lastSyncedAt: local.lastSyncedAt,
    },
    changedLocal:
      goalsRes.changedLocal ||
      msRes.changedLocal ||
      tasksRes.changedLocal ||
      logsRes.changedLocal ||
      todosRes.changedLocal,
    changedRemote:
      goalsRes.changedRemote ||
      msRes.changedRemote ||
      tasksRes.changedRemote ||
      logsRes.changedRemote ||
      todosRes.changedRemote,
  };
}

export function mergePreferences(
  local: TasksPreferences,
  remote: TasksPreferences | null
): PreferencesMergeResult {
  if (!remote) {
    return {
      merged: local,
      changedLocal: false,
      changedRemote: local.updatedAt !== null,
    };
  }
  if (!local.updatedAt) {
    const differs =
      local.theme !== remote.theme || local.heatmapFullYear !== remote.heatmapFullYear;
    return {
      merged: remote,
      changedLocal: differs || remote.updatedAt !== null,
      changedRemote: false,
    };
  }
  if (remote.updatedAt && remote.updatedAt > local.updatedAt) {
    const differs =
      local.theme !== remote.theme || local.heatmapFullYear !== remote.heatmapFullYear;
    return {
      merged: remote,
      changedLocal: differs || local.updatedAt !== remote.updatedAt,
      changedRemote: false,
    };
  }
  const remoteDiffers =
    remote.theme !== local.theme ||
    remote.heatmapFullYear !== local.heatmapFullYear ||
    remote.updatedAt !== local.updatedAt;
  return {
    merged: local,
    changedLocal: false,
    changedRemote: remoteDiffers,
  };
}

/* =========================================================================
 * FIRESTORE & RTDB REST SYNC CLIENTS
 * ========================================================================= */
export async function syncTasksStoreWithFirestore(
  username: string,
  localStore: TasksStore,
  {
    baseUrl = FIRESTORE_BASE_URL,
    fetchImpl = fetch,
    now = new Date(),
  }: { baseUrl?: string; fetchImpl?: FetchImpl; now?: Date } = {}
): Promise<FirestoreSyncResult> {
  const url = firestoreTasksStoreUrl(username, baseUrl);

  let getRes: Response;
  try {
    getRes = await fetchWithTimeout(url, { method: 'GET' }, fetchImpl);
  } catch {
    return {
      ok: false,
      store: localStore,
      changedLocal: false,
      pushedRemote: false,
      syncedAt: localStore.lastSyncedAt,
      error: 'No connection',
    };
  }

  let nextStore = localStore;
  let changedLocal = false;
  let needPush = false;

  if (getRes.status === 404) {
    if (storeHasData(localStore)) {
      needPush = true;
    }
  } else if (getRes.ok) {
    let doc: FirestoreDocument;
    try {
      doc = (await getRes.json()) as FirestoreDocument;
    } catch {
      return {
        ok: false,
        store: localStore,
        changedLocal: false,
        pushedRemote: false,
        syncedAt: localStore.lastSyncedAt,
        error: 'No connection',
      };
    }
    const remoteStore = decodeFirestoreTasksStore(doc);
    if (remoteStore) {
      const mergedRes = mergeTasksStores(localStore, remoteStore);
      nextStore = mergedRes.merged;
      changedLocal = mergedRes.changedLocal;
      needPush = mergedRes.changedRemote;
    } else if (storeHasData(localStore)) {
      needPush = true;
    }
  } else {
    return {
      ok: false,
      store: localStore,
      changedLocal: false,
      pushedRemote: false,
      syncedAt: localStore.lastSyncedAt,
      error: getRes.status === 403 ? 'Sync blocked' : 'No connection',
    };
  }

  if (needPush) {
    const encoded = encodeFirestoreTasksStore(nextStore, now);
    let patchRes: Response;
    try {
      patchRes = await fetchWithTimeout(
        url,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(encoded),
        },
        fetchImpl
      );
    } catch {
      return {
        ok: false,
        store: nextStore,
        changedLocal,
        pushedRemote: false,
        syncedAt: localStore.lastSyncedAt,
        error: 'No connection',
      };
    }

    if (!patchRes.ok) {
      return {
        ok: false,
        store: nextStore,
        changedLocal,
        pushedRemote: false,
        syncedAt: localStore.lastSyncedAt,
        error: patchRes.status === 403 ? 'Sync blocked' : 'No connection',
      };
    }
  }

  const syncedAt = now.toISOString();
  return {
    ok: true,
    store: {
      ...nextStore,
      lastSyncedAt: syncedAt,
    },
    changedLocal,
    pushedRemote: needPush,
    syncedAt,
  };
}

function decodeRtdbPrefs(raw: unknown): TasksPreferences | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const theme: ThemeValue = obj.theme === 'light' ? 'light' : 'dark';
  const heatmapFullYear = obj.heatmapFullYear === true;
  const updatedAt = asStr(obj.updatedAt);
  if (!updatedAt) return null;
  return { theme, heatmapFullYear, updatedAt };
}

export async function syncPreferencesWithRtdb(
  username: string,
  localPrefs: TasksPreferences,
  {
    baseUrl = RTDB_BASE_URL,
    fetchImpl = fetch,
    now = new Date(),
  }: { baseUrl?: string; fetchImpl?: FetchImpl; now?: Date } = {}
): Promise<RtdbPrefsSyncResult> {
  const url = rtdbTasksPrefsUrl(username, baseUrl);

  let getRes: Response;
  try {
    getRes = await fetchWithTimeout(url, { method: 'GET' }, fetchImpl);
  } catch {
    return {
      ok: false,
      prefs: localPrefs,
      changedLocal: false,
      pushedRemote: false,
      error: 'No connection',
    };
  }

  if (!getRes.ok) {
    return {
      ok: false,
      prefs: localPrefs,
      changedLocal: false,
      pushedRemote: false,
      error: getRes.status === 401 || getRes.status === 403 ? 'Sync blocked' : 'No connection',
    };
  }

  let rawJson: unknown = null;
  try {
    rawJson = await getRes.json();
  } catch {
    return {
      ok: false,
      prefs: localPrefs,
      changedLocal: false,
      pushedRemote: false,
      error: 'No connection',
    };
  }

  const remotePrefs = decodeRtdbPrefs(rawJson);
  const merged = mergePreferences(localPrefs, remotePrefs);

  if (merged.changedRemote) {
    const payload: TasksPreferences = {
      theme: merged.merged.theme,
      heatmapFullYear: merged.merged.heatmapFullYear,
      updatedAt: merged.merged.updatedAt || now.toISOString(),
    };
    let putRes: Response;
    try {
      putRes = await fetchWithTimeout(
        url,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        fetchImpl
      );
    } catch {
      return {
        ok: false,
        prefs: merged.merged,
        changedLocal: merged.changedLocal,
        pushedRemote: false,
        error: 'No connection',
      };
    }

    if (!putRes.ok) {
      return {
        ok: false,
        prefs: merged.merged,
        changedLocal: merged.changedLocal,
        pushedRemote: false,
        error: putRes.status === 401 || putRes.status === 403 ? 'Sync blocked' : 'No connection',
      };
    }

    return {
      ok: true,
      prefs: payload,
      changedLocal: merged.changedLocal,
      pushedRemote: true,
    };
  }

  return {
    ok: true,
    prefs: merged.merged,
    changedLocal: merged.changedLocal,
    pushedRemote: false,
  };
}

export interface FirestoreTodosSyncResult {
  ok: boolean;
  todos: TodoItem[];
  changedLocal: boolean;
  pushedRemote: boolean;
  error?: string;
}

export async function syncTodosWithFirestore(
  username: string,
  localTodos: TodoItem[],
  {
    baseUrl = FIRESTORE_BASE_URL,
    fetchImpl = fetch,
    now = new Date(),
  }: { baseUrl?: string; fetchImpl?: FetchImpl; now?: Date } = {}
): Promise<FirestoreTodosSyncResult> {
  const url = firestoreTasksTodosUrl(username, baseUrl);

  let getRes: Response;
  try {
    getRes = await fetchWithTimeout(url, { method: 'GET' }, fetchImpl);
  } catch {
    return {
      ok: false,
      todos: localTodos,
      changedLocal: false,
      pushedRemote: false,
      error: 'No connection',
    };
  }

  let nextTodos = localTodos;
  let changedLocal = false;
  let needPush = false;

  if (getRes.status === 404) {
    if (localTodos.length > 0) {
      needPush = true;
    }
  } else if (getRes.ok) {
    let doc: FirestoreDocument;
    try {
      doc = (await getRes.json()) as FirestoreDocument;
    } catch {
      return {
        ok: false,
        todos: localTodos,
        changedLocal: false,
        pushedRemote: false,
        error: 'No connection',
      };
    }
    const remoteTodos = decodeFirestoreTodosDoc(doc);
    if (remoteTodos) {
      const mergedRes = mergeByIdLWW(localTodos, remoteTodos);
      nextTodos = mergedRes.merged;
      changedLocal = mergedRes.changedLocal;
      needPush = mergedRes.changedRemote;
    } else if (localTodos.length > 0) {
      needPush = true;
    }
  } else {
    return {
      ok: false,
      todos: localTodos,
      changedLocal: false,
      pushedRemote: false,
      error: getRes.status === 403 ? 'Sync blocked' : 'No connection',
    };
  }

  if (needPush) {
    const encoded = encodeFirestoreTodosDoc(nextTodos, now);
    let patchRes: Response;
    try {
      patchRes = await fetchWithTimeout(
        url,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(encoded),
        },
        fetchImpl
      );
    } catch {
      return {
        ok: false,
        todos: nextTodos,
        changedLocal,
        pushedRemote: false,
        error: 'No connection',
      };
    }

    if (!patchRes.ok) {
      return {
        ok: false,
        todos: nextTodos,
        changedLocal,
        pushedRemote: false,
        error: patchRes.status === 403 ? 'Sync blocked' : 'No connection',
      };
    }
  }

  return {
    ok: true,
    todos: nextTodos,
    changedLocal,
    pushedRemote: needPush,
  };
}

export async function syncUserSession({
  username,
  localStore,
  localPrefs,
  firestoreBaseUrl = FIRESTORE_BASE_URL,
  rtdbBaseUrl = RTDB_BASE_URL,
  fetchImpl = fetch,
  now = new Date(),
}: {
  username: string;
  localStore: TasksStore;
  localPrefs: TasksPreferences;
  firestoreBaseUrl?: string;
  rtdbBaseUrl?: string;
  fetchImpl?: FetchImpl;
  now?: Date;
}): Promise<FullSyncResult> {
  const [storeResult, todosResult, prefsResult] = await Promise.all([
    syncTasksStoreWithFirestore(username, localStore, {
      baseUrl: firestoreBaseUrl,
      fetchImpl,
      now,
    }),
    syncTodosWithFirestore(username, localStore.todos ?? [], {
      baseUrl: firestoreBaseUrl,
      fetchImpl,
      now,
    }),
    syncPreferencesWithRtdb(username, localPrefs, {
      baseUrl: rtdbBaseUrl,
      fetchImpl,
      now,
    }),
  ]);

  const combinedStoreResult: FirestoreSyncResult = {
    ...storeResult,
    store: {
      ...storeResult.store,
      todos: todosResult.todos,
    },
    changedLocal: storeResult.changedLocal || todosResult.changedLocal,
    pushedRemote: storeResult.pushedRemote || todosResult.pushedRemote,
  };

  // Allow Goals/Tasks sync to succeed even if the shared project rules haven't added /tasks/todos yet.
  const todosBlockingFailure = !todosResult.ok && todosResult.error !== 'Sync blocked';
  const ok = storeResult.ok && prefsResult.ok && !todosBlockingFailure;
  const error = !storeResult.ok
    ? storeResult.error
    : todosBlockingFailure
      ? todosResult.error
      : !prefsResult.ok
        ? prefsResult.error
        : undefined;

  return {
    ok,
    storeResult: combinedStoreResult,
    prefsResult,
    syncedAt: ok ? storeResult.syncedAt ?? now.toISOString() : storeResult.syncedAt,
    error,
  };
}

export function createSyncableEmptyStore(): TasksStore {
  return createEmptyStore();
}
