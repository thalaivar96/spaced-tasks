import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFullYearHeatMap,
  buildHeatMapPage,
  computeGoalProgress,
  computeHeatMapShade,
  evaluateDayActivity,
  HEATMAP_PAGE_COUNT,
} from '../src/domain/analytics.ts';
import {
  applyImportedPlan,
  buildFixPrompt,
  buildGeminiGenerationPayload,
  buildGeminiQuestionsPayload,
  buildGoalReplanSummary,
  buildPlannerPrompt,
  buildReplanPrompt,
  checkDailyPlanLoad,
  parseAndValidatePlanText,
  parseAndValidateQuestionsJson,
} from '../src/domain/plan.ts';
import {
  formatDateInputAutoSlash,
  formatDayDDMMYYYY,
  getLogicalDay,
  getWeekEndSunday,
  getWeekStartMonday,
  parseDDMMYYYYToISO,
} from '../src/domain/dates.ts';
import { getTodaySummary, getTodayTodos } from '../src/domain/schedule.ts';
import {
  TODO_AUTO_DELETE_MS,
  addGoal,
  addMilestone,
  addTask,
  addTodo,
  clearCompletedTodos,
  convertTodoToGoalTask,
  createEmptyStore,
  getNextCompletedTodoExpiryMs,
  pruneExpiredCompletedTodos,
  reconcileStoreCommit,
  removeTaskLogById,
  softDeleteTask,
  softDeleteTodo,
  toggleTaskLog,
  toggleTodo,
  toggleTodoPin,
  updateTask,
  updateTodo,
  validateGoalInput,
  validateTaskInput,
  validateTodoInput,
} from '../src/domain/store.ts';
import {
  decodeFirestoreTasksStore,
  decodeFirestoreTodosDoc,
  encodeFirestoreTasksStore,
  encodeFirestoreTodosDoc,
  isCloudSyncEnabled,
  mergeTasksStores,
  syncPreferencesWithRtdb,
  syncTasksStoreWithFirestore,
  syncTodosWithFirestore,
  syncUserSession,
} from '../src/domain/sync.ts';

test('4 AM day cutoff counts 1:00 AM and 3:59 AM as previous day, 4:00 AM as new day', () => {
  assert.equal(getLogicalDay(new Date(2026, 11, 28, 1, 0, 0)), '2026-12-27');
  assert.equal(getLogicalDay(new Date(2026, 11, 28, 3, 59, 59)), '2026-12-27');
  assert.equal(getLogicalDay(new Date(2026, 11, 28, 4, 0, 0)), '2026-12-28');
  assert.equal(formatDayDDMMYYYY('2026-12-27'), '27/12/2026');
});

test('DD/MM/YYYY parsing and auto-slash formatting reject invalid calendar dates', () => {
  assert.equal(parseDDMMYYYYToISO('27/12/2026'), '2026-12-27');
  assert.equal(parseDDMMYYYYToISO('29/02/2024'), '2024-02-29');
  assert.equal(parseDDMMYYYYToISO('29/02/2026'), null);
  assert.equal(parseDDMMYYYYToISO('12/27/2026'), null);
  assert.equal(formatDateInputAutoSlash('27122026'), '27/12/2026');
});

test('Monday-first week bounds group Sunday with previous Monday', () => {
  assert.equal(getWeekStartMonday('2026-12-27'), '2026-12-21');
  assert.equal(getWeekEndSunday('2026-12-27'), '2026-12-27');
  assert.equal(getWeekStartMonday('2026-12-28'), '2026-12-28');
  assert.equal(getWeekEndSunday('2026-12-28'), '2027-01-03');
});

test('once task carries forward until done, stays untickable on completion day, then hides', () => {
  let store = createEmptyStore();
  const g = addGoal(store, { title: 'Ship app', deadline: '2026-12-31' });
  store = g.store;
  const t = addTask(store, {
    goalId: g.goal.id,
    milestoneId: null,
    title: 'Draft notes',
    type: 'once',
    minutes: 15,
    startDate: '2026-12-25',
    endDate: '2026-12-25',
    timesPerWeek: null,
  });
  store = t.store;

  const beforeTick = getTodaySummary(store, '2026-12-27');
  assert.equal(beforeTick.totalCount, 1);
  assert.equal(beforeTick.doneCount, 0);
  assert.equal(beforeTick.groups[0].items[0].carriedFromDay, '2026-12-25');

  store = toggleTaskLog(store, t.task.id, '2026-12-27').store;
  const sameDay = getTodaySummary(store, '2026-12-27');
  assert.equal(sameDay.totalCount, 1);
  assert.equal(sameDay.doneCount, 1);

  const nextDay = getTodaySummary(store, '2026-12-28');
  assert.equal(nextDay.totalCount, 0);
});

test('daily task does not carry forward missed days and stops after endDate', () => {
  let store = createEmptyStore();
  const g = addGoal(store, { title: 'Read', deadline: '2026-12-31' });
  store = g.store;
  const t = addTask(store, {
    goalId: g.goal.id,
    milestoneId: null,
    title: 'Read 10 pages',
    type: 'daily',
    minutes: 20,
    startDate: '2026-12-25',
    endDate: '2026-12-27',
    timesPerWeek: null,
  });
  store = t.store;

  assert.equal(getTodaySummary(store, '2026-12-26').totalCount, 1);
  assert.equal(getTodaySummary(store, '2026-12-27').totalCount, 1);
  assert.equal(getTodaySummary(store, '2026-12-28').totalCount, 0);
});

test('weekly task hides once target met in Mon-Sun week and resets Monday', () => {
  let store = createEmptyStore();
  const g = addGoal(store, { title: 'Fitness', deadline: '2027-01-31' });
  store = g.store;
  const t = addTask(store, {
    goalId: g.goal.id,
    milestoneId: null,
    title: 'Run 5k',
    type: 'weekly',
    minutes: 30,
    startDate: '2026-12-21',
    endDate: null,
    timesPerWeek: 2,
  });
  store = t.store;

  store = toggleTaskLog(store, t.task.id, '2026-12-22').store;
  assert.equal(getTodaySummary(store, '2026-12-23').totalCount, 1);
  assert.equal(getTodaySummary(store, '2026-12-23').groups[0].items[0].weeklyDoneCount, 1);

  store = toggleTaskLog(store, t.task.id, '2026-12-24').store;
  assert.equal(getTodaySummary(store, '2026-12-24').doneCount, 1);
  assert.equal(getTodaySummary(store, '2026-12-25').totalCount, 0);
  assert.equal(getTodaySummary(store, '2026-12-27').totalCount, 0);

  assert.equal(getTodaySummary(store, '2026-12-28').totalCount, 1);
  assert.equal(getTodaySummary(store, '2026-12-28').groups[0].items[0].weeklyDoneCount, 0);
});

