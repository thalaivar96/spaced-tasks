import '@spaced/core/css';
import '@spaced/core/infinity-space/css';
import './styles/tasks.css';

import {
  applyTheme,
  clearSession,
  createAboutContent,
  createAppShell,
  createAuthView,
  createFloatingNavBar,
  createHashRouter,
  detectIOS,
  detectStandalone,
  iconCalendar,
  iconHome,
  iconLayers,
  iconSettings,
  INFINITY_MODES,
  mountInfinitySpace,
  mountSplash,
  readSession,
  readTheme,
  registerServiceWorker,
  showToast,
  THEME_DARK,
  THEME_LIGHT,
  watchInstallPrompt,
  type FloatingNavBar,
  type InfinitySpaceController,
} from '@spaced/core';
import { HEATMAP_PAGE_COUNT } from './domain/analytics.ts';
import { formatDayTimeDDMMYYYY, getLogicalDay } from './domain/dates.ts';
import {
  getNextCompletedTodoExpiryMs,
  loadTasksStore,
  pruneExpiredCompletedTodos,
  reconcileStoreCommit,
  saveTasksStore,
} from './domain/store.ts';
import {
  isCloudSyncEnabled,
  mergeTasksStores,
  readPrefsUpdatedAt,
  savePrefsUpdatedAt,
  setCloudSyncEnabled,
  syncUserSession,
  type TasksPreferences,
} from './domain/sync.ts';
import type { GoalStatus, TasksStore } from './domain/types.ts';
import { iconChecklist } from './ui/icons.ts';
import {
  buildImportPlanView,
  createInitialImportState,
  type ImportPlanState,
} from './ui/import-view.ts';
import {
  buildActivityView,
  buildGoalDetailView,
  buildGoalsView,
  buildTodayView,
  buildTodoView,
  type TodoFilter,
} from './ui/views.ts';

const APP_VERSION = 'v0.6.0';
const LAUNCH_DATE = '27/12/2026';
const SOURCE_URL = 'https://github.com/thalaivar96/spaced-tasks';
const HEATMAP_FULL_YEAR_KEY = 'spaced:tasks:heatmapFullYear';
const INFINITY_SPACE_KEY = 'spaced:tasks:infinitySpace';

function readHeatmapFullYear(): boolean {
  try {
    return localStorage.getItem(HEATMAP_FULL_YEAR_KEY) === '1';
  } catch {
    return false;
  }
}

