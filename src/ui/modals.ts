import {
  addDays,
  formatDateInputAutoSlash,
  formatDayDDMMYYYY,
  getLogicalDay,
  parseDDMMYYYYToISO,
} from '../domain/dates.ts';
import type { Goal, Milestone, Task, TaskType, TodoItem } from '../domain/types.ts';
import {
  validateGoalInput,
  validateTaskInput,
  validateTodoInput,
  type GoalInput,
  type TaskInput,
  type TodoInput,
} from '../domain/store.ts';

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

function createDDMMYYYYInput(id: string, initialIsoDay: string | null): HTMLInputElement {
  const input = el('input', 'field-input mono');
  input.id = id;
  input.type = 'text';
  input.inputMode = 'numeric';
  input.maxLength = 10;
  input.placeholder = 'DD/MM/YYYY';
  input.autocomplete = 'off';
  input.value = initialIsoDay ? formatDayDDMMYYYY(initialIsoDay) : '';
  input.addEventListener('input', () => {
    const formatted = formatDateInputAutoSlash(input.value);
    if (input.value !== formatted) {
      input.value = formatted;
    }
  });
  return input;
}

function openSheet(title: string, buildBody: (close: () => void, panel: HTMLElement) => void): void {
  const existing = document.querySelector('.sheet-backdrop');
  if (existing) existing.remove();

  const backdrop = el('div', 'sheet-backdrop');
  const panel = el('div', 'sheet-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', title);

  panel.appendChild(el('h2', 'sheet-title', title));

  const close = () => {
    window.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener('keydown', onKeyDown);

  buildBody(close, panel);
  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);

  const firstInput = panel.querySelector<HTMLElement>('input, select, button');
  firstInput?.focus();
}

export function openGoalSheet({
  goal = null,
  onSave,
}: {
  goal?: Goal | null;
  onSave: (input: GoalInput) => void;
}): void {
  const isEdit = Boolean(goal);
  const defaultDeadline = goal?.deadline ?? getLogicalDay();

  openSheet(isEdit ? 'EDIT GOAL' : 'NEW GOAL', (close, panel) => {
    const form = el('form', 'sheet-form');
    form.noValidate = true;

    const titleGroup = el('div', 'field-group');
    const titleLabel = el('label', 'field-label', 'GOAL TITLE');
    titleLabel.setAttribute('for', 'goal-title-input');
    const titleInput = el('input', 'field-input');
    titleInput.id = 'goal-title-input';
    titleInput.type = 'text';
    titleInput.placeholder = 'e.g. Ship mobile release';
    titleInput.maxLength = 120;
    titleInput.value = goal?.title ?? '';
    titleGroup.append(titleLabel, titleInput);

    const deadlineGroup = el('div', 'field-group');
    const deadlineLabel = el('label', 'field-label', 'DEADLINE (DD/MM/YYYY)');
    deadlineLabel.setAttribute('for', 'goal-deadline-input');
    const deadlineInput = createDDMMYYYYInput('goal-deadline-input', defaultDeadline);
    deadlineGroup.append(deadlineLabel, deadlineInput);

    const errEl = el('p', 'sheet-error');
    errEl.hidden = true;

    const actions = el('div', 'sheet-actions');
    const cancelBtn = el('button', 'btn btn-outline btn-compact', 'CANCEL');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', close);

    const saveBtn = el('button', 'btn btn-primary btn-compact', 'SAVE');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(titleGroup, deadlineGroup, errEl, actions);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const parsedDeadline = parseDDMMYYYYToISO(deadlineInput.value) ?? '';
      const input: GoalInput = {
        title: titleInput.value,
        deadline: parsedDeadline,
      };
      const error = validateGoalInput(input);
      if (error) {
        errEl.textContent = error;
        errEl.hidden = false;
        return;
      }
      close();
      onSave(input);
    });

    panel.appendChild(form);
  });
}

