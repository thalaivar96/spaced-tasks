import { computeGoalProgress } from './analytics.ts';
import {
  addDays,
  countDaysInclusive,
  formatDayDDMMYYYY,
  getWeekEndSunday,
  getWeekStartMonday,
  isValidDayString,
} from './dates.ts';
import { getOnceCompletionDay, getWeeklyCompletionsInWeek, isLogActive } from './schedule.ts';
import { makeId } from './store.ts';
import type { Goal, GoalProgress, Milestone, Task, TasksStore, TaskType } from './types.ts';

const STRICT_DMY_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const VALID_TASK_TYPES = new Set<TaskType>(['once', 'daily', 'weekly']);

export interface PlanPromptInput {
  outcome: string;
  today: string; // canonical YYYY-MM-DD
  deadline: string; // canonical YYYY-MM-DD
  dailyMinutes: number;
  description: string;
}

export interface PlanDraftTask {
  title: string;
  type: TaskType;
  minutes: number;
  start: string; // canonical YYYY-MM-DD
  end: string; // canonical YYYY-MM-DD
  timesPerWeek: number | null;
}

export interface PlanDraftMilestone {
  title: string;
  tasks: PlanDraftTask[];
}

export interface PlanDraft {
  version: 1;
  goal: string;
  note: string;
  milestones: PlanDraftMilestone[];
}

export type PlanImportMode = 'append' | 'replace';

export type PlanPromptKind = 'new' | 'replan';

export interface GoalReplanTaskSummary {
  id: string;
  title: string;
  milestoneTitle: string | null;
  type: TaskType;
  minutes: number;
  startDate: string;
  endDate: string | null;
  timesPerWeek: number | null;
  doneCount: number;
  plannedUpToToday: number;
  missedUpToToday: number;
  statusLabel: string;
}

export interface GoalReplanMilestoneSummary {
  title: string;
  order: number;
  tasks: GoalReplanTaskSummary[];
}

export interface GoalReplanSummary {
  goalId: string;
  goalTitle: string;
  deadline: string;
  today: string;
  progress: GoalProgress;
  milestoneCount: number;
  taskCount: number;
  overdueOnceCount: number;
  recent14dDone: number;
  recent14dMissed: number;
  recentMissedTitles: string[];
  milestones: GoalReplanMilestoneSummary[];
  directTasks: GoalReplanTaskSummary[];
}

export interface PlanQuestionItem {
  id: string;
  question: string;
  placeholder: string;
}

export interface PlanQuestionAnswerPair {
  id: string;
  question: string;
  answer: string;
}

export interface GeminiPlanGenerationPayload {
  mode: PlanPromptKind;
  goal: {
    outcome: string;
    today: string; // DD/MM/YYYY
    deadline: string; // DD/MM/YYYY
    dailyMinutes: number;
    description: string;
  };
  replanContext: {
    goalTitle: string;
    savedDeadline: string; // DD/MM/YYYY
    progress: GoalProgress;
    last14Days: {
      completed: number;
      missed: number;
      overdueOneOff: number;
    };
    milestones: Array<{
      title: string;
      tasks: Array<{
        title: string;
        type: TaskType;
        minutes: number;
        start: string;
        end: string | null;
        timesPerWeek: number | null;
        status: string;
      }>;
    }>;
    directTasks: Array<{
      title: string;
      type: TaskType;
      minutes: number;
      start: string;
      end: string | null;
      timesPerWeek: number | null;
      status: string;
    }>;
  } | null;
  clarifyingQuestionsAndAnswers: PlanQuestionAnswerPair[];
  additionalDetails: string;
}

export interface PlanLoadWarning {
  day: string; // canonical YYYY-MM-DD
  taskCount: number;
  totalMinutes: number;
  exceedsCount: boolean;
  exceedsMinutes: boolean;
}

export type PlanValidationResult =
  | { ok: true; draft: PlanDraft }
  | { ok: false; errors: string[] };

/**
 * Strict DD/MM/YYYY parser for imported JSON.
 * Rejects YYYY-MM-DD, single-digit day/month, MM/DD/YYYY, and invalid calendar dates.
 */
export function parseStrictDDMMYYYYToISO(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = STRICT_DMY_RE.exec(trimmed);
  if (!match) return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  return isValidDayString(iso) ? iso : null;
}

export function validatePlanPromptInput(input: PlanPromptInput): string | null {
  if (!input.outcome.trim()) return 'Outcome required';
  if (!isValidDayString(input.today)) return 'Today must be DD/MM/YYYY';
  if (!isValidDayString(input.deadline)) return 'Deadline must be DD/MM/YYYY';
  if (input.deadline < input.today) return 'Deadline before today';
  if (
    !Number.isFinite(input.dailyMinutes) ||
    input.dailyMinutes < 5 ||
    input.dailyMinutes > 600
  ) {
    return 'Time available must be 5–600 min';
  }
  return null;
}