test('editing or deleting a task leaves past day activity logs unchanged', () => {
  let store = createEmptyStore();
  const g = addGoal(store, { title: 'Learn', deadline: '2027-01-31' });
  store = g.store;
  const ms = addMilestone(store, g.goal.id, 'Foundations');
  store = ms.store;
  const t = addTask(store, {
    goalId: g.goal.id,
    milestoneId: ms.milestone.id,
    title: 'Practice scales',
    type: 'daily',
    minutes: 25,
    startDate: '2026-12-20',
    endDate: null,
    timesPerWeek: null,
  });
  store = t.store;

  store = toggleTaskLog(store, t.task.id, '2026-12-26', new Date(2026, 11, 26, 20, 0, 0)).store;

  store = updateTask(store, t.task.id, {
    goalId: g.goal.id,
    milestoneId: ms.milestone.id,
    title: 'Practice arpeggios',
    type: 'daily',
    minutes: 45,
    startDate: '2026-12-20',
    endDate: null,
    timesPerWeek: null,
  });
  store = softDeleteTask(store, t.task.id).store;

  const detail = evaluateDayActivity(store, '2026-12-26', '2026-12-27');
  assert.equal(detail.doneCount, 1);
  assert.equal(detail.doneItems[0].title, 'Practice scales');
  assert.equal(detail.doneItems[0].minutes, 25);
});

test('goal progress counts planned occurrences up to deadline with partial-week weekly cap', () => {
  let store = createEmptyStore();
  // Deadline Wed 2026-12-30
  const g = addGoal(store, { title: 'Launch', deadline: '2026-12-30' });
  store = g.store;

  // once: 1 planned
  const tOnce = addTask(store, {
    goalId: g.goal.id,
    milestoneId: null,
    title: 'Publish release',
    type: 'once',
    minutes: 30,
    startDate: '2026-12-25',
    endDate: '2026-12-25',
    timesPerWeek: null,
  });
  store = tOnce.store;

  // daily 25..28 = 4 planned
  const tDaily = addTask(store, {
    goalId: g.goal.id,
    milestoneId: null,
    title: 'Write tests',
    type: 'daily',
    minutes: 20,
    startDate: '2026-12-25',
    endDate: '2026-12-28',
    timesPerWeek: null,
  });
  store = tDaily.store;

  // weekly 5/wk starting Sat 2026-12-26 through Wed 2026-12-30:
  // Week 1 (21..27): active Sat+Sun = 2 days -> min(5, 2) = 2 planned
  // Week 2 (28..03): active Mon+Tue+Wed = 3 days -> min(5, 3) = 3 planned
  const tWeekly = addTask(store, {
    goalId: g.goal.id,
    milestoneId: null,
    title: 'Review code',
    type: 'weekly',
    minutes: 15,
    startDate: '2026-12-26',
    endDate: null,
    timesPerWeek: 5,
  });
  store = tWeekly.store;

  store = toggleTaskLog(store, tOnce.task.id, '2026-12-26').store; // 1
  store = toggleTaskLog(store, tDaily.task.id, '2026-12-25').store; // 1
  store = toggleTaskLog(store, tDaily.task.id, '2026-12-26').store; // 2
  store = toggleTaskLog(store, tWeekly.task.id, '2026-12-26').store; // 1
  store = toggleTaskLog(store, tWeekly.task.id, '2026-12-27').store; // 2

  const progress = computeGoalProgress(store, g.goal);
  // Planned: 1 (once) + 4 (daily) + 2 + 3 (weekly) = 10
  // Completed: 1 + 2 + 2 = 5 -> 50%
  assert.equal(progress.planned, 10);
  assert.equal(progress.completed, 5);
  assert.equal(progress.percent, 50);
});

test('heat-map shading distinguishes none, missed, 4 shades, weekly, and carried once', () => {
  assert.equal(computeHeatMapShade(0, 0), 0);
  assert.equal(computeHeatMapShade(0, 4), 0);
  assert.equal(computeHeatMapShade(1, 4), 1);
  assert.equal(computeHeatMapShade(2, 4), 2);
  assert.equal(computeHeatMapShade(3, 4), 3);
  assert.equal(computeHeatMapShade(4, 4), 4);

  let store = createEmptyStore();
  const g = addGoal(store, { title: 'Study', deadline: '2026-12-31' });
  store = g.store;

  const tOnce = addTask(store, {
    goalId: g.goal.id,
    milestoneId: null,
    title: 'Submit form',
    type: 'once',
    minutes: 10,
    startDate: '2026-12-24',
    endDate: '2026-12-24',
    timesPerWeek: null,
  });
  store = tOnce.store;

  const tWeekly = addTask(store, {
    goalId: g.goal.id,
    milestoneId: null,
    title: 'Mock interview',
    type: 'weekly',
    minutes: 45,
    startDate: '2026-12-21',
    endDate: null,
    timesPerWeek: 2,
  });
  store = tWeekly.store;

  // Complete carried once on 2026-12-26 and weekly on 2026-12-27
  store = toggleTaskLog(store, tOnce.task.id, '2026-12-26').store;
  store = toggleTaskLog(store, tWeekly.task.id, '2026-12-27').store;

  const page = buildHeatMapPage(store, '2026-12-27', HEATMAP_PAGE_COUNT - 1);
  assert.equal(page.pageCount, 3);
  assert.equal(page.weeks.length, 18);

  const flat = page.weeks.flat();
  const dec23 = flat.find((c) => c.day === '2026-12-23')!;
  const dec24 = flat.find((c) => c.day === '2026-12-24')!;
  const dec25 = flat.find((c) => c.day === '2026-12-25')!;
  const dec26 = flat.find((c) => c.day === '2026-12-26')!;
  const dec27 = flat.find((c) => c.day === '2026-12-27')!;

  // Dec 23: nothing due (weekly doesn't count unless done)
  assert.equal(dec23.state, 'none');
  // Dec 24: once was scheduled -> missed
  assert.equal(dec24.state, 'missed');
  assert.equal(dec24.dueCount, 1);
  // Dec 25: intermediate carry-forward day -> nothing due
  assert.equal(dec25.state, 'none');
  // Dec 26: carried once completed -> due=1, done=1, shade=4
  assert.equal(dec26.state, 'done');
  assert.equal(dec26.shade, 4);
  // Dec 27: weekly done -> due=1, done=1, shade=4
  assert.equal(dec27.state, 'done');
  assert.equal(dec27.shade, 4);

  // Page 0 and Page 1 cover earlier 8 months (17 + 17 weeks = 34 weeks)
  const p0 = buildHeatMapPage(store, '2026-12-27', 0);
  const p1 = buildHeatMapPage(store, '2026-12-27', 1);
  assert.equal(p0.weeks.length, 17);
  assert.equal(p1.weeks.length, 17);
  assert.ok(p0.endDay < p1.startDay);
  assert.ok(p1.endDay < page.startDay);

  // Full 12-month single slide matches the full 52-week span
  const fullYear = buildFullYearHeatMap(store, '2026-12-27');
  assert.equal(fullYear.pageCount, 1);
  assert.equal(fullYear.weeks.length, 52);
  assert.equal(fullYear.startDay, p0.startDay);
  assert.equal(fullYear.endDay, page.endDay);
});

