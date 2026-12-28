import {
  iconBack,
  iconChevronDown,
  iconChevronRight,
  iconChevronUp,
  iconPlus,
  showToast,
} from '@spaced/core';
import {
  buildFullYearHeatMap,
  buildHeatMapPage,
  computeGoalProgress,
  evaluateDayActivity,
} from '../domain/analytics.ts';
import {
  formatDayDDMMYYYY,
  formatTime12HourFromISO,
  getLogicalDay,
} from '../domain/dates.ts';
import { getTodaySummary } from '../domain/schedule.ts';
import {
  addGoal,
  addMilestone,
  addTask,
  moveMilestoneOrder,
  removeTaskLogById,
  setGoalStatus,
  softDeleteGoal,
  softDeleteMilestone,
  softDeleteTask,
  toggleTaskLog,
  updateGoal,
  updateMilestone,
  updateTask,
} from '../domain/store.ts';
import type { Goal, GoalProgress, GoalStatus, Milestone, Task, TasksStore } from '../domain/types.ts';
import { iconCheck, iconEdit, iconGemini, iconTrash } from './icons.ts';
import {
  openConfirmDeleteSheet,
  openGoalSheet,
  openMilestoneSheet,
  openTaskSheet,
} from './modals.ts';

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

export interface ViewContext {
  getStore: () => TasksStore;
  commitStore: (next: TasksStore) => void;
  navigate: (hashPath: string) => void;
  rerender: () => void;
}

function buildEmptyState(message: string, actionLabel: string, onAction: () => void): HTMLElement {
  const box = el('div', 'empty-state');
  box.appendChild(el('p', 'empty-state-text', message));
  const btn = el('button', 'btn btn-primary btn-compact', actionLabel);
  btn.type = 'button';
  btn.addEventListener('click', onAction);
  box.appendChild(btn);
  return box;
}

function buildProgressBlock(progress: GoalProgress): HTMLElement {
  const wrap = el('div', 'progress-block');
  const track = el('div', 'progress-track');
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', String(progress.planned));
  track.setAttribute('aria-valuenow', String(progress.completed));

  const fill = el('div', 'progress-fill');
  fill.style.width = `${progress.percent}%`;
  track.appendChild(fill);

  const label = el(
    'span',
    'progress-numbers mono',
    `${progress.completed} / ${progress.planned} · ${progress.percent}%`
  );
  wrap.append(track, label);
  return wrap;
}

function formatTaskScheduleMeta(task: Task): string {
  const parts: string[] = [];
  if (task.type === 'once') {
    parts.push('ONCE', formatDayDDMMYYYY(task.startDate));
  } else if (task.type === 'daily') {
    parts.push('DAILY', `FROM ${formatDayDDMMYYYY(task.startDate)}`);
    if (task.endDate) parts.push(`TO ${formatDayDDMMYYYY(task.endDate)}`);
  } else {
    parts.push(`WEEKLY ${task.timesPerWeek ?? 1}/WK`, `FROM ${formatDayDDMMYYYY(task.startDate)}`);
    if (task.endDate) parts.push(`TO ${formatDayDDMMYYYY(task.endDate)}`);
  }
  parts.push(`${task.minutes}M`);
  return parts.join(' · ');
}

/* =========================================================================
 * TODAY VIEW
 * ========================================================================= */
