import { getWeekEndSunday, getWeekStartMonday } from './dates.ts';
import type {
  Goal,
  Milestone,
  Task,
  TaskLog,
  TasksStore,
  TodayGoalGroup,
  TodaySummary,
  TodayTaskItem,
  TodoItem,
} from './types.ts';

export function isLogActive(log: TaskLog | undefined | null): log is TaskLog {
  return Boolean(log && log.undoneAt === null);
}

export function findLog(logs: TaskLog[], taskId: string, day: string): TaskLog | null {
  return logs.find((l) => l.taskId === taskId && l.day === day) ?? null;
}

export function isTaskDoneOnDay(logs: TaskLog[], taskId: string, day: string): boolean {
  return isLogActive(findLog(logs, taskId, day));
}

export function getWeeklyCompletionsInWeek(
  logs: TaskLog[],
  taskId: string,
  day: string
): number {
  const weekStart = getWeekStartMonday(day);
  const weekEnd = getWeekEndSunday(day);
  let count = 0;
  for (const log of logs) {
    if (
      log.taskId === taskId &&
      isLogActive(log) &&
      log.day >= weekStart &&
      log.day <= weekEnd
    ) {
      count += 1;
    }
  }
  return count;
}

export function getOnceCompletionDay(
  logs: TaskLog[],
  taskId: string,
  upToDay: string
): string | null {
  let completedDay: string | null = null;
  for (const log of logs) {
    if (log.taskId === taskId && isLogActive(log) && log.day <= upToDay) {
      if (!completedDay || log.day < completedDay) {
        completedDay = log.day;
      }
    }
  }
  return completedDay;
}

/**
 * Determine whether an active task should appear on TODAY for `logicalDay`.
 */
export function isTaskDueOnDay(
  task: Task,
  goal: Goal | undefined,
  logicalDay: string,
  logs: TaskLog[]
): boolean {
  if (!goal || goal.deletedAt !== null || goal.status !== 'active') return false;
  if (task.deletedAt !== null) return false;
  if (task.startDate > logicalDay) return false;

  if (task.type === 'once') {
    const completedDay = getOnceCompletionDay(logs, task.id, logicalDay);
    if (completedDay === logicalDay) return true;
    if (completedDay !== null && completedDay < logicalDay) return false;
    return true;
  }

  if (task.endDate !== null && logicalDay > task.endDate) {
    return false;
  }

  if (task.type === 'daily') {
    return true;
  }

  if (isTaskDoneOnDay(logs, task.id, logicalDay)) {
    return true;
  }
  const target = task.timesPerWeek ?? 1;
  const doneInWeek = getWeeklyCompletionsInWeek(logs, task.id, logicalDay);
  return doneInWeek < target;
}

export function getTodaySummary(store: TasksStore, logicalDay: string): TodaySummary {
  const goalMap = new Map<string, Goal>();
  for (const g of store.goals) {
    if (g.deletedAt === null && g.status === 'active') {
      goalMap.set(g.id, g);
    }
  }

  const milestoneMap = new Map<string, Milestone>();
  for (const m of store.milestones) {
    if (m.deletedAt === null) {
      milestoneMap.set(m.id, m);
    }
  }

  const itemsByGoal = new Map<string, TodayTaskItem[]>();

  for (const task of store.tasks) {
    const goal = goalMap.get(task.goalId);
    if (!isTaskDueOnDay(task, goal, logicalDay, store.logs)) continue;
    if (!goal) continue;

    const log = findLog(store.logs, task.id, logicalDay);
    const doneToday = isLogActive(log);
    const milestone = task.milestoneId ? milestoneMap.get(task.milestoneId) ?? null : null;
    const weeklyDoneCount =
      task.type === 'weekly'
        ? getWeeklyCompletionsInWeek(store.logs, task.id, logicalDay)
        : 0;
    const carriedFromDay =
      task.type === 'once' && task.startDate < logicalDay ? task.startDate : null;

    const item: TodayTaskItem = {
      task,
      goal,
      milestone,
      doneToday,
      carriedFromDay,
      weeklyDoneCount,
      weeklyTarget: task.type === 'weekly' ? task.timesPerWeek ?? 1 : null,
      log,
    };

    const existing = itemsByGoal.get(goal.id);
    if (existing) {
      existing.push(item);
    } else {
      itemsByGoal.set(goal.id, [item]);
    }
  }

  const activeGoals = Array.from(goalMap.values()).sort((a, b) =>
    a.deadline.localeCompare(b.deadline) || a.createdAt.localeCompare(b.createdAt)
  );

  const groups: TodayGoalGroup[] = [];
  let doneCount = 0;
  let totalCount = 0;
  let doneMinutes = 0;
  let totalMinutes = 0;

  for (const goal of activeGoals) {
    const items = itemsByGoal.get(goal.id);
    if (!items || items.length === 0) continue;

    items.sort((a, b) => {
      if (a.doneToday !== b.doneToday) return a.doneToday ? 1 : -1;
      const orderA = a.milestone ? a.milestone.order : Number.MAX_SAFE_INTEGER;
      const orderB = b.milestone ? b.milestone.order : Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      return a.task.createdAt.localeCompare(b.task.createdAt);
    });

    const groupDone = items.filter((i) => i.doneToday).length;
    groups.push({
      goal,
      items,
      doneCount: groupDone,
      totalCount: items.length,
    });

    for (const item of items) {
      totalCount += 1;
      totalMinutes += item.task.minutes;
      if (item.doneToday) {
        doneCount += 1;
        doneMinutes += item.task.minutes;
      }
    }
  }

  return {
    day: logicalDay,
    groups,
    doneCount,
    totalCount,
    doneMinutes,
    totalMinutes,
  };
}

/**
 * Return To-Do items relevant to TODAY:
 * - Open items that are pinned OR due on/before logicalDay
 * - Completed items that were completed on logicalDay (so they remain visible & toggleable today)
 */
export function getTodayTodos(store: TasksStore, logicalDay: string): TodoItem[] {
  const todos = store.todos ?? [];
  const relevant = todos.filter((todo) => {
    if (todo.deletedAt !== null) return false;
    if (todo.completedAt !== null) {
      return todo.completedDay === logicalDay;
    }
    return todo.pinned || (todo.dueDate !== null && todo.dueDate <= logicalDay);
  });

  return relevant.slice().sort((a, b) => {
    const aDone = a.completedAt !== null;
    const bDone = b.completedAt !== null;
    if (aDone !== bDone) return aDone ? 1 : -1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const dueA = a.dueDate ?? '9999-12-31';
    const dueB = b.dueDate ?? '9999-12-31';
    if (dueA !== dueB) return dueA.localeCompare(dueB);
    return a.createdAt.localeCompare(b.createdAt);
  });
}