function saveHeatmapFullYear(enabled: boolean): void {
  try {
    localStorage.setItem(HEATMAP_FULL_YEAR_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors cleanly.
  }
}

function readInfinitySpaceEnabled(): boolean {
  try {
    return localStorage.getItem(INFINITY_SPACE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveInfinitySpaceEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(INFINITY_SPACE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors cleanly.
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const root = document.getElementById('app')!;

let currentTheme = applyTheme(readTheme());
mountSplash({ appName: 'TASKS', duration: 480 });
registerServiceWorker('./sw.js', './');

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let isInstalledPWA = detectStandalone();
let showIOSInstallGuide = false;

watchInstallPrompt({
  onReady: (evt) => {
    deferredInstallPrompt = evt as BeforeInstallPromptEvent;
    if (router.getRoute() === 'about') render();
  },
  onInstalled: () => {
    deferredInstallPrompt = null;
    isInstalledPWA = true;
    showToast('Installed');
    if (router.getRoute() === 'about') render();
  },
});

let goalsFilter: GoalStatus = 'active';
let todoFilter: TodoFilter = 'open';
let heatmapFullYear = readHeatmapFullYear();
let infinitySpaceEnabled = readInfinitySpaceEnabled();
let infinitySpaceController: InfinitySpaceController | null = null;
let cloudSyncEnabled = isCloudSyncEnabled();
let activityPageIndex = HEATMAP_PAGE_COUNT - 1; // Latest 4 months (page 3/3)
let selectedActivityDay = getLogicalDay();
let activeUsername: string | null = null;
let storeCache: TasksStore | null = null;
let importStateCache: ImportPlanState | null = null;
let lastRouteKey: string | null = null;
let persistentShell: { shell: HTMLElement; header: HTMLElement; main: HTMLElement } | null = null;
let persistentDock: FloatingNavBar | null = null;
let subShell: { shell: HTMLElement; header: HTMLElement; main: HTMLElement; key: string } | null =
  null;

let syncInFlight: Promise<void> | null = null;
let syncQueued = false;
let syncDebounceTimer: number | null = null;
let lastSyncError: string | null = null;
let initialSyncUsername: string | null = null;
let lastVisibilitySyncMs = 0;
let todoPruneTimer: number | null = null;

function syncInfinitySpace(active: boolean): void {
  if (active) {
    if (!infinitySpaceController) {
      infinitySpaceController = mountInfinitySpace({
        mode: INFINITY_MODES.CANVAS,
        shell: document.body,
      });
    }
    return;
  }
  if (infinitySpaceController) {
    infinitySpaceController.destroy();
    infinitySpaceController = null;
  }
}

function clearTodoPruneTimer(): void {
  if (todoPruneTimer !== null) {
    window.clearTimeout(todoPruneTimer);
    todoPruneTimer = null;
  }
}

function scheduleNextTodoPrune(username: string, store: TasksStore): void {
  clearTodoPruneTimer();
  const remainingMs = getNextCompletedTodoExpiryMs(store);
  if (remainingMs === null) return;
  const delay = Math.min(remainingMs + 50, 2147483647);
  todoPruneTimer = window.setTimeout(() => {
    todoPruneTimer = null;
    const session = readSession();
    if (!session || session.username !== username) return;
    ensureUserStore(username);
    const sheetOpen = Boolean(document.querySelector('.sheet-backdrop'));
    const goalSub = router.getRoute() === 'goals' ? getGoalSubRouteFromHash() : null;
    if (!sheetOpen && !goalSub?.isImport) {
      render();
    }
  }, delay);
}

function ensureUserStore(username: string): TasksStore {
  if (activeUsername !== username || !storeCache) {
    activeUsername = username;
    storeCache = loadTasksStore(username);
  }
  const pruned = pruneExpiredCompletedTodos(storeCache);
  if (pruned.prunedCount > 0) {
    storeCache = pruned.store;
    saveTasksStore(username, pruned.store);
    if (cloudSyncEnabled) {
      scheduleCloudSync(username, 650);
    }
  }
  return storeCache;
}

function getLocalPreferences(username: string): TasksPreferences {
  return {
    theme: currentTheme === THEME_LIGHT ? 'light' : 'dark',
    heatmapFullYear,
    updatedAt: readPrefsUpdatedAt(username),
  };
}

function commitUserStore(username: string, next: TasksStore): void {
  const prev = ensureUserStore(username);
  const reconciled = reconcileStoreCommit(prev, next);
  activeUsername = username;
  storeCache = reconciled;
  saveTasksStore(username, reconciled);
  scheduleNextTodoPrune(username, reconciled);
  if (cloudSyncEnabled) {
    scheduleCloudSync(username, 650);
  }
}

function cancelPendingCloudSync(): void {
  if (syncDebounceTimer !== null) {
    window.clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  syncQueued = false;
}

function scheduleCloudSync(username: string, delayMs = 650): void {
  if (!cloudSyncEnabled) return;
  if (syncDebounceTimer !== null) {
    window.clearTimeout(syncDebounceTimer);
  }
  syncDebounceTimer = window.setTimeout(() => {
    syncDebounceTimer = null;
    void runCloudSync(username, { manual: false });
  }, delayMs);
}

async function runCloudSync(
  username: string,
  { manual = false }: { manual?: boolean } = {}
): Promise<boolean> {
  if (!cloudSyncEnabled) {
    if (manual) showToast('Sync disabled');
    return false;
  }

  const session = readSession();
  if (!session || session.username !== username) {
    return false;
  }

  if (syncInFlight) {
    syncQueued = true;
    await syncInFlight;
    return lastSyncError === null;
  }

  let overallOk = false;
  const runPromise = (async () => {
    const localSnapshot = ensureUserStore(username);
    const localPrefs = getLocalPreferences(username);

    const res = await syncUserSession({
      username,
      localStore: localSnapshot,
      localPrefs,
    });

    const latestSession = readSession();
    if (!latestSession || latestSession.username !== username) {
      return;
    }

    let shouldRerender = false;

    if (res.prefsResult.ok) {
      if (res.prefsResult.changedLocal) {
        const nextTheme = res.prefsResult.prefs.theme === 'light' ? THEME_LIGHT : THEME_DARK;
        if (nextTheme !== currentTheme) {
          currentTheme = applyTheme(nextTheme);
          shouldRerender = true;
        }
        if (res.prefsResult.prefs.heatmapFullYear !== heatmapFullYear) {
          heatmapFullYear = res.prefsResult.prefs.heatmapFullYear;
          saveHeatmapFullYear(heatmapFullYear);
          shouldRerender = true;
        }
      }
      if (res.prefsResult.prefs.updatedAt) {
        savePrefsUpdatedAt(username, res.prefsResult.prefs.updatedAt);
      }
    }

    const latestLocal = ensureUserStore(username);
    const postMerge = mergeTasksStores(latestLocal, res.storeResult.store);
    const nextSyncedAt = res.storeResult.syncedAt ?? latestLocal.lastSyncedAt;
    const rawMergedStore: TasksStore = {
      ...postMerge.merged,
      lastSyncedAt: nextSyncedAt,
    };
    const postPrune = pruneExpiredCompletedTodos(rawMergedStore);
    const mergedStore = postPrune.store;
    const changedLocal = postMerge.changedLocal || postPrune.prunedCount > 0;
    const changedRemote = postMerge.changedRemote || postPrune.prunedCount > 0;

    if (changedLocal || mergedStore.lastSyncedAt !== latestLocal.lastSyncedAt) {
      activeUsername = username;
      storeCache = mergedStore;
      saveTasksStore(username, mergedStore);
      scheduleNextTodoPrune(username, mergedStore);
    }

    if (changedRemote) {
      syncQueued = true;
    }

    if (changedLocal) {
      shouldRerender = true;
    }

    lastSyncError = res.ok ? null : res.error ?? 'No connection';
    overallOk = res.ok;

    const currentRoute = router.getRoute();
    const goalSub = currentRoute === 'goals' ? getGoalSubRouteFromHash() : null;
    const editingImport = Boolean(goalSub?.isImport);
    const sheetOpen = Boolean(document.querySelector('.sheet-backdrop'));

    if ((shouldRerender || currentRoute === 'about') && !sheetOpen && !editingImport) {
      render();
    }
  })();

  syncInFlight = runPromise;
  if (router.getRoute() === 'about') {
    render();
  }

  try {
    await runPromise;
  } finally {
    syncInFlight = null;
  }

  if (manual) {
    showToast(overallOk ? 'Synced' : lastSyncError ?? 'No connection');
  }

  if (syncQueued && cloudSyncEnabled) {
    syncQueued = false;
    const latestSession = readSession();
    if (latestSession && latestSession.username === username) {
      scheduleCloudSync(username, 250);
    }
  } else if (router.getRoute() === 'about') {
    render();
  }

  return overallOk;
}

function getGoalSubRouteFromHash(): {
  goalId: string;
  isImport: boolean;
  promptKind: 'new' | 'replan';
} | null {
  const [rawPath, rawQuery = ''] = window.location.hash.replace(/^#\/?/, '').split('?');
  const cleaned = rawPath.trim();
  if (!cleaned.startsWith('goals/')) return null;
  const rest = cleaned.slice('goals/'.length).trim();
  if (!rest) return null;
  const parts = rest.split('/');
  const goalId = parts[0]?.trim() || '';
  if (!goalId) return null;
  const sub = parts[1]?.trim() || '';
  if (sub === 'replan') {
    return { goalId, isImport: true, promptKind: 'replan' };
  }
  if (sub === 'import') {
    const params = new URLSearchParams(rawQuery);
    const promptKind = params.get('mode') === 'replan' ? 'replan' : 'new';
    return { goalId, isImport: true, promptKind };
  }
  return { goalId, isImport: false, promptKind: 'new' };
}

function navigateToHash(path: string): void {
  const targetHash = path === 'today' ? '#/' : `#/${path}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  } else {
    render();
  }
}

const router = createHashRouter({
  routes: ['today', 'todo', 'goals', 'activity', 'about'],
  defaultRoute: 'today',
  onChange: () => render(),
});
router.start();

window.addEventListener('hashchange', () => {
  render();
});

window.addEventListener('online', () => {
  const session = readSession();
  if (session && cloudSyncEnabled) {
    void runCloudSync(session.username, { manual: false });
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    render();
    const session = readSession();
    const nowMs = Date.now();
    if (session && cloudSyncEnabled && nowMs - lastVisibilitySyncMs > 5000) {
      lastVisibilitySyncMs = nowMs;
      void runCloudSync(session.username, { manual: false });
    }
  }
});

function buildPwaPreferenceNode(): HTMLElement | null {
  if (isInstalledPWA) {
    const wrap = document.createElement('div');
    wrap.className = 'pref-row-group';
    const row = document.createElement('div');
    row.className = 'meta-row';
    const key = document.createElement('span');
    key.className = 'meta-key';
    key.textContent = 'PWA';
    const val = document.createElement('span');
    val.className = 'meta-val mono';
    val.textContent = 'INSTALLED';
    row.append(key, val);
    wrap.appendChild(row);
    return wrap;
  }

  if (deferredInstallPrompt) {
    const wrap = document.createElement('div');
    wrap.className = 'pref-row-group';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-outline btn-full';
    btn.textContent = 'INSTALL APP';
    btn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        deferredInstallPrompt = null;
        isInstalledPWA = true;
        render();
      }
    });
    wrap.appendChild(btn);
    return wrap;
  }

  if (detectIOS()) {
    const wrap = document.createElement('div');
    wrap.className = 'pref-row-group';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-outline btn-full';
    btn.textContent = showIOSInstallGuide ? 'HIDE INSTALL GUIDE' : 'INSTALL ON IOS';
    btn.addEventListener('click', () => {
      showIOSInstallGuide = !showIOSInstallGuide;
      render();
    });
    wrap.appendChild(btn);

    if (showIOSInstallGuide) {
      const guide = document.createElement('div');
      guide.className = 'ios-guide';
      guide.textContent = 'Tap Share in Safari, then tap Add to Home Screen.';
      wrap.appendChild(guide);
    }
    return wrap;
  }

  return null;
}

function buildHeatmapPreferenceNode(username: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'pref-row-group';

  const row = document.createElement('div');
  row.className = 'theme-toggle-row';
  const key = document.createElement('span');
  key.className = 'meta-key';
  key.textContent = '12-MONTH HEAT-MAP';

  const meta = document.createElement('div');
  meta.className = 'theme-toggle-meta';
  const stateLabel = document.createElement('span');
  stateLabel.className = 'theme-toggle-state mono';
  stateLabel.textContent = heatmapFullYear ? 'ON' : 'OFF';

  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'switch';
  switchBtn.setAttribute('role', 'switch');
  switchBtn.setAttribute('aria-checked', String(heatmapFullYear));
  switchBtn.setAttribute('aria-label', 'Show all 12 months in a single heat-map slide');
  const thumb = document.createElement('span');
  thumb.className = 'switch-thumb';
  switchBtn.appendChild(thumb);

  switchBtn.addEventListener('click', () => {
    heatmapFullYear = !heatmapFullYear;
    saveHeatmapFullYear(heatmapFullYear);
    savePrefsUpdatedAt(username, new Date().toISOString());
    stateLabel.textContent = heatmapFullYear ? 'ON' : 'OFF';
    switchBtn.setAttribute('aria-checked', String(heatmapFullYear));
    if (cloudSyncEnabled) {
      scheduleCloudSync(username, 350);
    }
  });

  meta.append(stateLabel, switchBtn);
  row.append(key, meta);

  const note = document.createElement('p');
  note.className = 'pref-note';
  note.textContent = 'Show all 12 months in one slide instead of 3 pages.';

  wrap.append(row, note);
  return wrap;
}

function buildInfinitySpacePreferenceNode(): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'pref-row-group';

  const row = document.createElement('div');
  row.className = 'theme-toggle-row';
  const key = document.createElement('span');
  key.className = 'meta-key';
  key.textContent = 'INFINITYSPACE CANVAS';

  const meta = document.createElement('div');
  meta.className = 'theme-toggle-meta';
  const stateLabel = document.createElement('span');
  stateLabel.className = 'theme-toggle-state mono';
  stateLabel.textContent = infinitySpaceEnabled ? 'ON' : 'OFF';

  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'switch';
  switchBtn.setAttribute('role', 'switch');
  switchBtn.setAttribute('aria-checked', String(infinitySpaceEnabled));
  switchBtn.setAttribute('aria-label', 'Toggle InfinitySpace halftone canvas across the app');
  const thumb = document.createElement('span');
  thumb.className = 'switch-thumb';
  switchBtn.appendChild(thumb);

  switchBtn.addEventListener('click', () => {
    infinitySpaceEnabled = !infinitySpaceEnabled;
    saveInfinitySpaceEnabled(infinitySpaceEnabled);
    stateLabel.textContent = infinitySpaceEnabled ? 'ON' : 'OFF';
    switchBtn.setAttribute('aria-checked', String(infinitySpaceEnabled));
    syncInfinitySpace(infinitySpaceEnabled);
  });

  meta.append(stateLabel, switchBtn);
  row.append(key, meta);

  const note = document.createElement('p');
  note.className = 'pref-note';
  note.textContent = 'Apply the animated halftone backdrop behind all tabs.';

  wrap.append(row, note);
  return wrap;
}

function buildCloudSyncPreferenceNode(username: string, store: TasksStore): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'pref-row-group';

  const row = document.createElement('div');
  row.className = 'theme-toggle-row';
  const key = document.createElement('span');
  key.className = 'meta-key';
  key.textContent = 'CLOUD SYNC';

  const meta = document.createElement('div');
  meta.className = 'theme-toggle-meta';
  const stateLabel = document.createElement('span');
  stateLabel.className = 'theme-toggle-state mono';
  stateLabel.textContent = cloudSyncEnabled ? 'ON' : 'OFF';

  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'switch';
  switchBtn.setAttribute('role', 'switch');
  switchBtn.setAttribute('aria-checked', String(cloudSyncEnabled));
  switchBtn.setAttribute('aria-label', 'Sync tasks with Firestore and preferences with RTDB');
  const thumb = document.createElement('span');
  thumb.className = 'switch-thumb';
  switchBtn.appendChild(thumb);

  switchBtn.addEventListener('click', () => {
    cloudSyncEnabled = !cloudSyncEnabled;
    setCloudSyncEnabled(cloudSyncEnabled);
    if (cloudSyncEnabled) {
      void runCloudSync(username, { manual: false });
    } else {
      cancelPendingCloudSync();
    }
    render();
  });

  meta.append(stateLabel, switchBtn);
  row.append(key, meta);

  const note = document.createElement('p');
  note.className = 'pref-note';
  note.textContent = 'Firestore for tasks & goals · RTDB for preferences.';

  const statusRow = document.createElement('div');
  statusRow.className = 'meta-row';
  const statusKey = document.createElement('span');
  statusKey.className = 'meta-key';
  statusKey.textContent = 'LAST SYNCED';
  const statusVal = document.createElement('span');
  statusVal.className = 'meta-val mono';
  if (!cloudSyncEnabled) {
    statusVal.textContent = 'OFF';
  } else if (syncInFlight) {
    statusVal.textContent = 'SYNCING...';
  } else if (lastSyncError && !store.lastSyncedAt) {
    statusVal.textContent = lastSyncError.toUpperCase();
  } else if (store.lastSyncedAt) {
    const formatted = formatDayTimeDDMMYYYY(store.lastSyncedAt);
    statusVal.textContent = lastSyncError ? `${formatted} (${lastSyncError.toUpperCase()})` : formatted;
  } else {
    statusVal.textContent = 'NEVER';
  }
  statusRow.append(statusKey, statusVal);

  const syncBtn = document.createElement('button');
  syncBtn.type = 'button';
  syncBtn.className = 'btn btn-outline btn-full';
  syncBtn.textContent = syncInFlight ? 'SYNCING...' : 'SYNC NOW';
  syncBtn.disabled = !cloudSyncEnabled || Boolean(syncInFlight);
  syncBtn.addEventListener('click', () => {
    void runCloudSync(username, { manual: true });
  });

  wrap.append(row, note, statusRow, syncBtn);
  return wrap;
}

function computeCurrentRouteKey(session: { username: string } | null): string {
  if (!session) return 'auth';
  const route = router.getRoute();
  if (route === 'about') return 'about';
  if (route === 'goals') {
    const goalSub = getGoalSubRouteFromHash();
    if (goalSub) {
      return goalSub.isImport
        ? `goals/${goalSub.goalId}/${goalSub.promptKind}`
        : `goals/${goalSub.goalId}`;
    }
  }
  return route;
}

function replaceChildren(container: HTMLElement, content: HTMLElement | DocumentFragment): void {
  while (container.firstChild) container.removeChild(container.firstChild);
  container.appendChild(content);
}

function ensurePersistentDock(): FloatingNavBar {
  if (!persistentDock) {
    persistentDock = createFloatingNavBar({
      items: [
        { id: 'today', label: 'TODAY', icon: () => iconHome(18) },
        { id: 'todo', label: 'TO-DO', icon: () => iconChecklist(18) },
        { id: 'goals', label: 'GOALS', icon: () => iconLayers(18) },
        { id: 'activity', label: 'ACTIVITY', icon: () => iconCalendar(18) },
      ],
      activeId: router.getRoute(),
      useCurrentPage: true,
      shape: 'pill',
      surface: 'glass',
      onSelect: (id: string) => navigateToHash(id),
    });
    persistentDock.element.classList.add('tasks-floating-dock');
    persistentDock.element.hidden = true;
    document.body.appendChild(persistentDock.element);
  }
  return persistentDock;
}

function ensurePersistentMainShell(): { shell: HTMLElement; header: HTMLElement; main: HTMLElement } {
  if (!persistentShell) {
    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'icon-btn';
    settingsBtn.setAttribute('aria-label', 'Settings and About');
    settingsBtn.appendChild(iconSettings());
    settingsBtn.addEventListener('click', () => navigateToHash('about'));

    persistentShell = createAppShell({
      appName: 'TASKS',
      actions: [settingsBtn],
    });
  }
  return persistentShell;
}

function mountSubShell(
  key: string,
  appName: string,
  onBack: () => void,
  content: HTMLElement | DocumentFragment,
  sameView: boolean
): void {
  const dock = ensurePersistentDock();
  dock.element.hidden = true;
  document.body.classList.remove('has-bottom-nav');

  if (subShell && subShell.key === key && root.firstChild === subShell.shell) {
    const savedScrollTop = sameView ? subShell.main.scrollTop : 0;
    replaceChildren(subShell.main, content);
    subShell.main.scrollTop = savedScrollTop;
    return;
  }

  const nextShell = createAppShell({
    appName,
    onBack,
    content,
  });
  subShell = { ...nextShell, key };
  replaceChildren(root, nextShell.shell);
  nextShell.main.scrollTop = 0;
}

function render(): void {
  const session = readSession();
  const nextRouteKey = computeCurrentRouteKey(session);
  const sameView = lastRouteKey === nextRouteKey;
  const prevHeatmapWrap = sameView
    ? root.querySelector<HTMLElement>('.heatmap-scroll-wrap')
    : null;
  const savedHeatmapScrollLeft = prevHeatmapWrap ? prevHeatmapWrap.scrollLeft : null;
  const savedWinScrollY = sameView ? window.scrollY : 0;

  lastRouteKey = nextRouteKey;

  if (!session) {
    cancelPendingCloudSync();
    clearTodoPruneTimer();
    document.body.classList.remove('is-app-view', 'has-bottom-nav');
    if (persistentDock) persistentDock.element.hidden = true;
    activeUsername = null;
    storeCache = null;
    subShell = null;
    initialSyncUsername = null;
    lastSyncError = null;
    syncInfinitySpace(true);
    replaceChildren(
      root,
      createAuthView({
        appVersion: APP_VERSION,
        onAuthenticated: () => render(),
      })
    );
    return;
  }

  document.body.classList.add('is-app-view');
  syncInfinitySpace(infinitySpaceEnabled);
  const store = ensureUserStore(session.username);
  scheduleNextTodoPrune(session.username, store);
  if (cloudSyncEnabled && initialSyncUsername !== session.username) {
    initialSyncUsername = session.username;
    lastVisibilitySyncMs = Date.now();
    void runCloudSync(session.username, { manual: false });
  }
  const route = router.getRoute();

  if (route === 'about') {
    const extraPreferences: HTMLElement[] = [
      buildInfinitySpacePreferenceNode(),
      buildHeatmapPreferenceNode(session.username),
      buildCloudSyncPreferenceNode(session.username, store),
    ];
    const pwaNode = buildPwaPreferenceNode();
    if (pwaNode) extraPreferences.push(pwaNode);

    const about = createAboutContent({
      appTitle: 'SPACED / TASKS',
      statusCode: 'H',
      version: APP_VERSION,
      launchDate: LAUNCH_DATE,
      sourceUrl: SOURCE_URL,
      theme: currentTheme,
      onThemeChange: (nextTheme: string) => {
        currentTheme = nextTheme;
        savePrefsUpdatedAt(session.username, new Date().toISOString());
        if (cloudSyncEnabled) {
          scheduleCloudSync(session.username, 350);
        }
      },
      username: session.username,
      onLogout: () => {
        cancelPendingCloudSync();
        clearTodoPruneTimer();
        clearSession();
        activeUsername = null;
        storeCache = null;
        subShell = null;
        initialSyncUsername = null;
        lastSyncError = null;
        router.navigate('today', { force: true });
        render();
      },
      extraPreferences,
    });

    mountSubShell('about', 'ABOUT', () => navigateToHash('today'), about, sameView);
    return;
  }

  const ctx = {
    getStore: () => ensureUserStore(session.username),
    commitStore: (next: TasksStore) => commitUserStore(session.username, next),
    navigate: navigateToHash,
    rerender: () => render(),
  };

  const goalSub = route === 'goals' ? getGoalSubRouteFromHash() : null;
  if (goalSub) {
    const goal =
      store.goals.find((g) => g.id === goalSub.goalId && g.deletedAt === null) ?? null;
    if (goal) {
      if (goalSub.isImport) {
        if (
          !importStateCache ||
          importStateCache.goalId !== goal.id ||
          importStateCache.routePromptKind !== goalSub.promptKind
        ) {
          importStateCache = createInitialImportState(goal, goalSub.promptKind);
        }
        const activeKind = importStateCache.promptKind;
        mountSubShell(
          `goals/${goal.id}/${activeKind}`,
          activeKind === 'replan' ? 'REPLAN' : 'CREATE PLAN',
          () => {
            importStateCache = null;
            navigateToHash(`goals/${goal.id}`);
          },
          buildImportPlanView(ctx, goal, importStateCache),
          sameView
        );
        return;
      }
      importStateCache = null;
      mountSubShell(
        `goals/${goal.id}`,
        'GOAL',
        () => navigateToHash('goals'),
        buildGoalDetailView(ctx, goal),
        sameView
      );
      return;
    }
  } else {
    importStateCache = null;
  }

  subShell = null;
  const dock = ensurePersistentDock();
  dock.setActive(route);
  dock.element.hidden = false;
  document.body.classList.add('has-bottom-nav');

  const mainShell = ensurePersistentMainShell();
  const wasMainMounted = root.firstChild === mainShell.shell;
  const savedScrollTop = sameView && wasMainMounted ? mainShell.main.scrollTop : 0;

  let content: HTMLElement;
  if (route === 'todo') {
    content = buildTodoView(ctx, todoFilter, (nextFilter) => {
      todoFilter = nextFilter;
      render();
    });
  } else if (route === 'goals') {
    content = buildGoalsView(ctx, goalsFilter, (nextFilter) => {
      goalsFilter = nextFilter;
      render();
    });
  } else if (route === 'activity') {
    content = buildActivityView(
      ctx,
      {
        pageIndex: activityPageIndex,
        selectedDay: selectedActivityDay,
        fullYear: heatmapFullYear,
        preservedScrollLeft: savedHeatmapScrollLeft,
      },
      (nextPage) => {
        activityPageIndex = nextPage;
        render();
      },
      (day) => {
        selectedActivityDay = day;
        render();
      }
    );
  } else {
    content = buildTodayView(ctx);
  }

  replaceChildren(mainShell.main, content);
  if (!wasMainMounted) {
    replaceChildren(root, mainShell.shell);
  }
  mainShell.main.scrollTop = sameView ? savedScrollTop : 0;
  if (sameView && savedWinScrollY > 0 && window.scrollY !== savedWinScrollY) {
    window.scrollTo(window.scrollX, savedWinScrollY);
  }
}

render();