export function buildTodayView(ctx: ViewContext): HTMLElement {
  const root = el('div', 'tasks-view');
  const store = ctx.getStore();
  const logicalToday = getLogicalDay();
  const summary = getTodaySummary(store, logicalToday);

  const band = el('section', 'summary-band');
  const left = el('div', 'summary-left');
  left.appendChild(el('span', 'summary-kicker', 'TODAY'));
  left.appendChild(el('span', 'summary-date mono', formatDayDDMMYYYY(summary.day)));
  band.appendChild(left);

  const right = el('div', 'summary-right');
  right.appendChild(
    el('span', 'summary-count mono', `${summary.doneCount} / ${summary.totalCount} DONE`)
  );
  right.appendChild(
    el('span', 'summary-sub mono', `${summary.doneMinutes}M / ${summary.totalMinutes}M`)
  );
  band.appendChild(right);
  root.appendChild(band);

  const activeGoalCount = store.goals.filter(
    (g) => g.deletedAt === null && g.status === 'active'
  ).length;

  if (summary.totalCount === 0) {
    if (activeGoalCount === 0) {
      root.appendChild(
        buildEmptyState('0 active goals.', 'ADD GOAL', () => {
          openGoalSheet({
            onSave: (input) => {
              const res = addGoal(ctx.getStore(), input);
              ctx.commitStore(res.store);
              showToast('Goal saved');
              ctx.navigate(`goals/${res.goal.id}`);
            },
          });
        })
      );
    } else {
      root.appendChild(
        buildEmptyState('0 tasks due today.', 'OPEN GOALS', () => ctx.navigate('goals'))
      );
    }
    return root;
  }

  for (const group of summary.groups) {
    const block = el('section', 'group-block');
    const head = el('div', 'group-header');
    head.appendChild(el('h2', 'group-title', group.goal.title));
    head.appendChild(
      el('span', 'group-count mono', `${group.doneCount} / ${group.totalCount}`)
    );
    block.appendChild(head);

    const list = el('div', 'task-list');
    for (const item of group.items) {
      const row = el('button', `task-row${item.doneToday ? ' is-done' : ''}`);
      row.type = 'button';
      row.setAttribute('aria-pressed', String(item.doneToday));

      const checkBox = el('span', 'task-check');
      if (item.doneToday) {
        checkBox.appendChild(iconCheck(14));
      }
      row.appendChild(checkBox);

      const body = el('div', 'task-body');
      body.appendChild(el('span', 'task-title', item.task.title));

      const metaParts: string[] = [];
      if (item.task.type === 'once') {
        metaParts.push('ONCE');
        if (item.carriedFromDay) {
          metaParts.push(`DUE ${formatDayDDMMYYYY(item.carriedFromDay)}`);
        }
      } else if (item.task.type === 'daily') {
        metaParts.push('DAILY');
      } else {
        metaParts.push(`WEEKLY ${item.weeklyDoneCount}/${item.weeklyTarget}`);
      }
      metaParts.push(`${item.task.minutes}M`);
      if (item.milestone) {
        metaParts.push(item.milestone.title);
      }

      body.appendChild(el('span', 'task-meta mono', metaParts.join(' · ')));
      row.appendChild(body);

      row.addEventListener('click', () => {
        const res = toggleTaskLog(ctx.getStore(), item.task.id, logicalToday);
        ctx.commitStore(res.store);
        ctx.rerender();
        showToast(res.done ? 'Done' : 'Undone', {
          actionLabel: 'UNDO',
          onAction: () => {
            ctx.commitStore(res.snapshot);
            ctx.rerender();
          },
        });
      });

      list.appendChild(row);
    }

    block.appendChild(list);
    root.appendChild(block);
  }

  return root;
}

/* =========================================================================
 * GOALS LIST VIEW (with numeric progress & bar)
 * ========================================================================= */
