declare module '@spaced/core/css';
declare module '@spaced/core/infinity-space/css';

declare module '@spaced/core' {
  export const THEME_DARK: string;
  export const THEME_LIGHT: string;

  export interface SpacedSession {
    username: string;
    signedInAt: string;
  }

  export function readTheme(): string;
  export function applyTheme(theme: string): string;
  export function toggleTheme(current: string): string;

  export function mountSplash(opts?: {
    appName?: string;
    brand?: string;
    duration?: number;
    splashEl?: HTMLElement | null;
  }): () => void;

  export function readSession(storageKey?: string): SpacedSession | null;
  export function clearSession(storageKey?: string): void;

  export function createAuthView(opts?: {
    appVersion?: string;
    brandLabel?: string;
    authLabel?: string;
    firestoreBaseUrl?: string;
    sessionKey?: string;
    initialMode?: 'signin' | 'signup';
    onAuthenticated?: (session: SpacedSession) => void;
  }): HTMLElement;

  export function createAppShell(opts?: {
    appName?: string;
    brand?: string;
    onBack?: (() => void) | null;
    actions?: HTMLElement[];
    content?: HTMLElement | DocumentFragment | null;
    scrollable?: boolean;
    bottomNav?: HTMLElement | null;
    className?: string;
  }): { shell: HTMLElement; header: HTMLElement; main: HTMLElement };

  export interface FloatingNavItem {
    id: string;
    label: string;
    icon?: () => SVGSVGElement;
    outlineIcon?: () => SVGSVGElement;
    filledIcon?: () => SVGSVGElement;
  }

  export type FloatingNavShape = 'pill' | 'spaced';
  export type FloatingNavSurface = 'glass' | 'solid';

  export interface FloatingNavBar {
    element: HTMLElement;
    setActive: (nextId: string) => void;
    setShape: (nextShape: FloatingNavShape) => void;
    setSurface: (nextSurface: FloatingNavSurface) => void;
  }

  export function createFloatingNavBar(opts?: {
    items?: FloatingNavItem[];
    activeId?: string;
    ariaLabel?: string;
    useCurrentPage?: boolean;
    inline?: boolean;
    shape?: FloatingNavShape;
    surface?: FloatingNavSurface;
    onSelect?: (id: string) => void;
  }): FloatingNavBar;

  export function createBottomNav(opts?: {
    items?: FloatingNavItem[];
    activeId?: string;
    ariaLabel?: string;
    useCurrentPage?: boolean;
    shape?: FloatingNavShape;
    surface?: FloatingNavSurface;
    onSelect?: (id: string) => void;
  }): HTMLElement;

  export function createAboutContent(opts?: {
    appTitle?: string;
    statusCode?: string;
    version?: string;
    launchDate?: string;
    sourceUrl?: string;
    theme?: string;
    onThemeChange?: (nextTheme: string) => void;
    username?: string;
    onLogout?: (() => void) | null;
    extraPreferences?: HTMLElement[];
  }): DocumentFragment;

  export function createHashRouter(opts?: {
    routes?: string[];
    defaultRoute?: string;
    onChange?: (route: string) => void;
    enableEscapeBack?: boolean;
  }): {
    getRoute: () => string;
    navigate: (route: string, opts?: { force?: boolean }) => string;
    start: () => () => void;
  };

  export function showToast(
    message: string,
    opts?: {
      actionLabel?: string;
      onAction?: (() => void) | null;
      duration?: number;
      regionEl?: HTMLElement | null;
    }
  ): void;

  export function dismissToast(regionEl?: HTMLElement | null): void;

  export function registerServiceWorker(swPath?: string, scope?: string): void;
  export function detectStandalone(): boolean;
  export function detectIOS(): boolean;
  export function watchInstallPrompt(opts?: {
    onReady?: (promptEvent: Event) => void;
    onInstalled?: () => void;
  }): () => void;

  export function makeSvg(
    paths: Array<{ tag: string; attrs: Record<string, string> }>,
    size?: number
  ): SVGSVGElement;

  export function iconHome(size?: number): SVGSVGElement;
  export function iconHomeFilled(size?: number): SVGSVGElement;
  export function iconLayers(size?: number): SVGSVGElement;
  export function iconLayersFilled(size?: number): SVGSVGElement;
  export function iconCalendar(size?: number): SVGSVGElement;
  export function iconCalendarFilled(size?: number): SVGSVGElement;
  export function iconSettings(size?: number): SVGSVGElement;
  export function iconPlus(size?: number): SVGSVGElement;
  export function iconChevronRight(size?: number): SVGSVGElement;
  export function iconChevronUp(size?: number): SVGSVGElement;
  export function iconChevronDown(size?: number): SVGSVGElement;
  export function iconBack(size?: number): SVGSVGElement;
  export function iconClose(size?: number): SVGSVGElement;

  export type InfinityMode = 'canvas' | 'frame';

  export const INFINITY_MODES: Readonly<{
    CANVAS: 'canvas';
    FRAME: 'frame';
  }>;

  export interface InfinitySpaceOptions {
    mode?: InfinityMode | 'InfinitySpace-canvas' | 'InfinitySpace-frame';
    shell?: HTMLElement | null;
    hero?: HTMLElement | null;
    footer?: HTMLElement | null;
    scrollMain?: HTMLElement | null;
    spacing?: number;
    waveSpeed?: number;
    waveFrequency?: number;
  }

  export interface InfinitySpaceController {
    getMode: () => InfinityMode;
    setMode: (nextMode: InfinityMode | 'InfinitySpace-canvas' | 'InfinitySpace-frame') => InfinityMode;
    redraw: () => void;
    destroy: () => void;
  }

  export function normalizeInfinityMode(mode?: string): InfinityMode;
  export function mountInfinitySpace(opts?: InfinitySpaceOptions): InfinitySpaceController;
}

declare module '@spaced/core/infinity-space' {
  export {
    INFINITY_MODES,
    normalizeInfinityMode,
    mountInfinitySpace,
    type InfinityMode,
    type InfinitySpaceOptions,
    type InfinitySpaceController,
  } from '@spaced/core';
}