export function buildSamplePlanJson(todayIso: string, deadlineIso: string): string {
  const safeToday = isValidDayString(todayIso) ? todayIso : '2026-12-27';
  const safeDeadline =
    isValidDayString(deadlineIso) && deadlineIso >= safeToday
      ? deadlineIso
      : addDays(safeToday, 28);
  const week1End = addDays(safeToday, 6) <= safeDeadline ? addDays(safeToday, 6) : safeDeadline;
  const nextStart = addDays(week1End, 1) <= safeDeadline ? addDays(week1End, 1) : safeDeadline;

  const sample = {
    version: 1,
    goal: 'Short goal title',
    note: 'Optional note if schedule is tight or assumptions were made.',
    milestones: [
      {
        title: 'Phase 1: Foundations',
        tasks: [
          {
            title: 'Set up workspace and list materials',
            type: 'once',
            minutes: 20,
            start: formatDayDDMMYYYY(safeToday),
            end: formatDayDDMMYYYY(safeToday),
          },
          {
            title: 'Practice core drill',
            type: 'daily',
            minutes: 20,
            start: formatDayDDMMYYYY(safeToday),
            end: formatDayDDMMYYYY(week1End),
          },
        ],
      },
      {
        title: 'Phase 2: Build consistency',
        tasks: [
          {
            title: 'Complete timed review session',
            type: 'weekly',
            minutes: 30,
            start: formatDayDDMMYYYY(nextStart),
            end: formatDayDDMMYYYY(safeDeadline),
            timesPerWeek: 3,
          },
        ],
      },
    ],
  };

  return JSON.stringify(sample, null, 2);
}

export function buildPlannerPrompt(input: PlanPromptInput): string {
  const todayText = formatDayDDMMYYYY(input.today);
  const deadlineText = formatDayDDMMYYYY(input.deadline);
  const descriptionText = input.description.trim() || 'Not specified.';
  const sampleJson = buildSamplePlanJson(input.today, input.deadline);

  return [
    'You are a realistic planner.',
    '',
    'My details:',
    `- Outcome: ${input.outcome.trim()}`,
    `- Today: ${todayText}`,
    `- Deadline: ${deadlineText}`,
    `- Time available for tasks: ${Math.round(input.dailyMinutes)} minutes per day`,
    `- Description / current level / context: ${descriptionText}`,
    '',
    'Two-step instructions:',
    '1. First, ask me a few short clarifying questions (about my starting point, constraints, busy days, or priorities) so you can build a realistic plan. Wait for my answers before outputting the plan.',
    '2. Once I answer, reply with ONLY one valid JSON object and no other text (no markdown prose around it).',
    '',
    'Planning rules:',
    '- Break the goal into 2 to 6 milestones in order.',
    '- Give each milestone small, concrete tasks that start with a verb and have a clear finish.',
    '- Mark each task as "once", "daily", or "weekly".',
    '- Tasks due on any single day must fit my daily time available, with no more than 5 tasks due on any single day.',
    '- Leave some slack for missed days.',
    '- If the outcome does not fit the deadline, plan what does fit and explain in "note".',
    '- Use DD/MM/YYYY for EVERY date strictly (never YYYY-MM-DD or MM/DD/YYYY).',
    '- For a "once" task, "start" is its scheduled day and "end" MUST equal "start".',
    '- For a "weekly" task, include "timesPerWeek" as an integer from 1 to 6. Omit "timesPerWeek" for "once" and "daily" tasks.',
    '- Every "minutes" value must be a whole number between 1 and 600.',
    '',
    'Sample JSON schema to follow strictly:',
    sampleJson,
  ].join('\n');
}

