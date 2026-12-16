import { autoUpdater } from 'electron-updater';
import { UpdateState } from '../shared/types';

export const RELEASES_URL = 'https://github.com/hsimilli/meeting-pulse/releases/latest';

export function detectUpdaterSupport(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env,
  isWindowsStore = false
): { supported: boolean; isStoreManaged?: boolean; reason?: string } {
  if (isWindowsStore) {
    return {
      supported: false,
      isStoreManaged: true,
      reason: 'Updates are delivered automatically through the Microsoft Store.'
    };
  }
  if (env.PORTABLE_EXECUTABLE_DIR) {
    return {
      supported: false,
      reason:
        'Portable mode cannot self-update. Install via MeetingPulse-Setup.exe for automatic updates.'
    };
  }
  if (!isPackaged) {
    return {
      supported: false,
      reason: 'Auto-updates are active in the installed Windows app (MeetingPulse-Setup.exe).'
    };
  }
  return { supported: true };
}

export class AppUpdaterController {
  private state: UpdateState;
  private readonly supported: boolean;
  private readonly onChange: (state: UpdateState) => void;
  private periodicTimer: NodeJS.Timeout | null = null;
  private initialTimer: NodeJS.Timeout | null = null;

  constructor(
    currentVersion: string,
    isPackaged: boolean,
    onChange: (state: UpdateState) => void,
    env: NodeJS.ProcessEnv = process.env,
    isWindowsStore: boolean = Boolean(
      (process as NodeJS.Process & { windowsStore?: boolean }).windowsStore
    )
  ) {
    this.onChange = onChange;
    const support = detectUpdaterSupport(isPackaged, env, isWindowsStore);
    this.supported = support.supported;

    this.state = {
      currentVersion,
      status: support.supported ? 'idle' : 'unsupported',
      message: support.reason,
      releasesUrl: RELEASES_URL,
      isStoreManaged: Boolean(support.isStoreManaged)
    };

    if (this.supported) {
      this.configureAutoUpdater();
    }
  }

  private configureAutoUpdater(): void {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on('checking-for-update', () => {
      this.setState({
        status: 'checking',
        message: 'Checking for updates...',
        checkedAt: Date.now()
      });
    });

    autoUpdater.on('update-available', (info) => {
      this.setState({
        status: 'available',
        availableVersion: info.version,
        downloadPercent: 0,
        message: `Update v${info.version} found. Downloading in background...`
      });
    });

    autoUpdater.on('update-not-available', () => {
      this.setState({
        status: 'up-to-date',
        availableVersion: undefined,
        downloadPercent: undefined,
        message: `You're on the latest version (v${this.state.currentVersion}).`,
        checkedAt: Date.now()
      });
    });

    autoUpdater.on('download-progress', (progress) => {
      const pct = Math.round(progress.percent);
      this.setState({
        status: 'downloading',
        downloadPercent: pct,
        message: `Downloading v${this.state.availableVersion ?? 'update'} (${pct}%)...`
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      this.setState({
        status: 'downloaded',
        availableVersion: info.version,
        downloadPercent: 100,
        message: `Update v${info.version} is ready. Restart to install.`
      });
    });

    autoUpdater.on('error', (err) => {
      this.setState({
        status: 'error',
        message: `Update check failed: ${err?.message || String(err)}`
      });
    });
  }

  private setState(patch: Partial<UpdateState>): void {
    this.state = {
      ...this.state,
      ...patch
    };
    this.onChange(this.state);
  }

  getState(): UpdateState {
    return this.state;
  }

  startPeriodicChecks(): void {
    if (!this.supported) return;
    if (this.initialTimer) clearTimeout(this.initialTimer);
    if (this.periodicTimer) clearInterval(this.periodicTimer);

    this.initialTimer = setTimeout(() => {
      void this.checkForUpdates();
    }, 10_000);

    this.periodicTimer = setInterval(() => {
      void this.checkForUpdates();
    }, 4 * 3600_000);
  }

  async checkForUpdates(): Promise<UpdateState> {
    if (!this.supported) {
      return this.state;
    }
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      this.setState({
        status: 'error',
        message: `Update check failed: ${err instanceof Error ? err.message : String(err)}`
      });
    }
    return this.state;
  }

  quitAndInstall(): void {
    if (!this.supported) return;
    autoUpdater.quitAndInstall(false, true);
  }
}