test('goal and task validation enforces DD/MM/YYYY and limits', () => {
  assert.equal(validateGoalInput({ title: '  ', deadline: '2026-12-31' }), 'Title required');
  assert.equal(
    validateGoalInput({ title: 'Launch', deadline: '2026-02-30' }),
    'Deadline must be DD/MM/YYYY'
  );
  assert.equal(
    validateTaskInput({
      goalId: 'g1',
      milestoneId: null,
      title: 'Run',
      type: 'weekly',
      minutes: 30,
      startDate: '2026-12-27',
      endDate: null,
      timesPerWeek: 7,
    }),
    'Weekly target 1–6'
  );
  assert.equal(
    validateTaskInput({
      goalId: 'g1',
      milestoneId: null,
      title: 'Run',
      type: 'daily',
      minutes: 30,
      startDate: '2026-12-27',
      endDate: '2026-12-26',
      timesPerWeek: null,
    }),
    'End date before start'
  );
});

test('planner prompt injects all 5 fields, asks clarifying questions first, and bundles DD/MM/YYYY sample JSON', () => {
  const prompt = buildPlannerPrompt({
    outcome: 'Run 10k nonstop',
    today: '2026-12-27',
    deadline: '2027-02-28',
    dailyMinutes: 40,
    description: 'Beginner, can run 3k comfortably',
  });

  assert.ok(prompt.includes('Run 10k nonstop'));
  assert.ok(prompt.includes('27/12/2026'));
  assert.ok(prompt.includes('28/02/2027'));
  assert.ok(prompt.includes('40 minutes per day'));
  assert.ok(prompt.includes('Beginner, can run 3k comfortably'));
  assert.ok(prompt.toLowerCase().includes('ask me a few short clarifying questions'));
  assert.ok(prompt.includes('DD/MM/YYYY'));
  assert.ok(prompt.includes('"timesPerWeek": 3'));

  // Extract the bundled sample JSON straight out of the prompt to prove it validates cleanly!
  const sampleCheck = parseAndValidatePlanText(prompt);
  assert.equal(sampleCheck.ok, true);
});

test('plan parser accepts fenced JSON with surrounding prose and keeps HTML as plain text', () => {
  const reply = [
    'Sure, here is your plan:',
    '```json',
    JSON.stringify({
      version: 1,
      goal: 'Ship <script>alert(1)</script>',
      note: 'Adjusted for weekends',
      milestones: [
        {
          title: 'Setup <b>phase</b>',
          tasks: [
            {
              title: 'Configure repo',
              type: 'once',
              minutes: 20,
              start: '28/12/2026',
              end: '28/12/2026',
            },
            {
              title: 'Practice drills',
              type: 'daily',
              minutes: 25,
              start: '28/12/2026',
              end: '05/01/2027',
            },
            {
              title: 'Review progress',
              type: 'weekly',
              minutes: 30,
              start: '28/12/2026',
              end: '15/01/2027',
              timesPerWeek: 2,
            },
          ],
        },
      ],
    }),
    '```',
    'Good luck!',
  ].join('\n');

  const res = parseAndValidatePlanText(reply);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.draft.goal, 'Ship <script>alert(1)</script>');
  assert.equal(res.draft.milestones[0].tasks[0].start, '2026-12-28');
  assert.equal(res.draft.milestones[0].tasks[2].timesPerWeek, 2);
});

test('plan validator rejects YYYY-MM-DD, bad once end date, bad weekly target, and builds fix prompt', () => {
  const bad = JSON.stringify({
    version: 2,
    goal: 'Bad plan',
    note: '',
    milestones: [
      {
        title: 'M1',
        tasks: [
          {
            title: 'ISO date task',
            type: 'once',
            minutes: 20,
            start: '2026-12-28',
            end: '2026-12-29',
          },
          {
            title: 'Bad weekly',
            type: 'weekly',
            minutes: 30,
            start: '28/12/2026',
            end: '10/01/2027',
            timesPerWeek: 7,
          },
        ],
      },
    ],
  });

  const res = parseAndValidatePlanText(bad);
  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.ok(res.errors.some((e) => e.includes('"version"')));
  assert.ok(res.errors.some((e) => e.includes('DD/MM/YYYY')));
  assert.ok(res.errors.some((e) => e.includes('timesPerWeek')));

  const fixPrompt = buildFixPrompt(bad, res.errors, {
    outcome: 'Finish project',
    today: '2026-12-27',
    deadline: '2027-01-15',
    dailyMinutes: 45,
    description: '',
  });
  assert.ok(fixPrompt.includes('Issues found:'));
  assert.ok(fixPrompt.includes('DD/MM/YYYY'));
  assert.ok(fixPrompt.includes('2026-12-28'));
});