function summarizeGoalTask(
  task: Task,
  milestoneTitle: string | null,
  goalDeadline: string,
  logicalToday: string,
  store: TasksStore,
  doneDays: Set<string>
): { summary: GoalReplanTaskSummary; isOverdueOnce: boolean } {
  const doneCount = doneDays.size;
  const effectiveEnd =
    task.endDate && task.endDate < goalDeadline ? task.endDate : goalDeadline;
  const yesterday = addDays(logicalToday, -1);

  if (task.type === 'once') {
    const doneDay = getOnceCompletionDay(store.logs, task.id, '9999-12-31');
    const plannedUpToToday = task.startDate <= logicalToday ? 1 : 0;
    if (doneDay !== null) {
      return {
        isOverdueOnce: false,
        summary: {
          id: task.id,
          title: task.title,
          milestoneTitle,
          type: task.type,
          minutes: task.minutes,
          startDate: task.startDate,
          endDate: task.endDate,
          timesPerWeek: null,
          doneCount: 1,
          plannedUpToToday,
          missedUpToToday: 0,
          statusLabel: `DONE ${formatDayDDMMYYYY(doneDay)}`,
        },
      };
    }

    const isOverdueOnce = task.startDate < logicalToday;
    const statusLabel = isOverdueOnce
      ? `CARRIED FROM ${formatDayDDMMYYYY(task.startDate)}`
      : task.startDate === logicalToday
        ? 'DUE TODAY'
        : `STARTS ${formatDayDDMMYYYY(task.startDate)}`;
    return {
      isOverdueOnce,
      summary: {
        id: task.id,
        title: task.title,
        milestoneTitle,
        type: task.type,
        minutes: task.minutes,
        startDate: task.startDate,
        endDate: task.endDate,
        timesPerWeek: null,
        doneCount: 0,
        plannedUpToToday,
        missedUpToToday: isOverdueOnce ? 1 : 0,
        statusLabel,
      },
    };
  }

  if (task.type === 'daily') {
    const upToTodayEnd = logicalToday < effectiveEnd ? logicalToday : effectiveEnd;
    const plannedUpToToday =
      task.startDate <= upToTodayEnd ? countDaysInclusive(task.startDate, upToTodayEnd) : 0;
    let doneInWindow = 0;
    for (const day of doneDays) {
      if (day >= task.startDate && day <= upToTodayEnd) doneInWindow += 1;
    }

    const pastEnd = yesterday < effectiveEnd ? yesterday : effectiveEnd;
    const pastPlanned =
      task.startDate <= pastEnd ? countDaysInclusive(task.startDate, pastEnd) : 0;
    let pastDone = 0;
    for (const day of doneDays) {
      if (day >= task.startDate && day <= pastEnd) pastDone += 1;
    }
    const missedUpToToday = Math.max(0, pastPlanned - pastDone);

    const statusLabel =
      logicalToday < task.startDate
        ? `STARTS ${formatDayDDMMYYYY(task.startDate)}`
        : logicalToday > effectiveEnd
          ? `ENDED · ${doneCount} DONE`
          : `${doneInWindow}/${plannedUpToToday} DONE`;

    return {
      isOverdueOnce: false,
      summary: {
        id: task.id,
        title: task.title,
        milestoneTitle,
        type: task.type,
        minutes: task.minutes,
        startDate: task.startDate,
        endDate: task.endDate,
        timesPerWeek: null,
        doneCount,
        plannedUpToToday,
        missedUpToToday,
        statusLabel,
      },
    };
  }

  // Weekly task
  const target = task.timesPerWeek ?? 1;
  const weekDone = getWeeklyCompletionsInWeek(store.logs, task.id, logicalToday);
  const upToTodayEnd = logicalToday < effectiveEnd ? logicalToday : effectiveEnd;
  let plannedUpToToday = 0;
  let missedUpToToday = 0;

  if (task.startDate <= upToTodayEnd) {
    let weekStart = getWeekStartMonday(task.startDate);
    const lastWeekStart = getWeekStartMonday(upToTodayEnd);
    while (weekStart <= lastWeekStart) {
      const weekEnd = getWeekEndSunday(weekStart);
      const overlapStart = weekStart > task.startDate ? weekStart : task.startDate;
      const overlapEnd = weekEnd < upToTodayEnd ? weekEnd : upToTodayEnd;
      const activeDays = countDaysInclusive(overlapStart, overlapEnd);
      const weekPlanned = Math.min(target, activeDays);
      plannedUpToToday += weekPlanned;

      if (weekEnd < logicalToday) {
        let weekCompleted = 0;
        for (const day of doneDays) {
          if (day >= overlapStart && day <= overlapEnd) weekCompleted += 1;
        }
        missedUpToToday += Math.max(0, weekPlanned - weekCompleted);
      }

      weekStart = addDays(weekStart, 7);
    }
  }

  const statusLabel =
    logicalToday < task.startDate
      ? `STARTS ${formatDayDDMMYYYY(task.startDate)}`
      : logicalToday > effectiveEnd
        ? `ENDED · ${doneCount} DONE`
        : `THIS WK ${weekDone}/${target} · TOTAL ${doneCount}`;

  return {
    isOverdueOnce: false,
    summary: {
      id: task.id,
      title: task.title,
      milestoneTitle,
      type: task.type,
      minutes: task.minutes,
      startDate: task.startDate,
      endDate: task.endDate,
      timesPerWeek: target,
      doneCount,
      plannedUpToToday,
      missedUpToToday,
      statusLabel,
    },
  };
}

/**
 * Build a concise snapshot of a Goal's saved progress, active structure,
 * and recent 14-day execution/missed status for replanning.
 */
