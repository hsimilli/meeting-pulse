import { app, BrowserWindow, nativeImage, screen } from 'electron';
import * as path from 'path';
import { createTrayIconPng } from './pngIcon';
import { resolveHeadsUpBounds, resolveMiniBarBounds, WindowPosition } from './windowBounds';

export interface WindowManagerOptions {
  getMiniBarPosition?: () => WindowPosition | null;
  setMiniBarPosition?: (pos: WindowPosition) => void;
  getHeadsUpPosition?: () => WindowPosition | null;
  setHeadsUpPosition?: (pos: WindowPosition) => void;
  onDashboardVisibilityChange?: () => void;
}

export class WindowManager {
  private dashboardWin: BrowserWindow | null = null;
  private miniBarWin: BrowserWindow | null = null;
  private miniBarSaveTimer: NodeJS.Timeout | null = null;
  private headsUpSaveTimer: NodeJS.Timeout | null = null;
  private alertWin: BrowserWindow | null = null;
  private currentAlertStage: 'heads-up' | 'takeover' | null = null;
  private scrimWins: BrowserWindow[] = [];
  private briefingWin: BrowserWindow | null = null;
  private isQuitting = false;

  constructor(private readonly options: WindowManagerOptions = {}) {}

  setQuitting(val: boolean): void {
    this.isQuitting = val;
  }

  private createSafeWebPreferences(withPreload = true): Electron.WebPreferences {
    return {
      ...(withPreload ? { preload: this.getPreloadPath() } : {}),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    };
  }