test('checkDailyPlanLoad flags days over 5 tasks or over daily minute budget', () => {
  const valid = parseAndValidatePlanText(
    JSON.stringify({
      version: 1,
      goal: 'Load test',
      note: '',
      milestones: [
        {
          title: 'M1',
          tasks: [
            { title: 'T1', type: 'daily', minutes: 30, start: '28/12/2026', end: '29/12/2026' },
            { title: 'T2', type: 'daily', minutes: 30, start: '28/12/2026', end: '29/12/2026' },
          ],
        },
      ],
    })
  );
  assert.equal(valid.ok, true);
  if (!valid.ok) return;

  const warnings = checkDailyPlanLoad(valid.draft, 45);
  assert.equal(warnings.length, 2);
  assert.equal(warnings[0].exceedsMinutes, true);
  assert.equal(warnings[0].exceedsCount, false);
});

test('applyImportedPlan supports append and non-destructive replace while preserving history', () => {
  let store = createEmptyStore();
  const g = addGoal(store, { title: 'Learn JS', deadline: '2027-01-31' });
  store = g.store;
  const oldMs = addMilestone(store, g.goal.id, 'Old milestone');
  store = oldMs.store;
  const oldTask = addTask(store, {
    goalId: g.goal.id,
    milestoneId: oldMs.milestone.id,
    title: 'Old completed task',
    type: 'daily',
    minutes: 15,
    startDate: '2026-12-25',
    endDate: '2026-12-30',
    timesPerWeek: null,
  });
  store = oldTask.store;
  store = toggleTaskLog(store, oldTask.task.id, '2026-12-26').store;

  const parsed = parseAndValidatePlanText(
    JSON.stringify({
      version: 1,
      goal: 'Learn JS',
      note: 'Updated schedule',
      milestones: [
        {
          title: 'Imported M1',
          tasks: [
            {
              title: 'Build small app',
              type: 'once',
              minutes: 30,
              start: '28/12/2026',
              end: '28/12/2026',
            },
          ],
        },
      ],
    })
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  // Append keeps existing milestone/task and adds new milestone at order 2
  const appended = applyImportedPlan(
    store,
    g.goal.id,
    parsed.draft,
    {
      outcome: 'Build and deploy 2 JS apps',
      deadline: '2027-02-15',
      dailyMinutes: 60,
      description: 'Comfortable with HTML/CSS',
    },
    'append'
  );
  const appendMs = appended.store.milestones.filter(
    (m) => m.goalId === g.goal.id && m.deletedAt === null
  );
  assert.equal(appendMs.length, 2);
  assert.equal(appendMs[1].order, 2);
  assert.equal(appended.store.goals[0].outcome, 'Build and deploy 2 JS apps');
  assert.equal(appended.store.goals[0].dailyMinutes, 60);
  assert.equal(appended.store.goals[0].description, 'Comfortable with HTML/CSS');

  // Replace soft-deletes old milestone/task while keeping past log snapshot intact
  const replaced = applyImportedPlan(
    store,
    g.goal.id,
    parsed.draft,
    {
      outcome: 'Build and deploy 2 JS apps',
      deadline: '2027-02-15',
      dailyMinutes: 60,
      description: 'Comfortable with HTML/CSS',
    },
    'replace'
  );
  const activeMs = replaced.store.milestones.filter(
    (m) => m.goalId === g.goal.id && m.deletedAt === null
  );
  assert.equal(activeMs.length, 1);
  assert.equal(activeMs[0].order, 1);
  assert.equal(activeMs[0].title, 'Imported M1');

  const dec26 = evaluateDayActivity(replaced.store, '2026-12-26', '2026-12-27');
  assert.equal(dec26.doneCount, 1);
  assert.equal(dec26.doneItems[0].title, 'Old completed task');
});

test('removeTaskLogById deletes an old completion record and updates day detail + heat-map', () => {
  let store = createEmptyStore();
  const g = addGoal(store, { title: 'Habits', deadline: '2026-12-31' });
  store = g.store;
  const t = addTask(store, {
    goalId: g.goal.id,
    milestoneId: null,
    title: 'Walk 30 min',
    type: 'daily',
    minutes: 30,
    startDate: '2026-12-20',
    endDate: '2026-12-31',
    timesPerWeek: null,
  });
  store = t.store;
  store = toggleTaskLog(store, t.task.id, '2026-12-24').store;

  const before = evaluateDayActivity(store, '2026-12-24', '2026-12-27');
  assert.equal(before.doneCount, 1);
  const logId = before.doneItems[0].logId!;
  assert.ok(logId);

  const removed = removeTaskLogById(store, logId);
  assert.equal(removed.removed, true);

  const after = evaluateDayActivity(removed.store, '2026-12-24', '2026-12-27');
  assert.equal(after.doneCount, 0);
  assert.equal(after.missedItems.length, 1);

  // Also works if the task was previously soft-deleted
  const deletedTaskStore = softDeleteTask(store, t.task.id).store;
  const deletedTaskAfter = removeTaskLogById(deletedTaskStore, logId);
  assert.equal(deletedTaskAfter.removed, true);
  assert.equal(
    evaluateDayActivity(deletedTaskAfter.store, '2026-12-24', '2026-12-27').doneCount,
    0
  );
});

test('Firestore REST encode/decode round-trips goals, outcome fields, milestones, tasks, and logs', () => {
  const t1 = new Date('2026-12-28T09:00:00.000Z');
  let store = createEmptyStore();
  const g = addGoal(
    store,
    {
      title: 'Launch SPACED',
      deadline: '2027-01-31',
      outcome: 'Ship v1',
      dailyMinutes: 45,
      description: 'Solo evening build',
    },
    t1
  );
  store = g.store;
  const m = addMilestone(store, g.goal.id, 'Phase 4', t1);
  store = m.store;
  const task = addTask(
    store,
    {
      goalId: g.goal.id,
      milestoneId: m.milestone.id,
      title: 'Write sync layer',
      type: 'weekly',
      minutes: 30,
      startDate: '2026-12-28',
      endDate: '2027-01-15',
      timesPerWeek: 4,
    },
    t1
  );
  store = task.store;
  store = toggleTaskLog(store, task.task.id, '2026-12-28', t1).store;

  const encoded = encodeFirestoreTasksStore(store, t1);
  const decoded = decodeFirestoreTasksStore(encoded);
  assert.ok(decoded);
  assert.equal(decoded.goals.length, 1);
  assert.equal(decoded.goals[0].outcome, 'Ship v1');
  assert.equal(decoded.goals[0].dailyMinutes, 45);
  assert.equal(decoded.goals[0].description, 'Solo evening build');
  assert.equal(decoded.milestones[0].title, 'Phase 4');
  assert.equal(decoded.tasks[0].timesPerWeek, 4);
  assert.equal(decoded.logs.length, 1);
  assert.equal(decoded.logs[0].taskTitleSnapshot, 'Write sync layer');
});

test('mergeTasksStores merges offline edits across two devices by updatedAt LWW', () => {
  const tEarly = new Date('2026-12-28T08:00:00.000Z');
  const tLater = new Date('2026-12-28T09:00:00.000Z');

  let base = createEmptyStore();
  const g1 = addGoal(base, { title: 'Goal A', deadline: '2027-01-15' }, tEarly);
  base = g1.store;
  const task1 = addTask(
    base,
    {
      goalId: g1.goal.id,
      milestoneId: null,
      title: 'Daily task',
      type: 'daily',
      minutes: 20,
      startDate: '2026-12-28',
      endDate: null,
      timesPerWeek: null,
    },
    tEarly
  );
  base = task1.store;

  // Device A ticks task1 offline at tLater
  const deviceA = toggleTaskLog(base, task1.task.id, '2026-12-28', tLater).store;

  // Device B adds a second goal offline at tLater
  const g2 = addGoal(base, { title: 'Goal B', deadline: '2027-02-01' }, tLater);
  const deviceB = g2.store;

  const merged = mergeTasksStores(deviceA, deviceB);
  assert.equal(merged.changedLocal, true);
  assert.equal(merged.changedRemote, true);
  assert.equal(merged.merged.goals.length, 2);
  assert.equal(merged.merged.logs.length, 1);
});

test('reconcileStoreCommit ensures UNDO snapshot beats previously synced log via newer tombstone', () => {
  const t1 = new Date('2026-12-28T08:00:00.000Z');
  const t2 = new Date('2026-12-28T08:01:00.000Z');
  const tUndo = new Date('2026-12-28T08:02:00.000Z');

  let store = createEmptyStore();
  const g = addGoal(store, { title: 'Focus', deadline: '2027-01-10' }, t1);
  store = g.store;
  const t = addTask(
    store,
    {
      goalId: g.goal.id,
      milestoneId: null,
      title: 'Meditate',
      type: 'daily',
      minutes: 10,
      startDate: '2026-12-28',
      endDate: null,
      timesPerWeek: null,
    },
    t1
  );
  store = t.store;

  // User ticks at t2 -> pushed to cloud
  const ticked = toggleTaskLog(store, t.task.id, '2026-12-28', t2);
  const cloudCopy = ticked.store;

  // User hits UNDO restoring snapshot -> reconciled before saving
  const reconciled = reconcileStoreCommit(ticked.store, ticked.snapshot, tUndo);
  assert.equal(getTodaySummary(reconciled, '2026-12-28').doneCount, 0);

  // Merging with stale cloudCopy keeps undone state because tombstone has tUndo > t2
  const merged = mergeTasksStores(reconciled, cloudCopy);
  assert.equal(getTodaySummary(merged.merged, '2026-12-28').doneCount, 0);
  assert.equal(merged.changedRemote, true);
});

test('syncTasksStoreWithFirestore pushes on 404, merges on 200, and returns No connection offline', async () => {
  const t1 = new Date('2026-12-28T08:00:00.000Z');
  const t2 = new Date('2026-12-28T09:00:00.000Z');

  let local = createEmptyStore();
  const g1 = addGoal(local, { title: 'Local Goal', deadline: '2027-01-20' }, t1);
  local = g1.store;

  // 1. Remote 404 -> pushes local via PATCH
  const calls1: string[] = [];
  const mock404Fetch = (async (_url: string, init?: RequestInit) => {
    calls1.push(String(init?.method ?? 'GET'));
    if ((init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    }
    return new Response(JSON.stringify({ name: 'ok' }), { status: 200 });
  }) as typeof fetch;

  const res1 = await syncTasksStoreWithFirestore('alice', local, {
    fetchImpl: mock404Fetch,
    now: t1,
  });
  assert.equal(res1.ok, true);
  assert.equal(res1.pushedRemote, true);
  assert.deepEqual(calls1, ['GET', 'PATCH']);
  assert.equal(res1.store.lastSyncedAt, t1.toISOString());

  // 2. Remote 200 with newer remote goal -> merges without overwriting local
  let remoteOnly = createEmptyStore();
  remoteOnly = addGoal(remoteOnly, { title: 'Remote Goal', deadline: '2027-02-10' }, t2).store;
  const remoteDoc = encodeFirestoreTasksStore(remoteOnly, t2);

  const mock200Fetch = (async (_url: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify(remoteDoc), { status: 200 });
    }
    return new Response(JSON.stringify({ name: 'ok' }), { status: 200 });
  }) as typeof fetch;

  const res2 = await syncTasksStoreWithFirestore('alice', local, {
    fetchImpl: mock200Fetch,
    now: t2,
  });
  assert.equal(res2.ok, true);
  assert.equal(res2.changedLocal, true);
  assert.equal(res2.pushedRemote, true);
  assert.equal(res2.store.goals.length, 2);

  // 3. Offline network failure -> returns No connection and preserves local store
  const mockOfflineFetch = (async () => {
    throw new Error('offline');
  }) as typeof fetch;
  const res3 = await syncTasksStoreWithFirestore('alice', local, {
    fetchImpl: mockOfflineFetch,
    now: t2,
  });
  assert.equal(res3.ok, false);
  assert.equal(res3.error, 'No connection');
  assert.equal(res3.store.goals[0].title, 'Local Goal');
});