export function buildGoalsView(
  ctx: ViewContext,
  filterStatus: GoalStatus,
  onFilterChange: (next: GoalStatus) => void
): HTMLElement {
  const root = el('div', 'tasks-view');
  const store = ctx.getStore();

  const toolbar = el('div', 'toolbar-row');
  const seg = el('div', 'segmented-control');
  const activeBtn = el(
    'button',
    `segmented-item${filterStatus === 'active' ? ' is-active' : ''}`,
    'ACTIVE'
  );
  activeBtn.type = 'button';
  activeBtn.addEventListener('click', () => onFilterChange('active'));

  const archivedBtn = el(
    'button',
    `segmented-item${filterStatus === 'archived' ? ' is-active' : ''}`,
    'ARCHIVED'
  );
  archivedBtn.type = 'button';
  archivedBtn.addEventListener('click', () => onFilterChange('archived'));

  seg.append(activeBtn, archivedBtn);
  toolbar.appendChild(seg);

  const newBtn = el('button', 'btn btn-primary btn-compact');
  newBtn.type = 'button';
  newBtn.appendChild(iconPlus(14));
  newBtn.appendChild(document.createTextNode('GOAL'));
  newBtn.addEventListener('click', () => {
    openGoalSheet({
      onSave: (input) => {
        const res = addGoal(ctx.getStore(), input);
        ctx.commitStore(res.store);
        showToast('Goal saved');
        ctx.navigate(`goals/${res.goal.id}`);
      },
    });
  });
  toolbar.appendChild(newBtn);
  root.appendChild(toolbar);

  const goals = store.goals
    .filter((g) => g.deletedAt === null && g.status === filterStatus)
    .slice()
    .sort((a, b) => a.deadline.localeCompare(b.deadline) || a.createdAt.localeCompare(b.createdAt));

  if (goals.length === 0) {
    if (filterStatus === 'active') {
      root.appendChild(
        buildEmptyState('0 active goals.', 'ADD GOAL', () => {
          openGoalSheet({
            onSave: (input) => {
              const res = addGoal(ctx.getStore(), input);
              ctx.commitStore(res.store);
              showToast('Goal saved');
              ctx.navigate(`goals/${res.goal.id}`);
            },
          });
        })
      );
    } else {
      root.appendChild(
        buildEmptyState('0 archived goals.', 'SHOW ACTIVE', () => onFilterChange('active'))
      );
    }
    return root;
  }

  const list = el('div', 'goal-list');
  for (const goal of goals) {
    const msCount = store.milestones.filter(
      (m) => m.goalId === goal.id && m.deletedAt === null
    ).length;
    const taskCount = store.tasks.filter(
      (t) => t.goalId === goal.id && t.deletedAt === null
    ).length;
    const progress = computeGoalProgress(store, goal);

    const row = el('button', 'goal-row');
    row.type = 'button';
    const main = el('div', 'goal-row-main');
    main.appendChild(el('span', 'goal-row-title', goal.title));
    main.appendChild(
      el(
        'span',
        'goal-row-meta mono',
        `DUE ${formatDayDDMMYYYY(goal.deadline)} · ${msCount} MILESTONES · ${taskCount} TASKS`
      )
    );
    main.appendChild(buildProgressBlock(progress));
    row.appendChild(main);

    const chev = el('span', 'goal-row-chevron');
    chev.appendChild(iconChevronRight(16));
    row.appendChild(chev);

    row.addEventListener('click', () => ctx.navigate(`goals/${goal.id}`));
    list.appendChild(row);
  }
  root.appendChild(list);

  return root;
}

/* =========================================================================
 * GOAL DETAIL VIEW (Milestones, Tasks & Progress)
 * ========================================================================= */