export function buildGoalReplanSummary(
  store: TasksStore,
  goal: Goal,
  logicalToday: string
): GoalReplanSummary {
  const progress = computeGoalProgress(store, goal);

  const activeMilestones = store.milestones
    .filter((m) => m.goalId === goal.id && m.deletedAt === null)
    .slice()
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));

  const milestoneById = new Map<string, Milestone>();
  for (const ms of activeMilestones) {
    milestoneById.set(ms.id, ms);
  }

  const activeTasks = store.tasks
    .filter((t) => t.goalId === goal.id && t.deletedAt === null)
    .slice()
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.createdAt.localeCompare(b.createdAt));

  const doneDaysByTaskId = new Map<string, Set<string>>();
  const windowStart14d = addDays(logicalToday, -13);
  const yesterday = addDays(logicalToday, -1);
  let recent14dDone = 0;

  for (const log of store.logs) {
    if (!isLogActive(log)) continue;
    let set = doneDaysByTaskId.get(log.taskId);
    if (!set) {
      set = new Set<string>();
      doneDaysByTaskId.set(log.taskId, set);
    }
    set.add(log.day);

    if (log.goalId === goal.id && log.day >= windowStart14d && log.day <= logicalToday) {
      recent14dDone += 1;
    }
  }

  // Count missed due items for this goal over past 13 days + carried overdue once items
  let recent14dMissed = 0;
  const recentMissedTitles: string[] = [];
  const seenMissedTitle = new Set<string>();

  for (let offset = 1; offset <= 13; offset += 1) {
    const day = addDays(logicalToday, -offset);
    if (day > yesterday) continue;
    for (const task of activeTasks) {
      if (task.startDate > day) continue;
      if (task.type === 'weekly') continue;
      const doneDays = doneDaysByTaskId.get(task.id);
      if (doneDays?.has(day)) continue;
      if (task.type === 'once') {
        if (day !== task.startDate) continue;
        const doneDay = getOnceCompletionDay(store.logs, task.id, day);
        if (doneDay !== null) continue;
      } else if (task.endDate !== null && day > task.endDate) {
        continue;
      }
      recent14dMissed += 1;
      if (!seenMissedTitle.has(task.title) && recentMissedTitles.length < 4) {
        seenMissedTitle.add(task.title);
        recentMissedTitles.push(task.title);
      }
    }
  }

  let overdueOnceCount = 0;
  const tasksByMilestone = new Map<string, GoalReplanTaskSummary[]>();
  const directTasks: GoalReplanTaskSummary[] = [];

  for (const task of activeTasks) {
    const ms = task.milestoneId ? milestoneById.get(task.milestoneId) ?? null : null;
    const doneDays = doneDaysByTaskId.get(task.id) ?? new Set<string>();
    const res = summarizeGoalTask(
      task,
      ms ? ms.title : null,
      goal.deadline,
      logicalToday,
      store,
      doneDays
    );
    if (res.isOverdueOnce) overdueOnceCount += 1;

    if (ms) {
      const bucket = tasksByMilestone.get(ms.id);
      if (bucket) bucket.push(res.summary);
      else tasksByMilestone.set(ms.id, [res.summary]);
    } else {
      directTasks.push(res.summary);
    }
  }

  const milestones: GoalReplanMilestoneSummary[] = activeMilestones.map((ms) => ({
    title: ms.title,
    order: ms.order,
    tasks: tasksByMilestone.get(ms.id) ?? [],
  }));

  return {
    goalId: goal.id,
    goalTitle: goal.title,
    deadline: goal.deadline,
    today: logicalToday,
    progress,
    milestoneCount: activeMilestones.length,
    taskCount: activeTasks.length,
    overdueOnceCount,
    recent14dDone,
    recent14dMissed,
    recentMissedTitles,
    milestones,
    directTasks,
  };
}

function formatReplanTaskLine(t: GoalReplanTaskSummary): string {
  const sched =
    t.type === 'once'
      ? `once, ${t.minutes}m, on ${formatDayDDMMYYYY(t.startDate)}`
      : t.type === 'daily'
        ? `daily, ${t.minutes}m, ${t.endDate ? `${formatDayDDMMYYYY(t.startDate)}–${formatDayDDMMYYYY(t.endDate)}` : `from ${formatDayDDMMYYYY(t.startDate)}`}`
        : `weekly ${t.timesPerWeek ?? 1}/wk, ${t.minutes}m, ${t.endDate ? `${formatDayDDMMYYYY(t.startDate)}–${formatDayDDMMYYYY(t.endDate)}` : `from ${formatDayDDMMYYYY(t.startDate)}`}`;
  return `  - ${t.title} (${sched}) [${t.statusLabel}]`;
}