test('syncPreferencesWithRtdb pulls remote prefs on new device and pushes local updates', async () => {
  assert.equal(isCloudSyncEnabled(), true);

  let storedRemote: unknown = {
    theme: 'light',
    heatmapFullYear: true,
    updatedAt: '2026-12-28T08:00:00.000Z',
  };

  const mockRtdb = (async (_url: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'PUT') {
      storedRemote = JSON.parse(String(init?.body ?? 'null'));
    }
    return new Response(JSON.stringify(storedRemote), { status: 200 });
  }) as typeof fetch;

  // Fresh device (updatedAt: null) adopts remote light theme + full-year heatmap
  const pullRes = await syncPreferencesWithRtdb(
    'alice',
    { theme: 'dark', heatmapFullYear: false, updatedAt: null },
    { fetchImpl: mockRtdb }
  );
  assert.equal(pullRes.ok, true);
  assert.equal(pullRes.changedLocal, true);
  assert.equal(pullRes.pushedRemote, false);
  assert.equal(pullRes.prefs.theme, 'light');
  assert.equal(pullRes.prefs.heatmapFullYear, true);

  // Newer local toggle pushes update back to RTDB
  const pushRes = await syncPreferencesWithRtdb(
    'alice',
    { theme: 'dark', heatmapFullYear: false, updatedAt: '2026-12-28T09:00:00.000Z' },
    { fetchImpl: mockRtdb }
  );
  assert.equal(pushRes.ok, true);
  assert.equal(pushRes.pushedRemote, true);
  assert.equal((storedRemote as { theme: string }).theme, 'dark');
  assert.equal((storedRemote as { heatmapFullYear: boolean }).heatmapFullYear, false);
});