  private applySecurityGuards(win: BrowserWindow): void {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, targetUrl) => {
      const devUrl = process.env.VITE_DEV_SERVER_URL;
      if (devUrl && targetUrl.startsWith(devUrl)) {
        return;
      }
      if (targetUrl.startsWith('file://')) {
        const expectedDir = path
          .join(app.getAppPath(), 'dist-renderer')
          .replace(/\\/g, '/')
          .toLowerCase();
        const normalizedTarget = targetUrl.replace(/\\/g, '/').toLowerCase();
        if (normalizedTarget.includes(expectedDir)) {
          return;
        }
      }
      event.preventDefault();
    });
  }

  private getPreloadPath(): string {
    return path.join(__dirname, '..', 'preload', 'index.js');
  }

  private loadRoute(win: BrowserWindow, hashRoute: string): void {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl) {
      void win.loadURL(`${devUrl}#/${hashRoute}`);
      return;
    }
    const indexPath = path.join(app.getAppPath(), 'dist-renderer', 'index.html');
    void win.loadFile(indexPath, { hash: `/${hashRoute}` });
  }

  isDashboardVisible(): boolean {
    return Boolean(
      this.dashboardWin &&
        !this.dashboardWin.isDestroyed() &&
        this.dashboardWin.isVisible() &&
        !this.dashboardWin.isMinimized()
    );
  }

  openDashboard(show = true, tab?: string): BrowserWindow {
    if (this.dashboardWin && !this.dashboardWin.isDestroyed()) {
      if (tab) {
        this.dashboardWin.webContents.send('mp:navigate-tab', tab);
      }
      if (show) {
        if (this.dashboardWin.isMinimized()) this.dashboardWin.restore();
        this.dashboardWin.show();
        this.dashboardWin.focus();
        this.options.onDashboardVisibilityChange?.();
      }
      return this.dashboardWin;
    }

    const win = new BrowserWindow({
      width: 1120,
      height: 760,
      minWidth: 880,
      minHeight: 620,
      show: false,
      title: 'MeetingPulse',
      icon: nativeImage.createFromBuffer(createTrayIconPng('normal', 64)),
      backgroundColor: '#0b101b',
      autoHideMenuBar: true,
      webPreferences: this.createSafeWebPreferences(true)
    });
    this.applySecurityGuards(win);

    win.on('close', (e) => {
      if (!this.isQuitting) {
        e.preventDefault();
        win.hide();
      }
    });

    const notifyVisibility = () => this.options.onDashboardVisibilityChange?.();
    win.on('show', notifyVisibility);
    win.on('hide', notifyVisibility);
    win.on('minimize', notifyVisibility);
    win.on('restore', notifyVisibility);
    win.on('closed', notifyVisibility);

    win.once('ready-to-show', () => {
      if (show && !win.isDestroyed()) {
        win.show();
      }
    });

    this.loadRoute(win, 'dashboard');
    if (tab) {
      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) {
          win.webContents.send('mp:navigate-tab', tab);
        }
      });
    }
    this.dashboardWin = win;
    return win;
  }

  showMiniBar(): void {
    const width = 440;
    const height = 50;

    if (this.miniBarWin && !this.miniBarWin.isDestroyed()) {
      // Keep the user's dragged position intact instead of resetting to top-center on every tick
      this.miniBarWin.setAlwaysOnTop(true, 'screen-saver');
      if (!this.miniBarWin.isVisible()) {
        this.miniBarWin.showInactive();
      }
      return;
    }

    const bounds = resolveMiniBarBounds(
      this.options.getMiniBarPosition?.(),
      screen.getAllDisplays(),
      screen.getPrimaryDisplay().workArea,
      width,
      height
    );

    const win = new BrowserWindow({
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      focusable: true,
      show: false,
      alwaysOnTop: true,
      webPreferences: this.createSafeWebPreferences(true)
    });
    this.applySecurityGuards(win);

    const persistPosition = () => {
      if (win.isDestroyed()) return;
      const [px, py] = win.getPosition();
      this.options.setMiniBarPosition?.({ x: px, y: py });
    };

    win.on('moved', () => {
      if (this.miniBarSaveTimer) clearTimeout(this.miniBarSaveTimer);
      this.miniBarSaveTimer = setTimeout(() => {
        this.miniBarSaveTimer = null;
        persistPosition();
      }, 200);
    });
    win.on('close', persistPosition);

    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.showInactive();
      }
    });
    this.loadRoute(win, 'minibar');
    this.miniBarWin = win;
  }

  hideMiniBar(): void {
    if (this.miniBarWin && !this.miniBarWin.isDestroyed() && this.miniBarWin.isVisible()) {
      this.miniBarWin.hide();
    }
  }

  resetFloatingPositions(): void {
    const primaryWorkArea = screen.getPrimaryDisplay().workArea;
    if (this.miniBarWin && !this.miniBarWin.isDestroyed()) {
      const bounds = resolveMiniBarBounds(null, screen.getAllDisplays(), primaryWorkArea, 440, 50);
      this.miniBarWin.setBounds(bounds);
    }
    if (
      this.alertWin &&
      !this.alertWin.isDestroyed() &&
      this.currentAlertStage === 'heads-up'
    ) {
      const bounds = resolveHeadsUpBounds(null, screen.getAllDisplays(), primaryWorkArea, 430, 248);
      this.alertWin.setBounds(bounds);
    }
  }

  showAlert(stage: 'heads-up' | 'takeover'): void {
    const primary = screen.getPrimaryDisplay();

    // Recreate alert window when transitioning between stages so Windows DPI bounds never clip
    if (this.alertWin && !this.alertWin.isDestroyed() && this.currentAlertStage !== stage) {
      this.alertWin.close();
      this.alertWin = null;
    }
    this.currentAlertStage = stage;

    if (stage === 'heads-up') {
      this.closeScrims();
      const width = 430;
      const height = 248;

      if (this.alertWin && !this.alertWin.isDestroyed()) {
        // Preserve the user's dragged card position instead of snapping back on every tick
        this.alertWin.setIgnoreMouseEvents(false);
        this.alertWin.setAlwaysOnTop(true, 'screen-saver');
        if (!this.alertWin.isVisible()) {
          this.alertWin.showInactive();
        }
        return;
      }

      const bounds = resolveHeadsUpBounds(
        this.options.getHeadsUpPosition?.(),
        screen.getAllDisplays(),
        primary.workArea,
        width,
        height
      );

      const win = new BrowserWindow({
        width: bounds.width,
        height: bounds.height,
        x: bounds.x,
        y: bounds.y,
        frame: false,
        transparent: true,
        resizable: false,
        movable: true,
        skipTaskbar: true,
        show: false,
        alwaysOnTop: true,
        webPreferences: this.createSafeWebPreferences(true)
      });
      this.applySecurityGuards(win);

      const persistHeadsUpPosition = () => {
        if (win.isDestroyed()) return;
        const [px, py] = win.getPosition();
        this.options.setHeadsUpPosition?.({ x: px, y: py });
      };

      win.on('moved', () => {
        if (this.headsUpSaveTimer) clearTimeout(this.headsUpSaveTimer);
        this.headsUpSaveTimer = setTimeout(() => {
          this.headsUpSaveTimer = null;
          persistHeadsUpPosition();
        }, 200);
      });
      win.on('close', persistHeadsUpPosition);

      win.setAlwaysOnTop(true, 'screen-saver');
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      win.once('ready-to-show', () => {
        if (!win.isDestroyed()) {
          win.showInactive();
        }
      });
      this.loadRoute(win, 'alert');
      this.alertWin = win;
      return;
    }

    // Takeover: cover active cursor display bounds (unmissable!) + dim other displays
    const activeDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const bounds = activeDisplay.bounds;
    if (this.alertWin && !this.alertWin.isDestroyed()) {
      this.alertWin.setBounds(bounds);
      this.alertWin.setAlwaysOnTop(true, 'screen-saver');
      this.alertWin.show();
      this.alertWin.focus();
    } else {
      const win = new BrowserWindow({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        frame: false,
        transparent: true,
        resizable: false,
        movable: false,
        skipTaskbar: true,
        show: false,
        alwaysOnTop: true,
        webPreferences: this.createSafeWebPreferences(true)
      });
      this.applySecurityGuards(win);

      win.setAlwaysOnTop(true, 'screen-saver');
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      win.once('ready-to-show', () => {
        if (!win.isDestroyed()) {
          win.show();
          win.focus();
        }
      });
      this.loadRoute(win, 'alert');
      this.alertWin = win;
    }

    // Add translucent dimmers on other monitors so user doesn't miss it on multi-monitor setups
    this.closeScrims();
    for (const disp of screen.getAllDisplays()) {
      if (disp.id === activeDisplay.id) continue;
      const scrim = new BrowserWindow({
        x: disp.bounds.x,
        y: disp.bounds.y,
        width: disp.bounds.width,
        height: disp.bounds.height,
        frame: false,
        transparent: true,
        resizable: false,
        skipTaskbar: true,
        focusable: false,
        alwaysOnTop: true,
        backgroundColor: '#99050914',
        webPreferences: this.createSafeWebPreferences(false)
      });
      this.applySecurityGuards(scrim);
      scrim.setAlwaysOnTop(true, 'screen-saver');
      scrim.setIgnoreMouseEvents(true);
      this.scrimWins.push(scrim);
    }
  }

  hideAlert(): void {
    this.closeScrims();
    this.currentAlertStage = null;
    if (this.alertWin && !this.alertWin.isDestroyed()) {
      this.alertWin.close();
      this.alertWin = null;
    }
  }

  private closeScrims(): void {
    for (const s of this.scrimWins) {
      if (!s.isDestroyed()) s.close();
    }
    this.scrimWins = [];
  }

  showBriefing(): void {
    const workArea = screen.getPrimaryDisplay().workArea;
    const width = 580;
    const height = 660;
    const x = Math.round(workArea.x + (workArea.width - width) / 2);
    const y = Math.round(workArea.y + (workArea.height - height) / 2);

    if (this.briefingWin && !this.briefingWin.isDestroyed()) {
      this.briefingWin.setBounds({ x, y, width, height });
      this.briefingWin.show();
      this.briefingWin.focus();
      return;
    }

    const win = new BrowserWindow({
      width,
      height,
      x,
      y,
      frame: false,
      transparent: true,
      resizable: false,
      skipTaskbar: true,
      show: false,
      alwaysOnTop: true,
      webPreferences: this.createSafeWebPreferences(true)
    });
    this.applySecurityGuards(win);

    win.setAlwaysOnTop(true, 'floating');
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.show();
        win.focus();
      }
    });
    this.loadRoute(win, 'briefing');
    this.briefingWin = win;
  }

  hideBriefing(): void {
    if (this.briefingWin && !this.briefingWin.isDestroyed()) {
      this.briefingWin.hide();
    }
  }

  getAllWindows(): BrowserWindow[] {
    return [
      this.dashboardWin,
      this.miniBarWin,
      this.alertWin,
      this.briefingWin
    ].filter((w): w is BrowserWindow => Boolean(w && !w.isDestroyed()));
  }
}