export function buildGoalDetailView(ctx: ViewContext, goal: Goal): HTMLElement {
  const root = el('div', 'tasks-view');
  const store = ctx.getStore();

  const milestones = store.milestones
    .filter((m) => m.goalId === goal.id && m.deletedAt === null)
    .slice()
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));

  const tasks = store.tasks
    .filter((t) => t.goalId === goal.id && t.deletedAt === null)
    .slice()
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.createdAt.localeCompare(b.createdAt));

  const progress = computeGoalProgress(store, goal);

  const head = el('section', 'detail-head');
  head.appendChild(el('h1', 'detail-title', goal.title));
  head.appendChild(
    el(
      'p',
      'detail-meta mono',
      `DEADLINE ${formatDayDDMMYYYY(goal.deadline)} · ${goal.status.toUpperCase()} · ${tasks.length} TASKS`
    )
  );
  head.appendChild(buildProgressBlock(progress));

  const actions = el('div', 'detail-actions');
  const editGoalBtn = el('button', 'btn btn-outline btn-chip', 'EDIT');
  editGoalBtn.type = 'button';
  editGoalBtn.addEventListener('click', () => {
    openGoalSheet({
      goal,
      onSave: (input) => {
        ctx.commitStore(updateGoal(ctx.getStore(), goal.id, input));
        ctx.rerender();
        showToast('Goal updated');
      },
    });
  });

  const archiveBtn = el(
    'button',
    'btn btn-outline btn-chip',
    goal.status === 'active' ? 'ARCHIVE' : 'RESTORE'
  );
  archiveBtn.type = 'button';
  archiveBtn.addEventListener('click', () => {
    const prevStatus = goal.status;
    const nextStatus: GoalStatus = prevStatus === 'active' ? 'archived' : 'active';
    ctx.commitStore(setGoalStatus(ctx.getStore(), goal.id, nextStatus));
    ctx.rerender();
    showToast(nextStatus === 'archived' ? 'Goal archived' : 'Goal restored', {
      actionLabel: 'UNDO',
      onAction: () => {
        ctx.commitStore(setGoalStatus(ctx.getStore(), goal.id, prevStatus));
        ctx.rerender();
      },
    });
  });

  const delGoalBtn = el('button', 'btn btn-outline btn-chip btn-danger-outline', 'DELETE');
  delGoalBtn.type = 'button';
  delGoalBtn.addEventListener('click', () => {
    openConfirmDeleteSheet({
      title: 'DELETE GOAL',
      message: `Delete goal "${goal.title}" and all its milestones and tasks?`,
      onConfirm: () => {
        const res = softDeleteGoal(ctx.getStore(), goal.id);
        ctx.commitStore(res.store);
        ctx.navigate('goals');
        showToast('Goal deleted', {
          actionLabel: 'UNDO',
          onAction: () => {
            ctx.commitStore(res.snapshot);
            ctx.navigate(`goals/${goal.id}`);
          },
        });
      },
    });
  });

  const hasStructure = milestones.length > 0 || tasks.length > 0;
  const createPlanBtn = el(
    'button',
    `btn ${hasStructure ? 'btn-outline' : 'btn-primary'} btn-chip`
  );
  createPlanBtn.type = 'button';
  createPlanBtn.appendChild(iconGemini(14));
  createPlanBtn.appendChild(document.createTextNode('CREATE PLAN'));
  createPlanBtn.addEventListener('click', () => {
    ctx.navigate(`goals/${goal.id}/import`);
  });

  if (hasStructure) {
    const replanBtn = el('button', 'btn btn-primary btn-chip');
    replanBtn.type = 'button';
    replanBtn.appendChild(iconGemini(14));
    replanBtn.appendChild(document.createTextNode('REPLAN'));
    replanBtn.addEventListener('click', () => {
      ctx.navigate(`goals/${goal.id}/replan`);
    });
    actions.append(editGoalBtn, archiveBtn, delGoalBtn, createPlanBtn, replanBtn);
  } else {
    actions.append(editGoalBtn, archiveBtn, delGoalBtn, createPlanBtn);
  }
  head.appendChild(actions);
  root.appendChild(head);

  const bar = el('div', 'section-bar');
  bar.appendChild(el('span', 'section-label', 'STRUCTURE'));
  const barActions = el('div', 'row-actions');

  const addMsBtn = el('button', 'btn btn-outline btn-chip');
  addMsBtn.type = 'button';
  addMsBtn.appendChild(iconPlus(13));
  addMsBtn.appendChild(document.createTextNode('MILESTONE'));
  addMsBtn.addEventListener('click', () => {
    openMilestoneSheet({
      onSave: (title) => {
        const res = addMilestone(ctx.getStore(), goal.id, title);
        ctx.commitStore(res.store);
        ctx.rerender();
        showToast('Milestone saved');
      },
    });
  });

  const addTaskBtn = el('button', 'btn btn-primary btn-chip');
  addTaskBtn.type = 'button';
  addTaskBtn.appendChild(iconPlus(13));
  addTaskBtn.appendChild(document.createTextNode('TASK'));
  addTaskBtn.addEventListener('click', () => {
    openTaskSheet({
      goalId: goal.id,
      milestones,
      onSave: (input) => {
        const res = addTask(ctx.getStore(), input);
        ctx.commitStore(res.store);
        ctx.rerender();
        showToast('Task saved');
      },
    });
  });

  barActions.append(addMsBtn, addTaskBtn);
  bar.appendChild(barActions);
  root.appendChild(bar);

  if (milestones.length === 0 && tasks.length === 0) {
    root.appendChild(
      buildEmptyState('0 milestones or tasks.', 'ADD TASK', () => {
        openTaskSheet({
          goalId: goal.id,
          milestones,
          onSave: (input) => {
            const res = addTask(ctx.getStore(), input);
            ctx.commitStore(res.store);
            ctx.rerender();
            showToast('Task saved');
          },
        });
      })
    );
    return root;
  }

  const buildManageTaskRow = (task: Task, isDirect: boolean): HTMLElement => {
    const row = el('div', `manage-task-row${isDirect ? ' is-direct' : ''}`);
    const info = el('div', 'manage-task-info');
    info.appendChild(el('span', 'manage-task-title', task.title));
    info.appendChild(el('span', 'manage-task-meta mono', formatTaskScheduleMeta(task)));
    row.appendChild(info);

    const rowBtns = el('div', 'row-actions');
    const editBtn = el('button', 'icon-btn');
    editBtn.type = 'button';
    editBtn.setAttribute('aria-label', `Edit ${task.title}`);
    editBtn.appendChild(iconEdit(16));
    editBtn.addEventListener('click', () => {
      openTaskSheet({
        goalId: goal.id,
        milestones,
        task,
        onSave: (input) => {
          ctx.commitStore(updateTask(ctx.getStore(), task.id, input));
          ctx.rerender();
          showToast('Task updated');
        },
      });
    });

    const delBtn = el('button', 'icon-btn');
    delBtn.type = 'button';
    delBtn.setAttribute('aria-label', `Delete ${task.title}`);
    delBtn.appendChild(iconTrash(16));
    delBtn.addEventListener('click', () => {
      openConfirmDeleteSheet({
        title: 'DELETE TASK',
        message: `Delete task "${task.title}"? Past activity history stays intact.`,
        onConfirm: () => {
          const res = softDeleteTask(ctx.getStore(), task.id);
          ctx.commitStore(res.store);
          ctx.rerender();
          showToast('Task deleted', {
            actionLabel: 'UNDO',
            onAction: () => {
              ctx.commitStore(res.snapshot);
              ctx.rerender();
            },
          });
        },
      });
    });

    rowBtns.append(editBtn, delBtn);
    row.appendChild(rowBtns);
    return row;
  };

  milestones.forEach((ms: Milestone, idx: number) => {
    const msBlock = el('section', 'milestone-block');
    const msHead = el('div', 'milestone-head');

    const titleWrap = el('div', 'milestone-title-wrap');
    titleWrap.appendChild(el('span', 'milestone-index mono', String(idx + 1).padStart(2, '0')));
    titleWrap.appendChild(el('h3', 'milestone-title', ms.title));
    msHead.appendChild(titleWrap);

    const msBtns = el('div', 'row-actions');
    if (idx > 0) {
      const upBtn = el('button', 'icon-btn');
      upBtn.type = 'button';
      upBtn.setAttribute('aria-label', `Move ${ms.title} up`);
      upBtn.appendChild(iconChevronUp(16));
      upBtn.addEventListener('click', () => {
        ctx.commitStore(moveMilestoneOrder(ctx.getStore(), goal.id, ms.id, 'up'));
        ctx.rerender();
      });
      msBtns.appendChild(upBtn);
    }
    if (idx < milestones.length - 1) {
      const downBtn = el('button', 'icon-btn');
      downBtn.type = 'button';
      downBtn.setAttribute('aria-label', `Move ${ms.title} down`);
      downBtn.appendChild(iconChevronDown(16));
      downBtn.addEventListener('click', () => {
        ctx.commitStore(moveMilestoneOrder(ctx.getStore(), goal.id, ms.id, 'down'));
        ctx.rerender();
      });
      msBtns.appendChild(downBtn);
    }

    const addMsTaskBtn = el('button', 'icon-btn');
    addMsTaskBtn.type = 'button';
    addMsTaskBtn.setAttribute('aria-label', `Add task to ${ms.title}`);
    addMsTaskBtn.appendChild(iconPlus(16));
    addMsTaskBtn.addEventListener('click', () => {
      openTaskSheet({
        goalId: goal.id,
        milestones,
        defaultMilestoneId: ms.id,
        onSave: (input) => {
          const res = addTask(ctx.getStore(), input);
          ctx.commitStore(res.store);
          ctx.rerender();
          showToast('Task saved');
        },
      });
    });

    const editMsBtn = el('button', 'icon-btn');
    editMsBtn.type = 'button';
    editMsBtn.setAttribute('aria-label', `Edit ${ms.title}`);
    editMsBtn.appendChild(iconEdit(16));
    editMsBtn.addEventListener('click', () => {
      openMilestoneSheet({
        milestone: ms,
        onSave: (title) => {
          ctx.commitStore(updateMilestone(ctx.getStore(), ms.id, { title }));
          ctx.rerender();
          showToast('Milestone updated');
        },
      });
    });

    const delMsBtn = el('button', 'icon-btn');
    delMsBtn.type = 'button';
    delMsBtn.setAttribute('aria-label', `Delete ${ms.title}`);
    delMsBtn.appendChild(iconTrash(16));
    delMsBtn.addEventListener('click', () => {
      openConfirmDeleteSheet({
        title: 'DELETE MILESTONE',
        message: `Delete milestone "${ms.title}"? Its tasks stay direct to the goal.`,
        onConfirm: () => {
          const res = softDeleteMilestone(ctx.getStore(), ms.id);
          ctx.commitStore(res.store);
          ctx.rerender();
          showToast('Milestone deleted', {
            actionLabel: 'UNDO',
            onAction: () => {
              ctx.commitStore(res.snapshot);
              ctx.rerender();
            },
          });
        },
      });
    });

    msBtns.append(addMsTaskBtn, editMsBtn, delMsBtn);
    msHead.appendChild(msBtns);
    msBlock.appendChild(msHead);

    const msTasks = tasks.filter((t) => t.milestoneId === ms.id);
    for (const t of msTasks) {
      msBlock.appendChild(buildManageTaskRow(t, false));
    }

    root.appendChild(msBlock);
  });

  const directTasks = tasks.filter(
    (t) => t.milestoneId === null || !milestones.some((m) => m.id === t.milestoneId)
  );
  if (directTasks.length > 0) {
    const directBlock = el('section', 'milestone-block');
    const directHead = el('div', 'milestone-head');
    directHead.appendChild(el('span', 'section-label', 'DIRECT TASKS'));
    directBlock.appendChild(directHead);
    for (const t of directTasks) {
      directBlock.appendChild(buildManageTaskRow(t, true));
    }
    root.appendChild(directBlock);
  }

  return root;
}