test('buildGoalReplanSummary & buildReplanPrompt capture progress, missed items, tasks, and valid DD/MM/YYYY schema', () => {
  let store = createEmptyStore();
  const g = addGoal(store, {
    title: 'Master TypeScript',
    deadline: '2027-01-10',
    outcome: 'Ship 2 typed web apps',
    dailyMinutes: 45,
    description: 'Knows basic JS, struggling on evenings',
  });
  store = g.store;

  const ms = addMilestone(store, g.goal.id, 'Core Types');
  store = ms.store;

  const tDoneOnce = addTask(store, {
    goalId: g.goal.id,
    milestoneId: ms.milestone.id,
    title: 'Set up tsconfig',
    type: 'once',
    minutes: 15,
    startDate: '2026-12-24',
    endDate: '2026-12-24',
    timesPerWeek: null,
  });
  store = tDoneOnce.store;

  const tOverdueOnce = addTask(store, {
    goalId: g.goal.id,
    milestoneId: ms.milestone.id,
    title: 'Refactor API client',
    type: 'once',
    minutes: 30,
    startDate: '2026-12-26',
    endDate: '2026-12-26',
    timesPerWeek: null,
  });
  store = tOverdueOnce.store;

  const tDaily = addTask(store, {
    goalId: g.goal.id,
    milestoneId: ms.milestone.id,
    title: 'Solve type puzzles',
    type: 'daily',
    minutes: 20,
    startDate: '2026-12-25',
    endDate: '2026-12-30',
    timesPerWeek: null,
  });
  store = tDaily.store;

  store = toggleTaskLog(store, tDoneOnce.task.id, '2026-12-24').store;
  store = toggleTaskLog(store, tDaily.task.id, '2026-12-25').store;
  store = toggleTaskLog(store, tDaily.task.id, '2026-12-27').store;

  const summary = buildGoalReplanSummary(store, store.goals[0], '2026-12-28');
  assert.equal(summary.milestoneCount, 1);
  assert.equal(summary.taskCount, 3);
  assert.equal(summary.overdueOnceCount, 1);
  assert.equal(summary.recent14dDone, 3);
  // Missed past days: Dec 26 once + Dec 26 daily = 2 missed before Dec 28
  assert.equal(summary.recent14dMissed, 2);
  const msTasks = summary.milestones[0].tasks;
  assert.equal(
    msTasks.find((t) => t.title === 'Set up tsconfig')?.statusLabel,
    'DONE 24/12/2026'
  );
  assert.equal(
    msTasks.find((t) => t.title === 'Refactor API client')?.statusLabel,
    'CARRIED FROM 26/12/2026'
  );
  assert.equal(
    msTasks.find((t) => t.title === 'Solve type puzzles')?.statusLabel,
    '2/4 DONE'
  );

  const prompt = buildReplanPrompt(
    {
      outcome: 'Ship 2 typed web apps',
      today: '2026-12-28',
      deadline: '2027-01-20',
      dailyMinutes: 40,
      description: 'Need lighter weekday load',
    },
    summary
  );

  assert.ok(prompt.includes('Master TypeScript'));
  assert.ok(prompt.includes('Ship 2 typed web apps'));
  assert.ok(prompt.includes('28/12/2026'));
  assert.ok(prompt.includes('20/01/2027'));
  assert.ok(prompt.includes('40 minutes per day'));
  assert.ok(prompt.includes('Need lighter weekday load'));
  assert.ok(prompt.includes('3 / 8 planned (38%)'));
  assert.ok(prompt.includes('CARRIED FROM 26/12/2026'));
  assert.ok(prompt.toLowerCase().includes('ask me a few short clarifying questions'));

  const sampleCheck = parseAndValidatePlanText(prompt);
  assert.equal(sampleCheck.ok, true);
});

