export type GoalStatus = 'active' | 'archived';

export type TaskType = 'once' | 'daily' | 'weekly';

export interface Goal {
  id: string;
  title: string;
  deadline: string; // canonical YYYY-MM-DD (displayed/edited as DD/MM/YYYY)
  status: GoalStatus;
  outcome?: string | null;
  dailyMinutes?: number | null;
  description?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Milestone {
  id: string;
  goalId: string;
  title: string;
  order: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Task {
  id: string;
  goalId: string;
  milestoneId: string | null;
  title: string;
  type: TaskType;
  minutes: number;
  startDate: string; // canonical YYYY-MM-DD (scheduled date for 'once')
  endDate: string | null; // canonical YYYY-MM-DD (equals startDate for 'once')
  timesPerWeek: number | null; // 1..6 for 'weekly', null otherwise
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TaskLog {
  id: string; // `${taskId}__${day}`
  taskId: string;
  goalId: string;
  milestoneId: string | null;
  taskTitleSnapshot: string;
  goalTitleSnapshot: string;
  taskTypeSnapshot: TaskType;
  minutesSnapshot: number;
  day: string; // canonical YYYY-MM-DD (4 AM cutoff logical day)
  tickedAt: string;
  undoneAt: string | null;
  updatedAt: string;
}

export interface TodoItem {
  id: string;
  title: string;
  dueDate: string | null; // canonical YYYY-MM-DD or null
  pinned: boolean;
  notes: string | null;
  completedAt: string | null;
  completedDay: string | null; // canonical YYYY-MM-DD logical day when completed
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TasksStore {
  version: 1;
  goals: Goal[];
  milestones: Milestone[];
  tasks: Task[];
  logs: TaskLog[];
  todos: TodoItem[];
  lastSyncedAt: string | null;
}

export interface TodayTaskItem {
  task: Task;
  goal: Goal;
  milestone: Milestone | null;
  doneToday: boolean;
  carriedFromDay: string | null;
  weeklyDoneCount: number;
  weeklyTarget: number | null;
  log: TaskLog | null;
}

export interface TodayGoalGroup {
  goal: Goal;
  items: TodayTaskItem[];
  doneCount: number;
  totalCount: number;
}

export interface TodaySummary {
  day: string;
  groups: TodayGoalGroup[];
  doneCount: number;
  totalCount: number;
  doneMinutes: number;
  totalMinutes: number;
}

export interface GoalProgress {
  completed: number;
  planned: number;
  percent: number;
}

export type HeatMapShade = 0 | 1 | 2 | 3 | 4;

export type HeatMapCellState = 'none' | 'missed' | 'done' | 'future';

export interface HeatMapDayCell {
  day: string;
  dueCount: number;
  doneCount: number;
  shade: HeatMapShade;
  state: HeatMapCellState;
}

export interface HeatMapMonthLabel {
  weekIndex: number;
  label: string;
}

export interface HeatMapPage {
  pageIndex: number;
  pageCount: number;
  startDay: string;
  endDay: string;
  weeks: HeatMapDayCell[][]; // columns of 7 days (Mon..Sun)
  monthHeaders: HeatMapMonthLabel[];
}

export interface ActivityDayItem {
  logId?: string;
  taskId: string;
  title: string;
  goalTitle: string;
  type: TaskType;
  minutes: number;
  done: boolean;
  tickedAt: string | null;
}

export interface ActivityDayDetail {
  day: string;
  doneCount: number;
  dueCount: number;
  doneItems: ActivityDayItem[];
  missedItems: ActivityDayItem[];
}
