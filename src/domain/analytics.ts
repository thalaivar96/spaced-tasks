import {
  addDays,
  countDaysInclusive,
  getLogicalDay,
  getMonthShortUpper,
  getWeekEndSunday,
  getWeekStartMonday,
} from './dates.ts';
import { getOnceCompletionDay, isLogActive } from './schedule.ts';
import type {
  ActivityDayDetail,
  ActivityDayItem,
  Goal,
  GoalProgress,
  HeatMapCellState,
  HeatMapDayCell,
  HeatMapMonthLabel,
  HeatMapPage,
  HeatMapShade,
  TaskLog,
  TasksStore,
} from './types.ts';

export const HEATMAP_PAGE_WEEKS = [17, 17, 18] as const; // 52 weeks total (~12 months across 3 pages)
export const HEATMAP_PAGE_COUNT = HEATMAP_PAGE_WEEKS.length;

/**
 * Compute Goal progress = completed planned occurrences / all planned occurrences up to goal.deadline.
 * Weekly tasks cap each Monday-Sunday week at min(timesPerWeek, activeDaysInWeek).
 */
export function computeGoalProgress(store: TasksStore, goal: Goal): GoalProgress {
  const deadline = goal.deadline;
  const activeTasks = store.tasks.filter(
    (t) => t.goalId === goal.id && t.deletedAt === null
  );

  let planned = 0;
  let completed = 0;

  for (const task of activeTasks) {
    if (task.startDate > deadline) continue;

    if (task.type === 'once') {
      planned += 1;
      const doneDay = getOnceCompletionDay(store.logs, task.id, '9999-12-31');
      if (doneDay !== null) {
        completed += 1;
      }
      continue;
    }

    const windowEnd =
      task.endDate && task.endDate < deadline ? task.endDate : deadline;
    if (task.startDate > windowEnd) continue;

    if (task.type === 'daily') {
      const daysPlanned = countDaysInclusive(task.startDate, windowEnd);
      planned += daysPlanned;
      let doneDays = 0;
      const seenDays = new Set<string>();
      for (const log of store.logs) {
        if (
          log.taskId === task.id &&
          isLogActive(log) &&
          log.day >= task.startDate &&
          log.day <= windowEnd &&
          !seenDays.has(log.day)
        ) {
          seenDays.add(log.day);
          doneDays += 1;
        }
      }
      completed += Math.min(doneDays, daysPlanned);
      continue;
    }

    // weekly: cap each Mon-Sun week at min(timesPerWeek, activeDaysInWeek)
    const target = task.timesPerWeek ?? 1;
    let weekStart = getWeekStartMonday(task.startDate);
    const lastWeekStart = getWeekStartMonday(windowEnd);

    while (weekStart <= lastWeekStart) {
      const weekEnd = getWeekEndSunday(weekStart);
      const overlapStart = weekStart > task.startDate ? weekStart : task.startDate;
      const overlapEnd = weekEnd < windowEnd ? weekEnd : windowEnd;
      const activeDaysInWeek = countDaysInclusive(overlapStart, overlapEnd);
      const weekPlanned = Math.min(target, activeDaysInWeek);

      let weekDone = 0;
      const seenDays = new Set<string>();
      for (const log of store.logs) {
        if (
          log.taskId === task.id &&
          isLogActive(log) &&
          log.day >= overlapStart &&
          log.day <= overlapEnd &&
          !seenDays.has(log.day)
        ) {
          seenDays.add(log.day);
          weekDone += 1;
        }
      }

      planned += weekPlanned;
      completed += Math.min(weekDone, weekPlanned);
      weekStart = addDays(weekStart, 7);
    }
  }

  const percent = planned === 0 ? 0 : Math.min(100, Math.round((completed / planned) * 100));
  return { completed, planned, percent };
}