export function buildReplanPrompt(
  input: PlanPromptInput,
  summary: GoalReplanSummary
): string {
  const todayText = formatDayDDMMYYYY(input.today);
  const deadlineText = formatDayDDMMYYYY(input.deadline);
  const descriptionText = input.description.trim() || 'Not specified.';
  const sampleJson = buildSamplePlanJson(input.today, input.deadline);

  const scheduleLines: string[] = [];
  summary.milestones.forEach((ms, idx) => {
    scheduleLines.push(`Milestone ${idx + 1}: ${ms.title}`);
    if (ms.tasks.length === 0) {
      scheduleLines.push('  - (no active tasks)');
    } else {
      for (const task of ms.tasks) {
        scheduleLines.push(formatReplanTaskLine(task));
      }
    }
  });

  if (summary.directTasks.length > 0) {
    scheduleLines.push('Direct tasks (no milestone):');
    for (const task of summary.directTasks) {
      scheduleLines.push(formatReplanTaskLine(task));
    }
  }

  if (scheduleLines.length === 0) {
    scheduleLines.push('- No active milestones or tasks yet.');
  }

  const recentSummaryParts = [
    `${summary.recent14dDone} completed`,
    `${summary.recent14dMissed} missed due items`,
  ];
  if (summary.overdueOnceCount > 0) {
    recentSummaryParts.push(`${summary.overdueOnceCount} overdue one-off carried forward`);
  }
  const missedSample =
    summary.recentMissedTitles.length > 0
      ? `- Recently missed tasks: ${summary.recentMissedTitles.join(', ')}`
      : null;

  return [
    'You are a realistic planner helping me replan an in-progress goal.',
    '',
    'My updated details:',
    `- Goal: ${summary.goalTitle}`,
    `- Outcome: ${input.outcome.trim()}`,
    `- Today: ${todayText}`,
    `- Deadline: ${deadlineText}`,
    `- Saved deadline before replan: ${formatDayDDMMYYYY(summary.deadline)}`,
    `- Time available for tasks: ${Math.round(input.dailyMinutes)} minutes per day`,
    `- Description / current level / context: ${descriptionText}`,
    '',
    'Current progress & recent activity:',
    `- Overall progress: ${summary.progress.completed} / ${summary.progress.planned} planned (${summary.progress.percent}%)`,
    `- Last 14 days: ${recentSummaryParts.join(', ')}`,
    ...(missedSample ? [missedSample] : []),
    '',
    'Current milestones & tasks:',
    ...scheduleLines,
    '',
    'Two-step instructions:',
    '1. First, ask me a few short clarifying questions (about what caused any misses/blockers, which existing tasks to keep, split, drop, or reschedule, and my realistic capacity from today onward). Wait for my answers before outputting the plan.',
    '2. Once I answer, reply with ONLY one valid JSON object and no other text (no markdown prose around it) representing the UPDATED remaining schedule from Today onward (do not re-schedule completed one-off tasks).',
    '',
    'Replanning rules:',
    '- Return 1 to 6 milestones in order covering the remaining work cleanly.',
    '- Give each milestone small, concrete tasks that start with a verb and have a clear finish.',
    '- Mark each task as "once", "daily", or "weekly".',
    '- Tasks due on any single day must fit my daily time available, with no more than 5 tasks due on any single day.',
    '- Leave slack for missed days and adjust scope if behind.',
    '- If the outcome does not fit the deadline, plan what does fit and explain in "note".',
    '- Use DD/MM/YYYY for EVERY date strictly (never YYYY-MM-DD or MM/DD/YYYY).',
    '- For a "once" task, "start" is its scheduled day and "end" MUST equal "start".',
    '- For a "weekly" task, include "timesPerWeek" as an integer from 1 to 6. Omit "timesPerWeek" for "once" and "daily" tasks.',
    '- Every "minutes" value must be a whole number between 1 and 600.',
    '',
    'Sample JSON schema to follow strictly:',
    sampleJson,
  ].join('\n');
}

export function buildFixPrompt(
  rawReply: string,
  errors: string[],
  input: PlanPromptInput
): string {
  const sampleJson = buildSamplePlanJson(input.today, input.deadline);
  const errorLines = errors.map((e, i) => `${i + 1}. ${e}`).join('\n');

  return [
    'Your previous plan JSON was invalid. Fix every issue below and reply with ONLY one valid JSON object and no other text.',
    '',
    'Issues found:',
    errorLines,
    '',
    'Required format rules:',
    '- Top-level object with: "version" (number 1), "goal" (non-empty string), "note" (string, may be empty), "milestones" (array of 1 to 6 items).',
    '- Each milestone has "title" (non-empty string) and "tasks" (non-empty array).',
    '- Each task has "title" (non-empty string), "type" ("once", "daily", or "weekly"), "minutes" (integer 1-600), "start" (DD/MM/YYYY), "end" (DD/MM/YYYY).',
    '- Use DD/MM/YYYY strictly for all dates (never YYYY-MM-DD or MM/DD/YYYY).',
    '- For "once" tasks, "end" MUST equal "start".',
    '- For "weekly" tasks, "timesPerWeek" MUST be an integer 1 to 6. Omit it for "once" and "daily".',
    '',
    'Sample JSON schema:',
    sampleJson,
    '',
    'Previous reply to fix:',
    rawReply.trim(),
  ].join('\n');
}

function findBalancedJsonSlice(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return null;
}

/**
 * Extract the JSON object from raw pasted text, even when wrapped in markdown code fences or prose.
 */
export function extractJsonObject(
  rawText: string
): { ok: true; value: unknown } | { ok: false; error: string } {
  const cleaned = String(rawText ?? '').trim();
  if (!cleaned) {
    return { ok: false, error: 'Paste the AI reply first.' };
  }

  // Prefer fenced code block contents when present
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(cleaned)) !== null) {
    const candidate = findBalancedJsonSlice(match[1]);
    if (!candidate) continue;
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch {
      // Keep scanning other blocks or fall back to full text
    }
  }

  const candidate = findBalancedJsonSlice(cleaned);
  if (!candidate) {
    return { ok: false, error: 'No JSON object found in pasted text.' };
  }

  try {
  return { ok: true, value: JSON.parse(candidate) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Syntax error';
    return { ok: false, error: `Invalid JSON syntax: ${msg}` };
  }
}

export function buildReplanContextJson(
  summary: GoalReplanSummary | null | undefined
): GeminiPlanGenerationPayload['replanContext'] {
  if (!summary) return null;
  const mapTask = (t: GoalReplanTaskSummary) => ({
    title: t.title,
    type: t.type,
    minutes: t.minutes,
    start: formatDayDDMMYYYY(t.startDate),
    end: t.endDate ? formatDayDDMMYYYY(t.endDate) : null,
    timesPerWeek: t.timesPerWeek,
    status: t.statusLabel,
  });

  return {
    goalTitle: summary.goalTitle,
    savedDeadline: formatDayDDMMYYYY(summary.deadline),
    progress: summary.progress,
    last14Days: {
      completed: summary.recent14dDone,
      missed: summary.recent14dMissed,
      overdueOneOff: summary.overdueOnceCount,
    },
    milestones: summary.milestones.map((ms) => ({
      title: ms.title,
      tasks: ms.tasks.map(mapTask),
    })),
    directTasks: summary.directTasks.map(mapTask),
  };
}