/* =========================================================================
 * ACTIVITY VIEW (3-page 4-month Monochrome Heat-Map + Day Drill-Down)
 * ========================================================================= */
export interface ActivityViewState {
  pageIndex: number;
  selectedDay: string;
  fullYear: boolean;
  preservedScrollLeft?: number | null;
}

export function buildActivityView(
  ctx: ViewContext,
  state: ActivityViewState,
  onPageChange: (nextPage: number) => void,
  onSelectDay: (day: string) => void
): HTMLElement {
  const root = el('div', 'tasks-view');
  const store = ctx.getStore();
  const logicalToday = getLogicalDay();
  const page = state.fullYear
    ? buildFullYearHeatMap(store, logicalToday)
    : buildHeatMapPage(store, logicalToday, state.pageIndex);

  const heatSection = el('section', 'heatmap-section');

  const controls = el('div', 'heatmap-controls');

  if (!state.fullYear) {
    const prevBtn = el('button', 'heatmap-nav-btn');
    prevBtn.type = 'button';
    prevBtn.setAttribute('aria-label', 'Previous 4 months');
    prevBtn.disabled = page.pageIndex <= 0;
    prevBtn.appendChild(iconBack(16));
    prevBtn.addEventListener('click', () => {
      if (page.pageIndex > 0) onPageChange(page.pageIndex - 1);
    });
    controls.appendChild(prevBtn);
  }

  const rangeMeta = el('div', 'heatmap-range-meta');
  rangeMeta.style.flex = '1 1 auto';
  rangeMeta.appendChild(
    el(
      'span',
      'heatmap-range-text mono',
      `${formatDayDDMMYYYY(page.startDay)} – ${formatDayDDMMYYYY(page.endDay)}`
    )
  );
  rangeMeta.appendChild(
    el(
      'span',
      'heatmap-page-text mono',
      state.fullYear ? '12 MONTHS · 52 WEEKS' : `PAGE ${page.pageIndex + 1} / ${page.pageCount}`
    )
  );
  controls.appendChild(rangeMeta);

  if (!state.fullYear) {
    const nextBtn = el('button', 'heatmap-nav-btn');
    nextBtn.type = 'button';
    nextBtn.setAttribute('aria-label', 'Next 4 months');
    nextBtn.disabled = page.pageIndex >= page.pageCount - 1;
    nextBtn.appendChild(iconChevronRight(16));
    nextBtn.addEventListener('click', () => {
      if (page.pageIndex < page.pageCount - 1) onPageChange(page.pageIndex + 1);
    });
    controls.appendChild(nextBtn);
  }

  heatSection.appendChild(controls);

  // Grid (Monday at top, 7 rows x 17-18 week columns or 52-week full year slide)
  const gridOuter = el(
    'div',
    `heatmap-grid-outer${state.fullYear ? ' is-full-year' : ''}`
  );
  gridOuter.style.setProperty('--hm-cols', String(page.weeks.length));

  if (!state.fullYear) {
    let touchStartX: number | null = null;
    gridOuter.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length === 1) touchStartX = e.touches[0].clientX;
      },
      { passive: true }
    );
    gridOuter.addEventListener(
      'touchend',
      (e) => {
        if (touchStartX === null || e.changedTouches.length === 0) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        touchStartX = null;
        if (Math.abs(dx) < 42) return;
        if (dx > 0 && page.pageIndex > 0) {
          onPageChange(page.pageIndex - 1);
        } else if (dx < 0 && page.pageIndex < page.pageCount - 1) {
          onPageChange(page.pageIndex + 1);
        }
      },
      { passive: true }
    );
  }

  // Month headers row
  const monthRow = el('div', 'heatmap-months');
  const headerByWeek = new Map<number, string>();
  for (const mh of page.monthHeaders) {
    headerByWeek.set(mh.weekIndex, mh.label);
  }
  for (let w = 0; w < page.weeks.length; w += 1) {
    const label = headerByWeek.get(w) ?? '';
    monthRow.appendChild(el('span', 'heatmap-month-label mono', label));
  }
  gridOuter.appendChild(monthRow);

  // Weekday labels column (Monday at top)
  const weekdaysCol = el('div', 'heatmap-weekdays');
  const dayLetters = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  for (const letter of dayLetters) {
    weekdaysCol.appendChild(el('span', 'heatmap-weekday mono', letter));
  }
  gridOuter.appendChild(weekdaysCol);

  // Week columns
  const weeksGrid = el('div', 'heatmap-weeks');
  for (const weekCol of page.weeks) {
    const colEl = el('div', 'heatmap-col');
    for (const cell of weekCol) {
      const btn = el('button', 'hm-cell');
      btn.type = 'button';

      if (cell.state === 'future') {
        btn.classList.add('is-future');
        btn.disabled = true;
        btn.setAttribute('aria-label', `${formatDayDDMMYYYY(cell.day)} future`);
      } else {
        if (cell.state === 'none') {
          btn.classList.add('is-none');
        } else if (cell.state === 'missed') {
          btn.classList.add('is-missed');
        } else {
          btn.classList.add(`is-s${cell.shade}`);
        }
        if (cell.day === state.selectedDay) {
          btn.classList.add('is-selected');
        }
        btn.setAttribute(
          'aria-label',
          `${formatDayDDMMYYYY(cell.day)}: ${cell.doneCount} of ${cell.dueCount} done`
        );
        btn.setAttribute('aria-pressed', String(cell.day === state.selectedDay));
        btn.addEventListener('click', () => onSelectDay(cell.day));
      }

      colEl.appendChild(btn);
    }
    weeksGrid.appendChild(colEl);
  }
  gridOuter.appendChild(weeksGrid);
  if (state.fullYear) {
    const scrollWrap = el('div', 'heatmap-scroll-wrap');
    scrollWrap.appendChild(gridOuter);
    heatSection.appendChild(scrollWrap);
    requestAnimationFrame(() => {
      scrollWrap.scrollLeft =
        state.preservedScrollLeft !== null && state.preservedScrollLeft !== undefined
          ? state.preservedScrollLeft
          : scrollWrap.scrollWidth;
    });
  } else {
    heatSection.appendChild(gridOuter);
  }

  // Monochrome legend
  const legend = el('div', 'heatmap-legend');
  const leftLegend = el('div', 'heatmap-legend-group');
  leftLegend.appendChild(el('span', 'heatmap-legend-swatch is-none'));
  leftLegend.appendChild(el('span', 'heatmap-legend-text', 'NONE'));
  leftLegend.appendChild(el('span', 'heatmap-legend-swatch is-missed'));
  leftLegend.appendChild(el('span', 'heatmap-legend-text', 'MISSED'));

  const rightLegend = el('div', 'heatmap-legend-group');
  rightLegend.appendChild(el('span', 'heatmap-legend-text', 'LESS'));
  rightLegend.appendChild(el('span', 'heatmap-legend-swatch is-s1'));
  rightLegend.appendChild(el('span', 'heatmap-legend-swatch is-s2'));
  rightLegend.appendChild(el('span', 'heatmap-legend-swatch is-s3'));
  rightLegend.appendChild(el('span', 'heatmap-legend-swatch is-s4'));
  rightLegend.appendChild(el('span', 'heatmap-legend-text', 'MORE'));

  legend.append(leftLegend, rightLegend);
  heatSection.appendChild(legend);
  root.appendChild(heatSection);

  // Selected day breakdown
  const detail = evaluateDayActivity(store, state.selectedDay, logicalToday);
  const detailSection = el('section', 'day-detail-section');

  const detailHead = el('div', 'day-detail-head');
  detailHead.appendChild(
    el('span', 'day-detail-date mono', formatDayDDMMYYYY(detail.day))
  );
  detailHead.appendChild(
    el(
      'span',
      'day-detail-sub mono',
      detail.dueCount === 0 ? '0 DUE' : `${detail.doneCount} / ${detail.dueCount} DONE`
    )
  );
  detailSection.appendChild(detailHead);

  if (detail.doneItems.length === 0 && detail.missedItems.length === 0) {
    detailSection.appendChild(
      buildEmptyState(
        `0 tasks due on ${formatDayDDMMYYYY(detail.day)}.`,
        'OPEN GOALS',
        () => ctx.navigate('goals')
      )
    );
    root.appendChild(detailSection);
    return root;
  }

  if (detail.doneItems.length > 0) {
    detailSection.appendChild(el('h3', 'activity-subhead', 'DONE'));
    for (const item of detail.doneItems) {
      const row = el('div', 'activity-log-row is-done-row');
      const main = el('div', 'activity-log-main');
      main.appendChild(el('span', 'manage-task-title', item.title));
      const meta = [item.goalTitle, item.type.toUpperCase(), `${item.minutes}M`].filter(Boolean);
      main.appendChild(el('span', 'manage-task-meta mono', meta.join(' · ')));
      row.appendChild(main);

      const right = el('div', 'activity-log-right');
      if (item.tickedAt) {
        right.appendChild(
          el('span', 'activity-log-time mono', formatTime12HourFromISO(item.tickedAt))
        );
      }
      if (item.logId) {
        const logId = item.logId;
        const delBtn = el('button', 'icon-btn activity-log-delete');
        delBtn.type = 'button';
        delBtn.setAttribute(
          'aria-label',
          `Delete completion for ${item.title} on ${formatDayDDMMYYYY(detail.day)}`
        );
        delBtn.appendChild(iconTrash(14));
        delBtn.addEventListener('click', () => {
          openConfirmDeleteSheet({
            title: 'DELETE LOG',
            message: `Delete completion record for "${item.title}" on ${formatDayDDMMYYYY(detail.day)}?`,
            onConfirm: () => {
              const res = removeTaskLogById(ctx.getStore(), logId);
              if (!res.removed) return;
              ctx.commitStore(res.store);
              ctx.rerender();
              showToast('Log deleted', {
                actionLabel: 'UNDO',
                onAction: () => {
                  ctx.commitStore(res.snapshot);
                  ctx.rerender();
                },
              });
            },
          });
        });
        right.appendChild(delBtn);
      }
      row.appendChild(right);
      detailSection.appendChild(row);
    }
  }

  if (detail.missedItems.length > 0) {
    const label = detail.day === logicalToday ? 'DUE TODAY' : 'MISSED';
    detailSection.appendChild(el('h3', 'activity-subhead', label));
    for (const item of detail.missedItems) {
      const row = el('div', 'activity-log-row');
      const main = el('div', 'activity-log-main');
      main.appendChild(el('span', 'manage-task-title', item.title));
      const meta = [item.goalTitle, item.type.toUpperCase(), `${item.minutes}M`].filter(Boolean);
      main.appendChild(el('span', 'manage-task-meta mono', meta.join(' · ')));
      row.appendChild(main);
      row.appendChild(
        el(
          'span',
          detail.day === logicalToday ? 'activity-log-time mono' : 'activity-log-missed mono',
          detail.day === logicalToday ? 'PENDING' : 'MISSED'
        )
      );
      detailSection.appendChild(row);
    }
  }

  root.appendChild(detailSection);
  return root;
}