export function computeHeatMapShade(doneCount: number, dueCount: number): HeatMapShade {
  if (dueCount <= 0 || doneCount <= 0) return 0;
  const ratio = doneCount / dueCount;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

/**
 * Evaluate what was DONE and what was MISSED/DUE on a specific logical day.
 * - Completed logs use immutable snapshots (safe against later edits/deletions).
 * - Weekly tasks count only on days they are done.
 * - Carried once tasks count as due on their scheduled day AND on the day completed.
 */
export function evaluateDayActivity(
  store: TasksStore,
  day: string,
  logicalToday: string
): ActivityDayDetail {
  const goalMap = new Map<string, Goal>();
  for (const g of store.goals) {
    goalMap.set(g.id, g);
  }

  const activeLogsOnDay: TaskLog[] = [];
  const loggedTaskIds = new Set<string>();
  for (const log of store.logs) {
    if (log.day === day && isLogActive(log)) {
      activeLogsOnDay.push(log);
      loggedTaskIds.add(log.taskId);
    }
  }

  activeLogsOnDay.sort((a, b) => a.tickedAt.localeCompare(b.tickedAt));

  const doneItems: ActivityDayItem[] = activeLogsOnDay.map((log) => ({
    logId: log.id,
    taskId: log.taskId,
    title: log.taskTitleSnapshot,
    goalTitle: log.goalTitleSnapshot,
    type: log.taskTypeSnapshot,
    minutes: log.minutesSnapshot,
    done: true,
    tickedAt: log.tickedAt,
  }));

  const missedItems: ActivityDayItem[] = [];

  if (day <= logicalToday) {
    for (const task of store.tasks) {
      if (loggedTaskIds.has(task.id)) continue;
      if (task.startDate > day) continue;

      const goal = goalMap.get(task.goalId);
      if (!goal) continue;

      // Respect deletions: a task deleted on/before `day` is not due on `day` unless it existed prior
      if (goal.deletedAt !== null) {
        const goalDeletedDay = getLogicalDay(new Date(goal.deletedAt));
        if (day >= goalDeletedDay) continue;
        const goalCreatedDay = getLogicalDay(new Date(goal.createdAt));
        if (day < goalCreatedDay) continue;
      }

      if (goal.status === 'archived') {
        const archivedDay = getLogicalDay(new Date(goal.updatedAt));
        if (day >= archivedDay) continue;
      }

      if (task.deletedAt !== null) {
        const taskDeletedDay = getLogicalDay(new Date(task.deletedAt));
        if (day >= taskDeletedDay) continue;
        const taskCreatedDay = getLogicalDay(new Date(task.createdAt));
        if (day < taskCreatedDay) continue;
      }

      if (task.type === 'weekly') {
        // Weekly tasks count only on days they are done
        continue;
      }

      if (task.type === 'once') {
        // Carried once task counts as due on its scheduled day (if not already done earlier) and on completion day
        if (day !== task.startDate) continue;
        const completedDay = getOnceCompletionDay(store.logs, task.id, day);
        if (completedDay !== null) continue;
      } else if (task.type === 'daily') {
        if (task.endDate !== null && day > task.endDate) continue;
      }

      missedItems.push({
        taskId: task.id,
        title: task.title,
        goalTitle: goal.title,
        type: task.type,
        minutes: task.minutes,
        done: false,
        tickedAt: null,
      });
    }
  }

  const doneCount = doneItems.length;
  const dueCount = doneItems.length + missedItems.length;

  return {
    day,
    doneCount,
    dueCount,
    doneItems,
    missedItems,
  };
}

function buildHeatMapWeeksRange(
  store: TasksStore,
  logicalToday: string,
  startMonday: string,
  weeksCount: number
): { weeks: HeatMapDayCell[][]; monthHeaders: HeatMapMonthLabel[]; endDay: string } {
  const weeks: HeatMapDayCell[][] = [];
  const monthHeaders: HeatMapMonthLabel[] = [];
  let lastMonthKey = '';
  let lastLabelWeekIdx = -4;

  for (let w = 0; w < weeksCount; w += 1) {
    const colStart = addDays(startMonday, w * 7);
    const col: HeatMapDayCell[] = [];

    for (let r = 0; r < 7; r += 1) {
      const day = addDays(colStart, r);
      const isFuture = day > logicalToday;
      if (isFuture) {
        col.push({
          day,
          dueCount: 0,
          doneCount: 0,
          shade: 0,
          state: 'future',
        });
        continue;
      }

      const detail = evaluateDayActivity(store, day, logicalToday);
      let state: HeatMapCellState;
      let shade: HeatMapShade = 0;
      if (detail.dueCount === 0) {
        state = 'none';
      } else if (detail.doneCount === 0) {
        state = 'missed';
      } else {
        state = 'done';
        shade = computeHeatMapShade(detail.doneCount, detail.dueCount);
      }

      col.push({
        day,
        dueCount: detail.dueCount,
        doneCount: detail.doneCount,
        shade,
        state,
      });
    }

    const monthProbe = col[0].day;
    const monthKey = monthProbe.slice(0, 7);
    if (monthKey !== lastMonthKey && w - lastLabelWeekIdx >= 3) {
      monthHeaders.push({
        weekIndex: w,
        label: getMonthShortUpper(monthProbe),
      });
      lastMonthKey = monthKey;
      lastLabelWeekIdx = w;
    }

    weeks.push(col);
  }

  const endSunday = addDays(startMonday, weeksCount * 7 - 1);
  const endDay = endSunday > logicalToday ? logicalToday : endSunday;
  return { weeks, monthHeaders, endDay };
}

/**
 * Build one of the 3 rolling 4-month heat-map pages covering the last 52 weeks ending this week.
 * pageIndex: 0 = oldest 4 months, 1 = middle 4 months, 2 = latest 4 months (default).
 */
export function buildHeatMapPage(
  store: TasksStore,
  logicalToday: string,
  pageIndex: number
): HeatMapPage {
  const clampedPage = Math.max(0, Math.min(HEATMAP_PAGE_COUNT - 1, pageIndex));
  const currentWeekMonday = getWeekStartMonday(logicalToday);
  const totalWeeks = HEATMAP_PAGE_WEEKS.reduce((a, b) => a + b, 0); // 52
  const rollingStartMonday = addDays(currentWeekMonday, -(totalWeeks - 1) * 7);

  let weekOffset = 0;
  for (let p = 0; p < clampedPage; p += 1) {
    weekOffset += HEATMAP_PAGE_WEEKS[p];
  }
  const pageWeeksCount = HEATMAP_PAGE_WEEKS[clampedPage];
  const pageStartMonday = addDays(rollingStartMonday, weekOffset * 7);
  const { weeks, monthHeaders, endDay } = buildHeatMapWeeksRange(
    store,
    logicalToday,
    pageStartMonday,
    pageWeeksCount
  );

  return {
    pageIndex: clampedPage,
    pageCount: HEATMAP_PAGE_COUNT,
    startDay: pageStartMonday,
    endDay,
    weeks,
    monthHeaders,
  };
}

/**
 * Build all 52 rolling weeks (~12 months) in a single GitHub-style slide.
 */
export function buildFullYearHeatMap(
  store: TasksStore,
  logicalToday: string
): HeatMapPage {
  const currentWeekMonday = getWeekStartMonday(logicalToday);
  const totalWeeks = HEATMAP_PAGE_WEEKS.reduce((a, b) => a + b, 0); // 52
  const rollingStartMonday = addDays(currentWeekMonday, -(totalWeeks - 1) * 7);
  const { weeks, monthHeaders, endDay } = buildHeatMapWeeksRange(
    store,
    logicalToday,
    rollingStartMonday,
    totalWeeks
  );

  return {
    pageIndex: 0,
    pageCount: 1,
    startDay: rollingStartMonday,
    endDay,
    weeks,
    monthHeaders,
  };
}