export function openMilestoneSheet({
  milestone = null,
  onSave,
}: {
  milestone?: Milestone | null;
  onSave: (title: string) => void;
}): void {
  const isEdit = Boolean(milestone);

  openSheet(isEdit ? 'EDIT MILESTONE' : 'NEW MILESTONE', (close, panel) => {
    const form = el('form', 'sheet-form');
    form.noValidate = true;

    const titleGroup = el('div', 'field-group');
    const titleLabel = el('label', 'field-label', 'MILESTONE TITLE');
    titleLabel.setAttribute('for', 'ms-title-input');
    const titleInput = el('input', 'field-input');
    titleInput.id = 'ms-title-input';
    titleInput.type = 'text';
    titleInput.placeholder = 'e.g. Core layout';
    titleInput.maxLength = 120;
    titleInput.value = milestone?.title ?? '';
    titleGroup.append(titleLabel, titleInput);

    const errEl = el('p', 'sheet-error');
    errEl.hidden = true;

    const actions = el('div', 'sheet-actions');
    const cancelBtn = el('button', 'btn btn-outline btn-compact', 'CANCEL');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', close);

    const saveBtn = el('button', 'btn btn-primary btn-compact', 'SAVE');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(titleGroup, errEl, actions);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const cleaned = titleInput.value.trim();
      if (!cleaned) {
        errEl.textContent = 'Title required';
        errEl.hidden = false;
        return;
      }
      close();
      onSave(cleaned);
    });

    panel.appendChild(form);
  });
}

