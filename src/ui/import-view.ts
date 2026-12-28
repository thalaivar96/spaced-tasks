import { showToast } from '@spaced/core';
import {
  formatDateInputAutoSlash,
  formatDayDDMMYYYY,
  getLogicalDay,
  parseDDMMYYYYToISO,
} from '../domain/dates.ts';
import {
  applyImportedPlan,
  buildFixPrompt,
  buildGoalReplanSummary,
  buildPlannerPrompt,
  buildReplanPrompt,
  checkDailyPlanLoad,
  parseAndValidatePlanText,
  validatePlanDraft,
  validatePlanPromptInput,
  type GoalReplanSummary,
  type PlanDraft,
  type PlanImportMode,
  type PlanPromptInput,
  type PlanPromptKind,
} from '../domain/plan.ts';
import type { Goal, TaskType } from '../domain/types.ts';
import { iconTrash } from './icons.ts';
import type { ViewContext } from './views.ts';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createDMYInput(id: string, isoDay: string, onValidOrChange?: (raw: string) => void): HTMLInputElement {
  const input = el('input', 'field-input mono');
  input.id = id;
  input.type = 'text';
  input.inputMode = 'numeric';
  input.maxLength = 10;
  input.placeholder = 'DD/MM/YYYY';
  input.autocomplete = 'off';
  input.value = isoDay ? formatDayDDMMYYYY(isoDay) : '';
  input.addEventListener('input', () => {
    const formatted = formatDateInputAutoSlash(input.value);
    if (input.value !== formatted) input.value = formatted;
    if (onValidOrChange) onValidOrChange(formatted);
  });
  return input;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export interface ImportPlanState {
  goalId: string;
  promptKind: PlanPromptKind;
  routePromptKind: PlanPromptKind;
  outcome: string;
  todayRaw: string;
  deadlineRaw: string;
  dailyMinutesRaw: string;
  description: string;
  showPromptText: boolean;
  pasteRaw: string;
  errors: string[];
  showFixPromptText: boolean;
  draft: PlanDraft | null;
  mode: PlanImportMode;
  previewErrors: string[];
}

export function createInitialImportState(
  goal: Goal,
  promptKind: PlanPromptKind = 'new'
): ImportPlanState {
  const logicalToday = getLogicalDay();
  const safeDeadline = goal.deadline >= logicalToday ? goal.deadline : logicalToday;
  return {
    goalId: goal.id,
    promptKind,
    routePromptKind: promptKind,
    outcome: goal.outcome ?? goal.title,
    todayRaw: formatDayDDMMYYYY(logicalToday),
    deadlineRaw: formatDayDDMMYYYY(safeDeadline),
    dailyMinutesRaw: String(goal.dailyMinutes ?? 45),
    description: goal.description ?? '',
    showPromptText: false,
    pasteRaw: '',
    errors: [],
    showFixPromptText: false,
    draft: null,
    mode: promptKind === 'replan' ? 'replace' : 'append',
    previewErrors: [],
  };
}

function readPromptInputFromState(state: ImportPlanState): PlanPromptInput {
  return {
    outcome: state.outcome,
    today: parseDDMMYYYYToISO(state.todayRaw) ?? '',
    deadline: parseDDMMYYYYToISO(state.deadlineRaw) ?? '',
    dailyMinutes: Number(state.dailyMinutesRaw),
    description: state.description,
  };
}

export function buildImportPlanView(
  ctx: ViewContext,
  goal: Goal,
  state: ImportPlanState
): HTMLElement {
  const root = el('div', 'tasks-view');
  const store = ctx.getStore();

  const existingMilestoneCount = store.milestones.filter(
    (m) => m.goalId === goal.id && m.deletedAt === null
  ).length;
  const existingTaskCount = store.tasks.filter(
    (t) => t.goalId === goal.id && t.deletedAt === null
  ).length;
  const hasExistingStructure = existingMilestoneCount > 0 || existingTaskCount > 0;
  const isReplan = state.promptKind === 'replan' && hasExistingStructure;
  const replanSummary: GoalReplanSummary | null = isReplan
    ? buildGoalReplanSummary(store, goal, getLogicalDay())
    : null;

  // Goal context header
  const head = el('section', 'detail-head');
  head.appendChild(el('span', 'summary-kicker', isReplan ? 'REPLAN GOAL' : 'IMPORT PLAN'));
  head.appendChild(el('h1', 'detail-title', goal.title));
  head.appendChild(
    el(
      'p',
      'detail-meta mono',
      `DEADLINE ${formatDayDDMMYYYY(goal.deadline)} · ${existingMilestoneCount} MILESTONES · ${existingTaskCount} TASKS`
    )
  );

  if (hasExistingStructure) {
    const kindSeg = el('div', 'segmented-control');
    const newPlanBtn = el(
      'button',
      `segmented-item${!isReplan ? ' is-active' : ''}`,
      'NEW PLAN'
    );
    newPlanBtn.type = 'button';
    newPlanBtn.addEventListener('click', () => {
      if (state.promptKind === 'new') return;
      state.promptKind = 'new';
      if (!state.draft) state.mode = 'append';
      ctx.rerender();
    });

    const replanBtn = el(
      'button',
      `segmented-item${isReplan ? ' is-active' : ''}`,
      'REPLAN'
    );
    replanBtn.type = 'button';
    replanBtn.addEventListener('click', () => {
      if (state.promptKind === 'replan') return;
      state.promptKind = 'replan';
      if (!state.draft) state.mode = 'replace';
      ctx.rerender();
    });

    kindSeg.append(newPlanBtn, replanBtn);
    head.appendChild(kindSeg);
  }
  root.appendChild(head);

  /* =========================================================================
   * STEP 1: INTERACTIVE PROMPT BUILDER
   * ========================================================================= */
  const promptSec = el('section', 'import-section');
  promptSec.appendChild(
    el('h2', 'section-label', isReplan ? '01. BUILD REPLAN PROMPT' : '01. BUILD PROMPT')
  );

  if (replanSummary) {
    const snapBox = el('div', 'replan-summary-box');
    snapBox.appendChild(el('span', 'import-load-title mono', 'INCLUDED GOAL CONTEXT'));

    const stat1 = el('div', 'replan-stat-row');
    stat1.appendChild(el('span', 'meta-key', 'PROGRESS'));
    stat1.appendChild(
      el(
        'span',
        'meta-val mono',
        `${replanSummary.progress.completed} / ${replanSummary.progress.planned} · ${replanSummary.progress.percent}%`
      )
    );
    snapBox.appendChild(stat1);

    const recentParts = [
      `${replanSummary.recent14dDone} DONE`,
      `${replanSummary.recent14dMissed} MISSED`,
    ];
    if (replanSummary.overdueOnceCount > 0) {
      recentParts.push(`${replanSummary.overdueOnceCount} CARRIED`);
    }
    const stat2 = el('div', 'replan-stat-row');
    stat2.appendChild(el('span', 'meta-key', 'LAST 14D'));
    stat2.appendChild(el('span', 'meta-val mono', recentParts.join(' · ')));
    snapBox.appendChild(stat2);

    const allTaskSummaries = [
      ...replanSummary.milestones.flatMap((m) => m.tasks),
      ...replanSummary.directTasks,
    ];
    if (allTaskSummaries.length > 0) {
      const taskPreviewList = el('div', 'replan-task-list');
      const shown = allTaskSummaries.slice(0, 4);
      for (const t of shown) {
        const line = el('span', 'replan-task-item mono', `${t.title} · ${t.statusLabel}`);
        taskPreviewList.appendChild(line);
      }
      if (allTaskSummaries.length > shown.length) {
        taskPreviewList.appendChild(
          el(
            'span',
            'replan-task-item mono',
            `+${allTaskSummaries.length - shown.length} MORE TASKS IN PROMPT`
          )
        );
      }
      snapBox.appendChild(taskPreviewList);
    }

    promptSec.appendChild(snapBox);
  }

  const formErr = el('p', 'sheet-error');
  formErr.hidden = true;

  const outcomeGroup = el('div', 'field-group');
  const outcomeLabel = el('label', 'field-label', 'OUTCOME');
  outcomeLabel.setAttribute('for', 'imp-outcome');
  const outcomeInput = el('input', 'field-input');
  outcomeInput.id = 'imp-outcome';
  outcomeInput.type = 'text';
  outcomeInput.placeholder = 'Concrete finish line';
  outcomeInput.maxLength = 180;
  outcomeInput.value = state.outcome;
  outcomeInput.addEventListener('input', () => {
    state.outcome = outcomeInput.value;
    formErr.hidden = true;
    syncPromptTextarea();
  });
  outcomeGroup.append(outcomeLabel, outcomeInput);

  const datesRow = el('div', 'sheet-row-2');
  const todayGroup = el('div', 'field-group');
  const todayLabel = el('label', 'field-label', 'TODAY (DD/MM/YYYY)');
  todayLabel.setAttribute('for', 'imp-today');
  const todayInput = createDMYInput(
    'imp-today',
    parseDDMMYYYYToISO(state.todayRaw) ?? '',
    (raw) => {
      state.todayRaw = raw;
      formErr.hidden = true;
      syncPromptTextarea();
    }
  );
  todayInput.value = state.todayRaw;
  todayGroup.append(todayLabel, todayInput);

  const deadlineGroup = el('div', 'field-group');
  const deadlineLabel = el('label', 'field-label', 'DEADLINE (DD/MM/YYYY)');
  deadlineLabel.setAttribute('for', 'imp-deadline');
  const deadlineInput = createDMYInput(
    'imp-deadline',
    parseDDMMYYYYToISO(state.deadlineRaw) ?? '',
    (raw) => {
      state.deadlineRaw = raw;
      formErr.hidden = true;
      syncPromptTextarea();
    }
  );
  deadlineInput.value = state.deadlineRaw;
  deadlineGroup.append(deadlineLabel, deadlineInput);
  datesRow.append(todayGroup, deadlineGroup);

  const timeGroup = el('div', 'field-group');
  const timeLabel = el('label', 'field-label', 'TIME AVAILABLE FOR TASKS (MIN / DAY)');
  timeLabel.setAttribute('for', 'imp-minutes');
  const timeInput = el('input', 'field-input mono');
  timeInput.id = 'imp-minutes';
  timeInput.type = 'number';
  timeInput.min = '5';
  timeInput.max = '600';
  timeInput.inputMode = 'numeric';
  timeInput.value = state.dailyMinutesRaw;
  timeInput.addEventListener('input', () => {
    state.dailyMinutesRaw = timeInput.value;
    formErr.hidden = true;
    syncPromptTextarea();
    syncLoadSummary();
  });
  timeGroup.append(timeLabel, timeInput);

  const descGroup = el('div', 'field-group');
  const descLabel = el('label', 'field-label', 'SOME DESCRIPTION');
  descLabel.setAttribute('for', 'imp-desc');
  const descInput = el('textarea', 'field-textarea');
  descInput.id = 'imp-desc';
  descInput.rows = 3;
  descInput.placeholder = 'Current level, schedule, constraints, tools';
  descInput.value = state.description;
  descInput.addEventListener('input', () => {
    state.description = descInput.value;
    syncPromptTextarea();
  });
  descGroup.append(descLabel, descInput);

  const promptActions = el('div', 'import-actions-row');
  const copyPromptBtn = el('button', 'btn btn-primary btn-compact', 'COPY PROMPT');
  copyPromptBtn.type = 'button';

  const viewPromptBtn = el(
    'button',
    'btn btn-outline btn-compact',
    state.showPromptText ? 'HIDE PROMPT' : 'VIEW PROMPT'
  );
  viewPromptBtn.type = 'button';

  const promptPreviewWrap = el('div', 'import-code-wrap');
  promptPreviewWrap.hidden = !state.showPromptText;
  const promptPreviewTa = el('textarea', 'field-textarea mono import-code-ta');
  promptPreviewTa.readOnly = true;
  promptPreviewTa.rows = 10;
  promptPreviewTa.setAttribute('aria-label', 'Generated planner prompt');
  promptPreviewWrap.appendChild(promptPreviewTa);

  function generatePromptText(input: PlanPromptInput): string {
    return replanSummary ? buildReplanPrompt(input, replanSummary) : buildPlannerPrompt(input);
  }

  function syncPromptTextarea() {
    if (!state.showPromptText) return;
    const input = readPromptInputFromState(state);
    const err = validatePlanPromptInput(input);
    if (err) {
      promptPreviewTa.value = '';
      promptPreviewTa.placeholder = err;
    } else {
      promptPreviewTa.value = generatePromptText(input);
    }
  }

  copyPromptBtn.addEventListener('click', async () => {
    const input = readPromptInputFromState(state);
    const err = validatePlanPromptInput(input);
    if (err) {
      formErr.textContent = err;
      formErr.hidden = false;
      return;
    }
    const prompt = generatePromptText(input);
    const copied = await copyText(prompt);
    if (copied) {
      showToast('Copied');
    } else {
      state.showPromptText = true;
      promptPreviewWrap.hidden = false;
      viewPromptBtn.textContent = 'HIDE PROMPT';
      promptPreviewTa.value = prompt;
      promptPreviewTa.focus();
      promptPreviewTa.select();
      showToast('Select and copy prompt');
    }
  });

  viewPromptBtn.addEventListener('click', () => {
    state.showPromptText = !state.showPromptText;
    promptPreviewWrap.hidden = !state.showPromptText;
    viewPromptBtn.textContent = state.showPromptText ? 'HIDE PROMPT' : 'VIEW PROMPT';
    syncPromptTextarea();
  });

  syncPromptTextarea();
  promptActions.append(copyPromptBtn, viewPromptBtn);
  promptSec.append(
    outcomeGroup,
    datesRow,
    timeGroup,
    descGroup,
    formErr,
    promptActions,
    promptPreviewWrap
  );
  root.appendChild(promptSec);

  /* =========================================================================
   * STEP 2: PASTE AI REPLY & VALIDATE (Plain Text Only)
   * ========================================================================= */
  const pasteSec = el('section', 'import-section');
  pasteSec.appendChild(el('h2', 'section-label', '02. PASTE AI REPLY'));

  const pasteHint = el(
    'p',
    'import-hint',
    'Paste the JSON reply (code fences or extra text are accepted). Nothing is saved until IMPORT.'
  );

  const pasteTa = el('textarea', 'field-textarea mono import-code-ta');
  pasteTa.id = 'imp-paste';
  pasteTa.rows = 7;
  pasteTa.placeholder = '{ "version": 1, "goal": "...", "milestones": [ ... ] }';
  pasteTa.setAttribute('aria-label', 'AI reply JSON');
  pasteTa.value = state.pasteRaw;
  pasteTa.addEventListener('input', () => {
    state.pasteRaw = pasteTa.value;
  });

  const pasteActions = el('div', 'import-actions-row');
  const previewBtn = el('button', 'btn btn-primary btn-compact', 'PREVIEW PLAN');
  previewBtn.type = 'button';
  previewBtn.addEventListener('click', () => {
    const result = parseAndValidatePlanText(state.pasteRaw);
    if (!result.ok) {
      state.errors = result.errors;
      state.draft = null;
      state.previewErrors = [];
      state.showFixPromptText = false;
    } else {
      state.errors = [];
      state.showFixPromptText = false;
      state.draft = result.draft;
      state.previewErrors = [];
    }
    ctx.rerender();
  });

  const clearBtn = el('button', 'btn btn-outline btn-compact', 'CLEAR');
  clearBtn.type = 'button';
  clearBtn.disabled = !state.pasteRaw && !state.draft && state.errors.length === 0;
  clearBtn.addEventListener('click', () => {
    state.pasteRaw = '';
    state.errors = [];
    state.draft = null;
    state.previewErrors = [];
    state.showFixPromptText = false;
    ctx.rerender();
  });

  pasteActions.append(previewBtn, clearBtn);
  pasteSec.append(pasteHint, pasteTa, pasteActions);

  // Invalid plan panel with COPY FIX PROMPT
  if (state.errors.length > 0) {
    const errBox = el('div', 'import-error-box');
    errBox.setAttribute('role', 'alert');
    errBox.appendChild(el('h3', 'import-error-title', 'INVALID PLAN'));

    const errList = el('ul', 'import-error-list');
    for (const msg of state.errors) {
      errList.appendChild(el('li', 'import-error-item', msg));
    }
    errBox.appendChild(errList);

    const fixActions = el('div', 'import-actions-row');
    const copyFixBtn = el('button', 'btn btn-outline btn-compact', 'COPY FIX PROMPT');
    copyFixBtn.type = 'button';

    const fixTaWrap = el('div', 'import-code-wrap');
    fixTaWrap.hidden = !state.showFixPromptText;
    const fixTa = el('textarea', 'field-textarea mono import-code-ta');
    fixTa.readOnly = true;
    fixTa.rows = 8;
    fixTa.setAttribute('aria-label', 'Fix prompt');
    fixTaWrap.appendChild(fixTa);

    copyFixBtn.addEventListener('click', async () => {
      const promptInput = readPromptInputFromState(state);
      const fixPrompt = buildFixPrompt(state.pasteRaw, state.errors, promptInput);
      const copied = await copyText(fixPrompt);
      if (copied) {
        showToast('Fix prompt copied');
      } else {
        state.showFixPromptText = true;
        fixTaWrap.hidden = false;
        fixTa.value = fixPrompt;
        fixTa.focus();
        fixTa.select();
        showToast('Select and copy fix prompt');
      }
    });

    fixActions.appendChild(copyFixBtn);
    errBox.append(fixActions, fixTaWrap);
    pasteSec.appendChild(errBox);
  }

  root.appendChild(pasteSec);

  /* =========================================================================
   * STEP 3: EDITABLE PREVIEW & IMPORT
   * ========================================================================= */
  const loadSummaryEl = el('div', 'import-load-box');

  function syncLoadSummary() {
    while (loadSummaryEl.firstChild) loadSummaryEl.removeChild(loadSummaryEl.firstChild);
    if (!state.draft) {
      loadSummaryEl.hidden = true;
      return;
    }
    const mins = Number(state.dailyMinutesRaw);
    const budget = Number.isFinite(mins) && mins > 0 ? mins : 45;
    const warnings = checkDailyPlanLoad(state.draft, budget);
    if (warnings.length === 0) {
      loadSummaryEl.hidden = true;
      return;
    }
    loadSummaryEl.hidden = false;
    loadSummaryEl.appendChild(
      el(
        'span',
        'import-load-title mono',
        `LOAD CHECK · ${warnings.length} DAY${warnings.length === 1 ? '' : 'S'} OVER LIMIT`
      )
    );
    const previewDays = warnings.slice(0, 4);
    for (const w of previewDays) {
      const flags: string[] = [];
      if (w.exceedsCount) flags.push(`${w.taskCount} TASKS > 5`);
      if (w.exceedsMinutes) flags.push(`${w.totalMinutes}M > ${budget}M`);
      loadSummaryEl.appendChild(
        el(
          'span',
          'import-load-line mono',
          `${formatDayDDMMYYYY(w.day)} · ${flags.join(' · ')}`
        )
      );
    }
    if (warnings.length > 4) {
      loadSummaryEl.appendChild(
        el('span', 'import-load-line mono', `+${warnings.length - 4} MORE DAYS`)
      );
    }
  }

  if (state.draft) {
    const draft = state.draft;
    const prevSec = el('section', 'import-section');
    prevSec.appendChild(el('h2', 'section-label', '03. EDITABLE PREVIEW'));

    const planMeta = el('div', 'import-plan-meta');
    planMeta.appendChild(el('div', 'detail-title', draft.goal));
    if (draft.note) {
      const noteBox = el('p', 'import-note-box', draft.note);
      planMeta.appendChild(noteBox);
    }
    prevSec.appendChild(planMeta);

    syncLoadSummary();
    prevSec.appendChild(loadSummaryEl);

    draft.milestones.forEach((ms, mIdx) => {
      const msBlock = el('div', 'import-ms-block');

      const msHead = el('div', 'import-ms-head');
      msHead.appendChild(el('span', 'milestone-index mono', String(mIdx + 1).padStart(2, '0')));
      const msTitleInput = el('input', 'field-input import-inline-input');
      msTitleInput.type = 'text';
      msTitleInput.value = ms.title;
      msTitleInput.setAttribute('aria-label', `Milestone ${mIdx + 1} title`);
      msTitleInput.addEventListener('input', () => {
        ms.title = msTitleInput.value;
      });
      msHead.appendChild(msTitleInput);

      const delMsBtn = el('button', 'icon-btn');
      delMsBtn.type = 'button';
      delMsBtn.setAttribute('aria-label', `Remove milestone ${mIdx + 1}`);
      delMsBtn.appendChild(iconTrash(15));
      delMsBtn.addEventListener('click', () => {
        draft.milestones.splice(mIdx, 1);
        ctx.rerender();
      });
      msHead.appendChild(delMsBtn);
      msBlock.appendChild(msHead);

      ms.tasks.forEach((task, tIdx) => {
        const card = el('div', 'import-task-row');

        const titleRow = el('div', 'import-task-title-row');
        const tTitleInput = el('input', 'field-input import-inline-input');
        tTitleInput.type = 'text';
        tTitleInput.value = task.title;
        tTitleInput.setAttribute('aria-label', `Task ${mIdx + 1}.${tIdx + 1} title`);
        tTitleInput.addEventListener('input', () => {
          task.title = tTitleInput.value;
        });

        const delTaskBtn = el('button', 'icon-btn');
        delTaskBtn.type = 'button';
        delTaskBtn.setAttribute('aria-label', `Remove task ${mIdx + 1}.${tIdx + 1}`);
        delTaskBtn.appendChild(iconTrash(15));
        delTaskBtn.addEventListener('click', () => {
          ms.tasks.splice(tIdx, 1);
          ctx.rerender();
        });
        titleRow.append(tTitleInput, delTaskBtn);

        const metaGrid = el('div', 'import-task-grid');

        const typeSel = el('select', 'field-select mono');
        typeSel.setAttribute('aria-label', `Task ${mIdx + 1}.${tIdx + 1} type`);
        for (const tp of ['once', 'daily', 'weekly'] as TaskType[]) {
          const opt = el('option', undefined, tp.toUpperCase());
          opt.value = tp;
          typeSel.appendChild(opt);
        }
        typeSel.value = task.type;
        typeSel.addEventListener('change', () => {
          const nextType = typeSel.value as TaskType;
          task.type = nextType;
          if (nextType === 'once') {
            task.end = task.start;
            task.timesPerWeek = null;
          } else if (nextType === 'weekly') {
            task.timesPerWeek = task.timesPerWeek ?? 3;
          } else {
            task.timesPerWeek = null;
          }
          ctx.rerender();
        });

        const minInput = el('input', 'field-input mono');
        minInput.type = 'number';
        minInput.min = '1';
        minInput.max = '600';
        minInput.inputMode = 'numeric';
        minInput.value = String(task.minutes);
        minInput.setAttribute('aria-label', `Task ${mIdx + 1}.${tIdx + 1} minutes`);
        minInput.addEventListener('input', () => {
          task.minutes = Math.round(Number(minInput.value));
          syncLoadSummary();
        });

        const startInp = createDMYInput(
          `imp-t-${mIdx}-${tIdx}-s`,
          task.start,
          (raw) => {
            const iso = parseDDMMYYYYToISO(raw);
            task.start = iso ?? '';
            if (task.type === 'once' && iso) {
              task.end = iso;
            }
            syncLoadSummary();
          }
        );
        startInp.setAttribute('aria-label', `Task ${mIdx + 1}.${tIdx + 1} start date`);

        metaGrid.append(typeSel, minInput, startInp);

        if (task.type !== 'once') {
          const endInp = createDMYInput(
            `imp-t-${mIdx}-${tIdx}-e`,
            task.end,
            (raw) => {
              task.end = parseDDMMYYYYToISO(raw) ?? '';
              syncLoadSummary();
            }
          );
          endInp.setAttribute('aria-label', `Task ${mIdx + 1}.${tIdx + 1} end date`);
          metaGrid.appendChild(endInp);
        }

        if (task.type === 'weekly') {
          const tpwSel = el('select', 'field-select mono');
          tpwSel.setAttribute('aria-label', `Task ${mIdx + 1}.${tIdx + 1} times per week`);
          for (let n = 1; n <= 6; n += 1) {
            const opt = el('option', undefined, `${n}/WK`);
            opt.value = String(n);
            tpwSel.appendChild(opt);
          }
          tpwSel.value = String(task.timesPerWeek ?? 3);
          tpwSel.addEventListener('change', () => {
            task.timesPerWeek = Number(tpwSel.value);
          });
          metaGrid.appendChild(tpwSel);
        }

        card.append(titleRow, metaGrid);
        msBlock.appendChild(card);
      });

      prevSec.appendChild(msBlock);
    });

    if (state.previewErrors.length > 0) {
      const pErrBox = el('div', 'import-error-box');
      pErrBox.appendChild(el('h3', 'import-error-title', 'FIX BEFORE IMPORT'));
      const ul = el('ul', 'import-error-list');
      for (const msg of state.previewErrors) {
        ul.appendChild(el('li', 'import-error-item', msg));
      }
      pErrBox.appendChild(ul);
      prevSec.appendChild(pErrBox);
    }

    if (hasExistingStructure) {
      const modeGroup = el('div', 'field-group');
      modeGroup.appendChild(el('span', 'field-label', 'EXISTING ITEMS'));
      const seg = el('div', 'segmented-control');

      const appendBtn = el(
        'button',
        `segmented-item${state.mode === 'append' ? ' is-active' : ''}`,
        'APPEND'
      );
      appendBtn.type = 'button';
      appendBtn.addEventListener('click', () => {
        state.mode = 'append';
        ctx.rerender();
      });

      const replaceBtn = el(
        'button',
        `segmented-item${state.mode === 'replace' ? ' is-active' : ''}`,
        'REPLACE'
      );
      replaceBtn.type = 'button';
      replaceBtn.addEventListener('click', () => {
        state.mode = 'replace';
        ctx.rerender();
      });

      seg.append(appendBtn, replaceBtn);
      modeGroup.appendChild(seg);
      if (state.mode === 'replace') {
        modeGroup.appendChild(
          el('p', 'pref-note', 'Removes current milestones and tasks. Past history stays intact.')
        );
      }
      prevSec.appendChild(modeGroup);
    }

    const footer = el('div', 'import-actions-row');
    const discardBtn = el('button', 'btn btn-outline btn-compact', 'DISCARD');
    discardBtn.type = 'button';
    discardBtn.addEventListener('click', () => {
      state.draft = null;
      state.previewErrors = [];
      ctx.rerender();
    });

    const importBtn = el(
      'button',
      'btn btn-primary btn-compact',
      isReplan ? 'APPLY REPLAN' : 'IMPORT'
    );
    importBtn.type = 'button';
    importBtn.addEventListener('click', () => {
      const draftErrors = validatePlanDraft(draft);
      if (draftErrors.length > 0) {
        state.previewErrors = draftErrors;
        ctx.rerender();
        return;
      }

      const parsedDeadline = parseDDMMYYYYToISO(state.deadlineRaw) ?? goal.deadline;
      const parsedMins = Number(state.dailyMinutesRaw);
      const safeMins =
        Number.isFinite(parsedMins) && parsedMins >= 5 && parsedMins <= 600
          ? parsedMins
          : (goal.dailyMinutes ?? 45);

      const res = applyImportedPlan(
        ctx.getStore(),
        goal.id,
        draft,
        {
          outcome: state.outcome.trim() || goal.title,
          deadline: parsedDeadline,
          dailyMinutes: safeMins,
          description: state.description,
        },
        hasExistingStructure ? state.mode : 'append'
      );

      ctx.commitStore(res.store);
      ctx.navigate(`goals/${goal.id}`);
      showToast(isReplan ? 'Plan updated' : 'Plan imported', {
        actionLabel: 'UNDO',
        onAction: () => {
          ctx.commitStore(res.snapshot);
          ctx.rerender();
        },
      });
    });

    footer.append(discardBtn, importBtn);
    prevSec.appendChild(footer);
    root.appendChild(prevSec);
  }

  return root;
}