export function buildGeminiQuestionsPayload(
  input: PlanPromptInput,
  summary?: GoalReplanSummary | null
): {
  mode: PlanPromptKind;
  goal: GeminiPlanGenerationPayload['goal'];
  replanContext: GeminiPlanGenerationPayload['replanContext'];
} {
  return {
    mode: summary ? 'replan' : 'new',
    goal: {
      outcome: input.outcome.trim(),
      today: formatDayDDMMYYYY(input.today),
      deadline: formatDayDDMMYYYY(input.deadline),
      dailyMinutes: Math.round(input.dailyMinutes),
      description: input.description.trim() || 'Not specified.',
    },
    replanContext: buildReplanContextJson(summary),
  };
}

export function buildGeminiGenerationPayload(
  input: PlanPromptInput,
  qaPairs: PlanQuestionAnswerPair[],
  additionalDetails: string,
  summary?: GoalReplanSummary | null
): GeminiPlanGenerationPayload {
  return {
    mode: summary ? 'replan' : 'new',
    goal: {
      outcome: input.outcome.trim(),
      today: formatDayDDMMYYYY(input.today),
      deadline: formatDayDDMMYYYY(input.deadline),
      dailyMinutes: Math.round(input.dailyMinutes),
      description: input.description.trim() || 'Not specified.',
    },
    replanContext: buildReplanContextJson(summary),
    clarifyingQuestionsAndAnswers: qaPairs.map((pair, idx) => ({
      id: pair.id.trim() || `q${idx + 1}`,
      question: pair.question.trim(),
      answer: pair.answer.trim(),
    })),
    additionalDetails: additionalDetails.trim(),
  };
}