test('reconcileStoreCommit tombstones undone replanned milestones/tasks so stale cloud copy cannot resurrect them', () => {
  const t1 = new Date('2026-12-28T08:00:00.000Z');
  const tApply = new Date('2026-12-28T08:05:00.000Z');
  const tUndo = new Date('2026-12-28T08:06:00.000Z');

  let store = createEmptyStore();
  const g = addGoal(store, { title: 'Write book', deadline: '2027-02-01' }, t1);
  store = g.store;
  const oldMs = addMilestone(store, g.goal.id, 'Outline', t1);
  store = oldMs.store;

  const parsed = parseAndValidatePlanText(
    JSON.stringify({
      version: 1,
      goal: 'Write book',
      note: 'Replanned schedule',
      milestones: [
        {
          title: 'Draft chapters',
          tasks: [
            {
              title: 'Write 500 words',
              type: 'daily',
              minutes: 30,
              start: '28/12/2026',
              end: '15/01/2027',
            },
          ],
        },
      ],
    })
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const applied = applyImportedPlan(
    store,
    g.goal.id,
    parsed.draft,
    {
      outcome: 'Finish first draft',
      deadline: '2027-02-15',
      dailyMinutes: 30,
      description: 'Mornings only',
    },
    'replace',
    tApply
  );

  // Suppose applied.store was synced to cloud before user taps UNDO
  const cloudCopy = applied.store;
  const undoneLocal = reconcileStoreCommit(applied.store, applied.snapshot, tUndo);
  const merged = mergeTasksStores(undoneLocal, cloudCopy);

  const activeMs = merged.merged.milestones.filter(
    (m) => m.goalId === g.goal.id && m.deletedAt === null
  );
  assert.equal(activeMs.length, 1);
  assert.equal(activeMs[0].title, 'Outline');
  assert.equal(merged.changedRemote, true);
});

test('parseAndValidateQuestionsJson enforces at least 4 clarifying questions and normalizes items', () => {
  const tooFew = parseAndValidateQuestionsJson(
    JSON.stringify({
      questions: [
        { id: 'q1', question: 'Current level?', placeholder: 'Beginner' },
        { id: 'q2', question: 'Busy days?', placeholder: 'Wednesdays' },
        { id: 'q3', question: 'Preferred time?', placeholder: 'Mornings' },
      ],
    })
  );
  assert.equal(tooFew.ok, false);

  const valid = parseAndValidateQuestionsJson(
    JSON.stringify({
      questions: [
        { id: 'q1', question: 'What is your current pace?', placeholder: 'e.g. 5k in 30m' },
        { id: 'q2', question: 'Which days are busy?', placeholder: 'e.g. Tue/Thu' },
        { id: 'q3', question: 'Any equipment limits?', placeholder: 'e.g. Treadmill only' },
        { id: 'q4', question: 'Preferred session length?', placeholder: 'e.g. 25 min' },
      ],
    })
  );
  assert.equal(valid.ok, true);
  if (!valid.ok) return;
  assert.equal(valid.questions.length, 4);
  assert.equal(valid.questions[0].id, 'q1');
  assert.equal(valid.questions[3].question, 'Preferred session length?');
});

test('buildGeminiQuestionsPayload & buildGeminiGenerationPayload wrap Q&A pairs, additional details, and DD/MM/YYYY dates cleanly', () => {
  let store = createEmptyStore();
  const g = addGoal(store, { title: 'Learn Piano', deadline: '2027-02-01' });
  store = g.store;
  const ms = addMilestone(store, g.goal.id, 'Chords');
  store = ms.store;
  store = addTask(store, {
    goalId: g.goal.id,
    milestoneId: ms.milestone.id,
    title: 'Practice C major scale',
    type: 'daily',
    minutes: 15,
    startDate: '2026-12-26',
    endDate: '2027-01-10',
    timesPerWeek: null,
  }).store;

  const summary = buildGoalReplanSummary(store, store.goals[0], '2026-12-28');
  const qPayload = buildGeminiQuestionsPayload(
    {
      outcome: 'Play 3 pop songs smoothly',
      today: '2026-12-28',
      deadline: '2027-02-01',
      dailyMinutes: 30,
      description: 'Have a 61-key keyboard',
    },
    summary
  );
  assert.equal(qPayload.mode, 'replan');
  assert.equal(qPayload.goal.today, '28/12/2026');
  assert.equal(qPayload.goal.deadline, '01/02/2027');
  assert.equal(qPayload.replanContext?.goalTitle, 'Learn Piano');

  const genPayload = buildGeminiGenerationPayload(
    {
      outcome: 'Play 3 pop songs smoothly',
      today: '2026-12-28',
      deadline: '2027-02-01',
      dailyMinutes: 30,
      description: 'Have a 61-key keyboard',
    },
    [
      { id: 'q1', question: 'Which songs?', answer: 'Calm acoustic ballads' },
      { id: 'q2', question: 'Busy days?', answer: 'Fridays are busy' },
      { id: 'q3', question: 'Sight reading?', answer: 'Beginner' },
      { id: 'q4', question: 'Practice slot?', answer: 'Evenings after 8 PM' },
    ],
    'Keep Sunday light for fun jamming',
    summary
  );

  assert.equal(genPayload.clarifyingQuestionsAndAnswers.length, 4);
  assert.equal(genPayload.clarifyingQuestionsAndAnswers[1].answer, 'Fridays are busy');
  assert.equal(genPayload.additionalDetails, 'Keep Sunday light for fun jamming');
  assert.equal(genPayload.replanContext?.milestones[0].tasks[0].start, '26/12/2026');
});

test('standalone To-Do items stay isolated from goal progress & heat-map while surfacing due/pinned items on Today', () => {
  const t1 = new Date('2026-12-28T09:00:00.000Z');
  const t2 = new Date('2026-12-28T10:00:00.000Z');
  let store = createEmptyStore();

  const g = addGoal(store, { title: 'Learn Rust', deadline: '2027-01-10' }, t1);
  store = g.store;

  assert.equal(validateTodoInput({ title: '  ' }), 'Title required');
  assert.equal(validateTodoInput({ title: 'Buy milk', dueDate: 'invalid' }), 'Due date must be DD/MM/YYYY');

  const dueToday = addTodo(store, { title: 'Pay rent', dueDate: '2026-12-28', notes: 'Before 6 PM' }, t1);
  store = dueToday.store;
  const pinnedItem = addTodo(store, { title: 'Call Alex', pinned: true }, t1);
  store = pinnedItem.store;
  const futureItem = addTodo(store, { title: 'Book flights', dueDate: '2026-12-30' }, t1);
  store = futureItem.store;
  const inboxItem = addTodo(store, { title: 'Clean desk' }, t1);
  store = inboxItem.store;

  const todayList = getTodayTodos(store, '2026-12-28');
  assert.equal(todayList.length, 2);
  assert.deepEqual(
    todayList.map((t) => t.title),
    ['Call Alex', 'Pay rent']
  );

  // Toggle completed today -> stays visible on Today on 2026-12-28, disappears on 2026-12-29
  store = toggleTodo(store, dueToday.todo.id, '2026-12-28', t2).store;
  assert.equal(getTodayTodos(store, '2026-12-28').length, 2);
  assert.equal(getTodayTodos(store, '2026-12-29').length, 1);

  // Goal progress and Activity heat-map are untouched by To-Dos
  assert.equal(computeGoalProgress(store, g.goal).planned, 0);
  const dayDetail = evaluateDayActivity(store, '2026-12-28', '2026-12-28');
  assert.equal(dayDetail.dueCount, 0);
  assert.equal(dayDetail.doneCount, 0);

  // Pinning, updating, clearing done, and converting to a Goal Task work cleanly
  store = toggleTodoPin(store, inboxItem.todo.id, t2);
  assert.equal(getTodayTodos(store, '2026-12-29').length, 2);

  store = updateTodo(store, futureItem.todo.id, {
    title: 'Book return flights',
    dueDate: '2026-12-31',
    pinned: false,
    notes: 'Window seat',
  });
  assert.equal(
    store.todos.find((t) => t.id === futureItem.todo.id)?.title,
    'Book return flights'
  );

  const cleared = clearCompletedTodos(store, t2);
  assert.equal(cleared.clearedCount, 1);
  store = cleared.store;
  assert.equal(store.todos.filter((t) => t.deletedAt === null).length, 3);

  const moved = convertTodoToGoalTask(store, futureItem.todo.id, g.goal.id, '2026-12-28', t2);
  assert.ok(moved.task);
  assert.equal(moved.task?.type, 'once');
  assert.equal(moved.task?.startDate, '2026-12-31');
  assert.equal(
    moved.store.todos.find((t) => t.id === futureItem.todo.id)?.deletedAt !== null,
    true
  );
});

test('To-Do Firestore doc encode/decode, LWW merge, UNDO tombstones, and non-blocking sync work end to end', async () => {
  const t1 = new Date('2026-12-28T08:00:00.000Z');
  const t2 = new Date('2026-12-28T09:00:00.000Z');
  const tUndo = new Date('2026-12-28T09:05:00.000Z');

  let local = createEmptyStore();
  const added = addTodo(local, { title: 'Order coffee beans', pinned: true, notes: '250g' }, t1);
  local = added.store;

  const encoded = encodeFirestoreTodosDoc(local.todos, t1);
  const decoded = decodeFirestoreTodosDoc(encoded);
  assert.ok(decoded);
  assert.equal(decoded?.length, 1);
  assert.equal(decoded?.[0].title, 'Order coffee beans');
  assert.equal(decoded?.[0].pinned, true);

  // UNDO tombstone beats older remote copy
  const deleted = softDeleteTodo(local, added.todo.id, t2);
  const reconciled = reconcileStoreCommit(deleted.store, deleted.snapshot, tUndo);
  const merged = mergeTasksStores(reconciled, deleted.store);
  assert.equal(merged.merged.todos.find((t) => t.id === added.todo.id)?.deletedAt, null);
  assert.equal(merged.changedRemote, true);

  // syncTodosWithFirestore merges remote 200 doc
  let remoteStore = createEmptyStore();
  remoteStore = addTodo(remoteStore, { title: 'Remote errand', dueDate: '2026-12-29' }, t2).store;
  const remoteDoc = encodeFirestoreTodosDoc(remoteStore.todos, t2);

  const mockFetch = (async (_url: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify(remoteDoc), { status: 200 });
    }
    return new Response(JSON.stringify({ name: 'ok' }), { status: 200 });
  }) as typeof fetch;

  const syncRes = await syncTodosWithFirestore('alice', local.todos, {
    fetchImpl: mockFetch,
    now: t2,
  });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.todos.length, 2);

  // If /tasks/todos returns 403 while /tasks/store and RTDB prefs succeed, syncUserSession stays ok
  const gStore = addGoal(createEmptyStore(), { title: 'Keep syncing', deadline: '2027-01-31' }, t1).store;
  const partialBlockedFetch = (async (url: string, init?: RequestInit) => {
    if (url.endsWith('/tasks/todos')) {
      return new Response(JSON.stringify({ error: { code: 403 } }), { status: 403 });
    }
    if (url.includes('prefs.json')) {
      return new Response(JSON.stringify(null), { status: 200 });
    }
    if ((init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    }
    return new Response(JSON.stringify({ name: 'ok' }), { status: 200 });
  }) as typeof fetch;

  const sessionRes = await syncUserSession({
    username: 'alice',
    localStore: { ...gStore, todos: local.todos },
    localPrefs: { theme: 'dark', heatmapFullYear: false, updatedAt: null },
    fetchImpl: partialBlockedFetch,
    now: t2,
  });
  assert.equal(sessionRes.ok, true);
  assert.equal(sessionRes.storeResult.store.todos.length, 1);
});