export function openTaskSheet({
  goalId,
  milestones,
  task = null,
  defaultMilestoneId = null,
  onSave,
}: {
  goalId: string;
  milestones: Milestone[];
  task?: Task | null;
  defaultMilestoneId?: string | null;
  onSave: (input: TaskInput) => void;
}): void {
  const isEdit = Boolean(task);
  const today = getLogicalDay();
  let selectedType: TaskType = task?.type ?? 'daily';
  let selectedWeeklyTarget = task?.timesPerWeek ?? 3;

  openSheet(isEdit ? 'EDIT TASK' : 'NEW TASK', (close, panel) => {
    const form = el('form', 'sheet-form');
    form.noValidate = true;

    const titleGroup = el('div', 'field-group');
    const titleLabel = el('label', 'field-label', 'TASK TITLE');
    titleLabel.setAttribute('for', 'task-title-input');
    const titleInput = el('input', 'field-input');
    titleInput.id = 'task-title-input';
    titleInput.type = 'text';
    titleInput.placeholder = 'Start with a verb';
    titleInput.maxLength = 140;
    titleInput.value = task?.title ?? '';
    titleGroup.append(titleLabel, titleInput);

    // Type segmented control
    const typeGroup = el('div', 'field-group');
    typeGroup.appendChild(el('span', 'field-label', 'CADENCE'));
    const seg = el('div', 'segmented-control');
    const types: { id: TaskType; label: string }[] = [
      { id: 'once', label: 'ONCE' },
      { id: 'daily', label: 'DAILY' },
      { id: 'weekly', label: 'WEEKLY' },
    ];
    const typeButtons = new Map<TaskType, HTMLButtonElement>();
    for (const item of types) {
      const btn = el('button', 'segmented-item', item.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        selectedType = item.id;
        syncTypeUI();
      });
      typeButtons.set(item.id, btn);
      seg.appendChild(btn);
    }
    typeGroup.appendChild(seg);

    // Minutes + Milestone
    const row2 = el('div', 'sheet-row-2');
    const minGroup = el('div', 'field-group');
    const minLabel = el('label', 'field-label', 'MINUTES');
    minLabel.setAttribute('for', 'task-min-input');
    const minInput = el('input', 'field-input mono');
    minInput.id = 'task-min-input';
    minInput.type = 'number';
    minInput.min = '1';
    minInput.max = '600';
    minInput.inputMode = 'numeric';
    minInput.value = String(task?.minutes ?? 20);
    minGroup.append(minLabel, minInput);

    const msGroup = el('div', 'field-group');
    const msLabel = el('label', 'field-label', 'MILESTONE');
    msLabel.setAttribute('for', 'task-ms-select');
    const msSelect = el('select', 'field-select');
    msSelect.id = 'task-ms-select';
    const noneOpt = el('option', undefined, 'Direct to goal');
    noneOpt.value = '';
    msSelect.appendChild(noneOpt);
    const activeMilestones = milestones
      .slice()
      .sort((a, b) => a.order - b.order);
    for (const m of activeMilestones) {
      const opt = el('option', undefined, `${String(m.order).padStart(2, '0')} · ${m.title}`);
      opt.value = m.id;
      msSelect.appendChild(opt);
    }
    msSelect.value = task ? task.milestoneId ?? '' : defaultMilestoneId ?? '';
    msGroup.append(msLabel, msSelect);
    row2.append(minGroup, msGroup);

    // Weekly target (1..6)
    const weeklyGroup = el('div', 'field-group');
    weeklyGroup.appendChild(el('span', 'field-label', 'TIMES PER WEEK (1–6)'));
    const weeklySeg = el('div', 'segmented-control');
    const weeklyButtons = new Map<number, HTMLButtonElement>();
    for (let n = 1; n <= 6; n += 1) {
      const btn = el('button', 'segmented-item mono', String(n));
      btn.type = 'button';
      btn.addEventListener('click', () => {
        selectedWeeklyTarget = n;
        syncWeeklyButtons();
      });
      weeklyButtons.set(n, btn);
      weeklySeg.appendChild(btn);
    }
    weeklyGroup.appendChild(weeklySeg);

    // Dates (strictly DD/MM/YYYY inputs)
    const dateRow = el('div', 'sheet-row-2');
    const startGroup = el('div', 'field-group');
    const startLabel = el('label', 'field-label', 'START DATE');
    startLabel.setAttribute('for', 'task-start-input');
    const startInput = createDDMMYYYYInput('task-start-input', task?.startDate ?? today);
    startGroup.append(startLabel, startInput);

    const endGroup = el('div', 'field-group');
    const endLabel = el('label', 'field-label', 'END DATE (OPT)');
    endLabel.setAttribute('for', 'task-end-input');
    const endInput = createDDMMYYYYInput(
      'task-end-input',
      task?.type !== 'once' ? task?.endDate ?? null : null
    );
    endGroup.append(endLabel, endInput);
    dateRow.append(startGroup, endGroup);

    const errEl = el('p', 'sheet-error');
    errEl.hidden = true;

    const actions = el('div', 'sheet-actions');
    const cancelBtn = el('button', 'btn btn-outline btn-compact', 'CANCEL');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', close);

    const saveBtn = el('button', 'btn btn-primary btn-compact', 'SAVE');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(titleGroup, typeGroup, row2, weeklyGroup, dateRow, errEl, actions);

    function syncWeeklyButtons() {
      for (const [n, btn] of weeklyButtons.entries()) {
        btn.classList.toggle('is-active', n === selectedWeeklyTarget);
      }
    }

    function syncTypeUI() {
      for (const [id, btn] of typeButtons.entries()) {
        btn.classList.toggle('is-active', id === selectedType);
      }
      const isOnce = selectedType === 'once';
      const isWeekly = selectedType === 'weekly';
      weeklyGroup.hidden = !isWeekly;
      endGroup.hidden = isOnce;
      startLabel.textContent = isOnce ? 'SCHEDULED (DD/MM/YYYY)' : 'START (DD/MM/YYYY)';
      syncWeeklyButtons();
    }

    syncTypeUI();

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const parsedStart = parseDDMMYYYYToISO(startInput.value) ?? '';
      const rawEndTrimmed = endInput.value.trim();
      const parsedEnd =
        selectedType === 'once'
          ? parsedStart
          : rawEndTrimmed === ''
            ? null
            : (parseDDMMYYYYToISO(rawEndTrimmed) ?? 'invalid');

      const input: TaskInput = {
        goalId,
        milestoneId: msSelect.value || null,
        title: titleInput.value,
        type: selectedType,
        minutes: Number(minInput.value),
        startDate: parsedStart,
        endDate: parsedEnd,
        timesPerWeek: selectedType === 'weekly' ? selectedWeeklyTarget : null,
      };
      const error = validateTaskInput(input);
      if (error) {
        errEl.textContent = error;
        errEl.hidden = false;
        return;
      }
      close();
      onSave(input);
    });

    panel.appendChild(form);
  });
}