export function parseAndValidateQuestionsJson(
  rawOrObj: unknown,
  minCount = 4
): { ok: true; questions: PlanQuestionItem[] } | { ok: false; error: string } {
  let value: unknown = rawOrObj;
  if (typeof rawOrObj === 'string') {
    const extracted = extractJsonObject(rawOrObj);
    if (!extracted.ok) {
      return { ok: false, error: extracted.error };
    }
    value = extracted.value;
  }

  if (!isPlainObject(value) || !Array.isArray(value.questions)) {
    return { ok: false, error: 'Questions JSON must contain a "questions" array.' };
  }

  const questions: PlanQuestionItem[] = [];
  value.questions.forEach((rawItem, idx) => {
    if (typeof rawItem === 'string') {
      const qText = rawItem.trim();
      if (qText) {
        questions.push({
          id: `q${idx + 1}`,
          question: qText,
          placeholder: 'Your answer...',
        });
      }
      return;
    }

    if (!isPlainObject(rawItem)) return;
    const qText = typeof rawItem.question === 'string' ? rawItem.question.trim() : '';
    if (!qText) return;
    const idRaw = typeof rawItem.id === 'string' && rawItem.id.trim() ? rawItem.id.trim() : `q${idx + 1}`;
    const placeholderRaw =
      typeof rawItem.placeholder === 'string' && rawItem.placeholder.trim()
        ? rawItem.placeholder.trim()
        : 'Your answer...';
    questions.push({
      id: idRaw,
      question: qText,
      placeholder: placeholderRaw,
    });
  });

  if (questions.length < minCount) {
    return {
      ok: false,
      error: `Expected at least ${minCount} clarifying questions (got ${questions.length}).`,
    };
  }

  return { ok: true, questions };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Strictly validate every field of a parsed plan JSON object.
 * Dates MUST be strict DD/MM/YYYY strings.
 */
export function validatePlanJson(parsed: unknown): PlanValidationResult {
  const errors: string[] = [];

  if (!isPlainObject(parsed)) {
    return { ok: false, errors: ['Root value must be a JSON object.'] };
  }

  if (parsed.version !== 1) {
    errors.push(`"version" must be the number 1 (got ${JSON.stringify(parsed.version)}).`);
  }

  const goal = typeof parsed.goal === 'string' ? parsed.goal.trim() : '';
  if (!goal) {
    errors.push('"goal" must be a non-empty string.');
  }

  let note = '';
  if (parsed.note === undefined || parsed.note === null) {
    note = '';
  } else if (typeof parsed.note === 'string') {
    note = parsed.note.trim();
  } else {
    errors.push('"note" must be a string.');
  }

  if (!Array.isArray(parsed.milestones)) {
    errors.push('"milestones" must be an array.');
    return { ok: false, errors };
  }

  if (parsed.milestones.length < 1 || parsed.milestones.length > 6) {
    errors.push(`"milestones" must contain 1 to 6 items (got ${parsed.milestones.length}).`);
  }

  const milestones: PlanDraftMilestone[] = [];

  parsed.milestones.forEach((rawMs, mIdx) => {
    const mNum = mIdx + 1;
    if (!isPlainObject(rawMs)) {
      errors.push(`Milestone ${mNum} must be an object.`);
      return;
    }

    const msTitle = typeof rawMs.title === 'string' ? rawMs.title.trim() : '';
    if (!msTitle) {
      errors.push(`Milestone ${mNum} "title" must be a non-empty string.`);
    }

    if (!Array.isArray(rawMs.tasks) || rawMs.tasks.length === 0) {
      errors.push(`Milestone ${mNum} "tasks" must be a non-empty array.`);
      return;
    }

    const tasks: PlanDraftTask[] = [];
    rawMs.tasks.forEach((rawTask, tIdx) => {
      const ref = `Task ${mNum}.${tIdx + 1}`;
      if (!isPlainObject(rawTask)) {
        errors.push(`${ref} must be an object.`);
        return;
      }

      const tTitle = typeof rawTask.title === 'string' ? rawTask.title.trim() : '';
      if (!tTitle) {
        errors.push(`${ref} "title" must be a non-empty string.`);
      }

      const rawType = typeof rawTask.type === 'string' ? rawTask.type.trim().toLowerCase() : '';
      const validType = VALID_TASK_TYPES.has(rawType as TaskType);
      if (!validType) {
        errors.push(`${ref} "type" must be "once", "daily", or "weekly".`);
      }

      const minutes = rawTask.minutes;
      if (
        typeof minutes !== 'number' ||
        !Number.isInteger(minutes) ||
        minutes < 1 ||
        minutes > 600
      ) {
        errors.push(`${ref} "minutes" must be an integer between 1 and 600.`);
      }

      const startIso = parseStrictDDMMYYYYToISO(rawTask.start);
      if (!startIso) {
        errors.push(
          `${ref} "start" must use DD/MM/YYYY (got ${JSON.stringify(rawTask.start)}).`
        );
      }

      const endIso = parseStrictDDMMYYYYToISO(rawTask.end);
      if (!endIso) {
        errors.push(
          `${ref} "end" must use DD/MM/YYYY (got ${JSON.stringify(rawTask.end)}).`
        );
      }

      if (startIso && endIso) {
        if (rawType === 'once' && endIso !== startIso) {
          errors.push(`${ref} is "once", so "end" must equal "start".`);
        } else if (rawType !== 'once' && endIso < startIso) {
          errors.push(`${ref} "end" cannot be before "start".`);
        }
      }

      let timesPerWeek: number | null = null;
      if (rawType === 'weekly') {
        const tpw = rawTask.timesPerWeek;
        if (typeof tpw !== 'number' || !Number.isInteger(tpw) || tpw < 1 || tpw > 6) {
          errors.push(`${ref} "timesPerWeek" must be an integer from 1 to 6 for weekly tasks.`);
        } else {
          timesPerWeek = tpw;
        }
      } else if (rawTask.timesPerWeek !== undefined && rawTask.timesPerWeek !== null) {
        errors.push(`${ref} must omit "timesPerWeek" unless type is "weekly".`);
      }

      if (tTitle && validType && typeof minutes === 'number' && startIso && endIso) {
        tasks.push({
          title: tTitle,
          type: rawType as TaskType,
          minutes,
          start: startIso,
          end: rawType === 'once' ? startIso : endIso,
          timesPerWeek: rawType === 'weekly' ? timesPerWeek : null,
        });
      }
    });

    milestones.push({
      title: msTitle,
      tasks,
    });
  });

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    draft: {
      version: 1,
      goal,
      note,
      milestones,
    },
  };
}

/**
 * Convenience helper combining extraction + validation on raw pasted text.
 */
export function parseAndValidatePlanText(rawText: string): PlanValidationResult {
  const extracted = extractJsonObject(rawText);
  if (!extracted.ok) {
    return { ok: false, errors: [extracted.error] };
  }
  return validatePlanJson(extracted.value);
}

/**
 * Re-validate an in-memory editable preview draft right before IMPORT.
 */
export function validatePlanDraft(draft: PlanDraft): string[] {
  const errors: string[] = [];
  if (draft.milestones.length === 0) {
    errors.push('Keep at least 1 milestone.');
    return errors;
  }

  draft.milestones.forEach((ms, mIdx) => {
    const mNum = mIdx + 1;
    if (!ms.title.trim()) {
      errors.push(`Milestone ${mNum} title required.`);
    }
    if (ms.tasks.length === 0) {
      errors.push(`Milestone ${mNum} needs at least 1 task.`);
    }
    ms.tasks.forEach((t, tIdx) => {
      const ref = `Task ${mNum}.${tIdx + 1}`;
      if (!t.title.trim()) errors.push(`${ref} title required.`);
      if (!VALID_TASK_TYPES.has(t.type)) errors.push(`${ref} invalid type.`);
      if (!Number.isInteger(t.minutes) || t.minutes < 1 || t.minutes > 600) {
        errors.push(`${ref} minutes must be 1–600.`);
      }
      if (!isValidDayString(t.start)) errors.push(`${ref} start must be DD/MM/YYYY.`);
      if (!isValidDayString(t.end)) errors.push(`${ref} end must be DD/MM/YYYY.`);
      if (isValidDayString(t.start) && isValidDayString(t.end)) {
        if (t.type === 'once' && t.end !== t.start) {
          errors.push(`${ref} end must equal start for once.`);
        } else if (t.type !== 'once' && t.end < t.start) {
          errors.push(`${ref} end before start.`);
        }
      }
      if (
        t.type === 'weekly' &&
        (t.timesPerWeek === null ||
          !Number.isInteger(t.timesPerWeek) ||
          t.timesPerWeek < 1 ||
          t.timesPerWeek > 6)
      ) {
        errors.push(`${ref} weekly target must be 1–6.`);
      }
    });
  });

  return errors;
}