test('completed To-Do items auto-delete after 24 hours of no changes, but stay if edited or unchecked', () => {
  const tStart = new Date('2026-12-28T08:00:00.000Z');
  const tDone = new Date('2026-12-28T09:00:00.000Z');
  const tEdited = new Date('2026-12-28T20:00:00.000Z');
  const t23h59m = new Date(tDone.getTime() + TODO_AUTO_DELETE_MS - 60_000);
  const t24h00m = new Date(tDone.getTime() + TODO_AUTO_DELETE_MS);
  const tEditedPlus24h = new Date(tEdited.getTime() + TODO_AUTO_DELETE_MS);

  let store = createEmptyStore();
  const a = addTodo(store, { title: 'Unchanged completed item' }, tStart);
  store = a.store;
  const b = addTodo(store, { title: 'Edited completed item' }, tStart);
  store = b.store;
  const c = addTodo(store, { title: 'Still open item' }, tStart);
  store = c.store;

  store = toggleTodo(store, a.todo.id, '2026-12-28', tDone).store;
  store = toggleTodo(store, b.todo.id, '2026-12-28', tDone).store;

  // Editing item B resets its 24h inactivity clock to tEdited
  store = updateTodo(
    store,
    b.todo.id,
    { title: 'Edited completed item', notes: 'Updated note' },
    tEdited
  );

  // Just before 24h from tDone: nothing pruned
  const before = pruneExpiredCompletedTodos(store, t23h59m);
  assert.equal(before.prunedCount, 0);
  assert.equal(getNextCompletedTodoExpiryMs(store, t23h59m), 60_000);

  // At exactly 24h from tDone: item A is soft-deleted, item B (edited later) and item C (open) remain
  const at24h = pruneExpiredCompletedTodos(store, t24h00m);
  assert.equal(at24h.prunedCount, 1);
  assert.ok(at24h.store.todos.find((t) => t.id === a.todo.id)?.deletedAt !== null);
  assert.equal(at24h.store.todos.find((t) => t.id === b.todo.id)?.deletedAt, null);
  assert.equal(at24h.store.todos.find((t) => t.id === c.todo.id)?.deletedAt, null);

  // At 24h from tEdited: item B is now pruned too; open item C stays untouched
  const afterEdit24h = pruneExpiredCompletedTodos(at24h.store, tEditedPlus24h);
  assert.equal(afterEdit24h.prunedCount, 1);
  assert.ok(afterEdit24h.store.todos.find((t) => t.id === b.todo.id)?.deletedAt !== null);
  assert.equal(afterEdit24h.store.todos.find((t) => t.id === c.todo.id)?.deletedAt, null);
  assert.equal(getNextCompletedTodoExpiryMs(afterEdit24h.store, tEditedPlus24h), null);
});





