import '@spaced/core/css';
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
  mountSplash,
  readSession,
  readTheme,
  registerServiceWorker,
  showToast,
  watchInstallPrompt,
  type FloatingNavBar,
} from '@spaced/core';
import { HEATMAP_PAGE_COUNT } from './domain/analytics.ts';
import { getLogicalDay } from './domain/dates.ts';
import { loadTasksStore, saveTasksStore } from './domain/store.ts';
import type { GoalStatus, TasksStore } from './domain/types.ts';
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
} from './ui/views.ts';

const APP_VERSION = 'v0.3.2';
const LAUNCH_DATE = '27/12/2026';
const SOURCE_URL = 'https://github.com/thalaivar96/spaced-tasks';
const HEATMAP_FULL_YEAR_KEY = 'spaced:tasks:heatmapFullYear';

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
let heatmapFullYear = readHeatmapFullYear();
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

function ensureUserStore(username: string): TasksStore {
  if (activeUsername !== username || !storeCache) {
    activeUsername = username;
    storeCache = loadTasksStore(username);
  }
  return storeCache;
}

function commitUserStore(username: string, next: TasksStore): void {
  activeUsername = username;
  storeCache = next;
  saveTasksStore(username, next);
}

function getGoalSubRouteFromHash(): { goalId: string; isImport: boolean } | null {
  const cleaned = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim();
  if (!cleaned.startsWith('goals/')) return null;
  const rest = cleaned.slice('goals/'.length).trim();
  if (!rest) return null;
  const parts = rest.split('/');
  const goalId = parts[0]?.trim() || '';
  if (!goalId) return null;
  return { goalId, isImport: parts[1] === 'import' };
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
  routes: ['today', 'goals', 'activity', 'about'],
  defaultRoute: 'today',
  onChange: () => render(),
});
router.start();

window.addEventListener('hashchange', () => {
  render();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    render();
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

function buildHeatmapPreferenceNode(): HTMLElement {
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
    stateLabel.textContent = heatmapFullYear ? 'ON' : 'OFF';
    switchBtn.setAttribute('aria-checked', String(heatmapFullYear));
  });

  meta.append(stateLabel, switchBtn);
  row.append(key, meta);

  const note = document.createElement('p');
  note.className = 'pref-note';
  note.textContent = 'Show all 12 months in one slide instead of 3 pages.';

  wrap.append(row, note);
  return wrap;
}

function computeCurrentRouteKey(session: { username: string } | null): string {
  if (!session) return 'auth';
  const route = router.getRoute();
  if (route === 'about') return 'about';
  if (route === 'goals') {
    const goalSub = getGoalSubRouteFromHash();
    if (goalSub) {
      return goalSub.isImport ? `goals/${goalSub.goalId}/import` : `goals/${goalSub.goalId}`;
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
    document.body.classList.remove('is-app-view', 'has-bottom-nav');
    if (persistentDock) persistentDock.element.hidden = true;
    activeUsername = null;
    storeCache = null;
    subShell = null;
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
  const store = ensureUserStore(session.username);
  const route = router.getRoute();

  if (route === 'about') {
    const extraPreferences: HTMLElement[] = [buildHeatmapPreferenceNode()];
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
      },
      username: session.username,
      onLogout: () => {
        clearSession();
        activeUsername = null;
        storeCache = null;
        subShell = null;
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
        if (!importStateCache || importStateCache.goalId !== goal.id) {
          importStateCache = createInitialImportState(goal);
        }
        mountSubShell(
          `goals/${goal.id}/import`,
          'IMPORT',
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
  if (route === 'goals') {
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