/**
 * Non-blocking check flagging any day where scheduled once+daily tasks exceed 5 tasks or dailyMinutes.
 */
export function checkDailyPlanLoad(
  draft: PlanDraft,
  dailyMinutes: number
): PlanLoadWarning[] {
  const allTasks = draft.milestones.flatMap((m) => m.tasks);
  if (allTasks.length === 0) return [];

  let minDay = '';
  let maxDay = '';
  for (const t of allTasks) {
    if (t.type === 'weekly') continue;
    if (!isValidDayString(t.start) || !isValidDayString(t.end)) continue;
    if (!minDay || t.start < minDay) minDay = t.start;
    if (!maxDay || t.end > maxDay) maxDay = t.end;
  }

  if (!minDay || !maxDay) return [];

  const warnings: PlanLoadWarning[] = [];
  let cursor = minDay;
  let guard = 0;

  while (cursor <= maxDay && guard < 366) {
    let taskCount = 0;
    let totalMinutes = 0;

    for (const t of allTasks) {
      if (t.type === 'once' && t.start === cursor) {
        taskCount += 1;
        totalMinutes += t.minutes;
      } else if (t.type === 'daily' && t.start <= cursor && t.end >= cursor) {
        taskCount += 1;
        totalMinutes += t.minutes;
      }
    }

    const exceedsCount = taskCount > 5;
    const exceedsMinutes = totalMinutes > dailyMinutes;
    if (exceedsCount || exceedsMinutes) {
      warnings.push({
        day: cursor,
        taskCount,
        totalMinutes,
        exceedsCount,
        exceedsMinutes,
      });
    }

    cursor = addDays(cursor, 1);
    guard += 1;
  }

  return warnings;
}

/**
 * Atomically apply an imported plan to a goal (append or non-destructive replace).
 * Always preserves past completion logs.
 */
export function applyImportedPlan(
  store: TasksStore,
  goalId: string,
  draft: PlanDraft,
  meta: Pick<PlanPromptInput, 'outcome' | 'deadline' | 'dailyMinutes' | 'description'>,
  mode: PlanImportMode,
  now: Date = new Date()
): { store: TasksStore; snapshot: TasksStore } {
  const snapshot = store;
  const ts = now.toISOString();

  const updatedGoals = store.goals.map((g) =>
    g.id === goalId
      ? {
          ...g,
          deadline: meta.deadline,
          outcome: meta.outcome.trim() || null,
          dailyMinutes: Math.round(meta.dailyMinutes),
          description: meta.description.trim() || null,
          updatedAt: ts,
        }
      : g
  );

  const baseMilestones = store.milestones.map((m) =>
    mode === 'replace' && m.goalId === goalId && m.deletedAt === null
      ? { ...m, deletedAt: ts, updatedAt: ts }
      : m
  );

  const baseTasks = store.tasks.map((t) =>
    mode === 'replace' && t.goalId === goalId && t.deletedAt === null
      ? { ...t, deletedAt: ts, updatedAt: ts }
      : t
  );

  const existingMaxOrder =
    mode === 'replace'
      ? 0
      : store.milestones
          .filter((m) => m.goalId === goalId && m.deletedAt === null)
          .reduce((max, m) => Math.max(max, m.order), 0);

  const newMilestones: Milestone[] = [];
  const newTasks: Task[] = [];

  draft.milestones.forEach((msDraft, idx) => {
    const msId = makeId('ms');
    newMilestones.push({
      id: msId,
      goalId,
      title: msDraft.title.trim(),
      order: existingMaxOrder + idx + 1,
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
    });

    for (const tDraft of msDraft.tasks) {
      const cleanEnd = tDraft.type === 'once' ? tDraft.start : tDraft.end;
      newTasks.push({
        id: makeId('task'),
        goalId,
        milestoneId: msId,
        title: tDraft.title.trim(),
        type: tDraft.type,
        minutes: Math.round(tDraft.minutes),
        startDate: tDraft.start,
        endDate: cleanEnd,
        timesPerWeek: tDraft.type === 'weekly' ? tDraft.timesPerWeek : null,
        createdAt: ts,
        updatedAt: ts,
        deletedAt: null,
      });
    }
  });

  return {
    snapshot,
    store: {
      ...store,
      goals: updatedGoals,
      milestones: [...baseMilestones, ...newMilestones],
      tasks: [...baseTasks, ...newTasks],
    },
  };
}