export function openConfirmDeleteSheet({
  title = 'CONFIRM DELETE',
  message,
  confirmLabel = 'DELETE',
  onConfirm,
}: {
  title?: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
}): void {
  openSheet(title, (close, panel) => {
    const body = el('div', 'sheet-form');
    const msgEl = el('p', 'confirm-delete-msg', message);
    const actions = el('div', 'sheet-actions');

    const cancelBtn = el('button', 'btn btn-outline btn-compact', 'CANCEL');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', close);

    const confirmBtn = el(
      'button',
      'btn btn-outline btn-compact btn-danger-outline',
      confirmLabel
    );
    confirmBtn.type = 'button';
    confirmBtn.addEventListener('click', () => {
      close();
      onConfirm();
    });

    actions.append(cancelBtn, confirmBtn);
    body.append(msgEl, actions);
    panel.appendChild(body);
  });
}

export function openTodoSheet({
  todo = null,
  activeGoals = [],
  onSave,
  onMoveToGoal,
}: {
  todo?: TodoItem | null;
  activeGoals?: Goal[];
  onSave: (input: TodoInput) => void;
  onMoveToGoal?: (goalId: string) => void;
}): void {
  const isEdit = Boolean(todo);
  let pinned = todo?.pinned ?? false;

  openSheet(isEdit ? 'EDIT TO-DO' : 'NEW TO-DO', (close, panel) => {
    const form = el('form', 'sheet-form');
    form.noValidate = true;

    const titleGroup = el('div', 'field-group');
    const titleLabel = el('label', 'field-label', 'TO-DO TITLE');
    titleLabel.setAttribute('for', 'todo-title-input');
    const titleInput = el('input', 'field-input');
    titleInput.id = 'todo-title-input';
    titleInput.type = 'text';
    titleInput.placeholder = 'e.g. Pay electricity bill';
    titleInput.maxLength = 140;
    titleInput.value = todo?.title ?? '';
    titleGroup.append(titleLabel, titleInput);

    const dueGroup = el('div', 'field-group');
    const dueLabel = el('label', 'field-label', 'DUE DATE (DD/MM/YYYY · OPT)');
    dueLabel.setAttribute('for', 'todo-due-input');

    const todayIso = getLogicalDay();
    const tomorrowIso = addDays(todayIso, 1);

    const chipRow = el('div', 'date-chip-row');
    chipRow.setAttribute('role', 'group');
    chipRow.setAttribute('aria-label', 'Quick due date options');

    const todayChip = el('button', 'date-chip mono', 'TODAY');
    todayChip.type = 'button';
    const tomorrowChip = el('button', 'date-chip mono', 'TOMORROW');
    tomorrowChip.type = 'button';
    const clearChip = el('button', 'date-chip mono date-chip-clear', 'CLEAR');
    clearChip.type = 'button';
    chipRow.append(todayChip, tomorrowChip, clearChip);

    const dueInput = createDDMMYYYYInput('todo-due-input', todo?.dueDate ?? null);

    function syncDateChips(): void {
      const raw = dueInput.value.trim();
      const parsed = parseDDMMYYYYToISO(raw);
      const isToday = parsed === todayIso;
      const isTomorrow = parsed === tomorrowIso;
      todayChip.classList.toggle('is-active', isToday);
      todayChip.setAttribute('aria-pressed', String(isToday));
      tomorrowChip.classList.toggle('is-active', isTomorrow);
      tomorrowChip.setAttribute('aria-pressed', String(isTomorrow));
      clearChip.disabled = raw === '';
    }

    todayChip.addEventListener('click', () => {
      dueInput.value = formatDayDDMMYYYY(todayIso);
      syncDateChips();
    });

    tomorrowChip.addEventListener('click', () => {
      dueInput.value = formatDayDDMMYYYY(tomorrowIso);
      syncDateChips();
    });

    clearChip.addEventListener('click', () => {
      dueInput.value = '';
      syncDateChips();
      dueInput.focus();
    });

    dueInput.addEventListener('input', syncDateChips);
    syncDateChips();

    dueGroup.append(dueLabel, chipRow, dueInput);

    const pinRow = el('div', 'theme-toggle-row todo-pin-switch-row');
    const pinLabel = el('span', 'field-label', 'PIN TO TODAY');
    const pinMeta = el('div', 'theme-toggle-meta');
    const pinState = el('span', 'theme-toggle-state mono', pinned ? 'ON' : 'OFF');
    const pinSwitch = el('button', 'switch');
    pinSwitch.type = 'button';
    pinSwitch.setAttribute('role', 'switch');
    pinSwitch.setAttribute('aria-checked', String(pinned));
    pinSwitch.setAttribute('aria-label', 'Pin to-do to Today tab');
    pinSwitch.appendChild(el('span', 'switch-thumb'));
    pinSwitch.addEventListener('click', () => {
      pinned = !pinned;
      pinState.textContent = pinned ? 'ON' : 'OFF';
      pinSwitch.setAttribute('aria-checked', String(pinned));
    });
    pinMeta.append(pinState, pinSwitch);
    pinRow.append(pinLabel, pinMeta);

    const notesGroup = el('div', 'field-group');
    const notesLabel = el('label', 'field-label', 'NOTES (OPT)');
    notesLabel.setAttribute('for', 'todo-notes-input');
    const notesInput = el('textarea', 'field-textarea');
    notesInput.id = 'todo-notes-input';
    notesInput.rows = 2;
    notesInput.maxLength = 400;
    notesInput.placeholder = 'Optional details...';
    notesInput.value = todo?.notes ?? '';
    notesGroup.append(notesLabel, notesInput);

    const errEl = el('p', 'sheet-error');
    errEl.hidden = true;

    const actions = el('div', 'sheet-actions');
    const cancelBtn = el('button', 'btn btn-outline btn-compact', 'CANCEL');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', close);

    const saveBtn = el('button', 'btn btn-primary btn-compact', 'SAVE');
    saveBtn.type = 'submit';
    actions.append(cancelBtn, saveBtn);

    form.append(titleGroup, dueGroup, pinRow, notesGroup, errEl, actions);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const rawDue = dueInput.value.trim();
      const parsedDue = rawDue === '' ? null : (parseDDMMYYYYToISO(rawDue) ?? 'invalid');
      const input: TodoInput = {
        title: titleInput.value,
        dueDate: parsedDue,
        pinned,
        notes: notesInput.value,
      };
      const error = validateTodoInput(input);
      if (error) {
        errEl.textContent = error;
        errEl.hidden = false;
        return;
      }
      close();
      onSave(input);
    });

    panel.appendChild(form);

    if (isEdit && onMoveToGoal && activeGoals.length > 0) {
      const moveBox = el('div', 'todo-move-box');
      const moveLabel = el('label', 'field-label', 'CONVERT TO GOAL TASK');
      moveLabel.setAttribute('for', 'todo-move-goal-select');
      const moveRow = el('div', 'todo-move-row');
      const goalSelect = el('select', 'field-select');
      goalSelect.id = 'todo-move-goal-select';
      for (const g of activeGoals) {
        const opt = el('option', undefined, g.title);
        opt.value = g.id;
        goalSelect.appendChild(opt);
      }
      const moveBtn = el('button', 'btn btn-outline btn-compact', 'MOVE');
      moveBtn.type = 'button';
      moveBtn.addEventListener('click', () => {
        if (!goalSelect.value) return;
        close();
        onMoveToGoal(goalSelect.value);
      });
      moveRow.append(goalSelect, moveBtn);
      moveBox.append(moveLabel, moveRow);
      panel.appendChild(moveBox);
    }
  });
}

