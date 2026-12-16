export interface AutoLaunchOptions {
  enabled: boolean;
  platform: NodeJS.Platform;
  isPackaged: boolean;
  execPath: string;
  env?: NodeJS.ProcessEnv;
  isWindowsStore?: boolean;
}

/**
 * Resolves the executable path used for Windows startup registration,
 * preferring the outer portable launcher path when running as a portable build.
 */
export function resolveAutoLaunchPath(
  execPath: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const portablePath = env.PORTABLE_EXECUTABLE_FILE?.trim();
  return portablePath ? portablePath : execPath;
}

/**
 * Builds Electron login-item settings for packaged Windows builds,
 * returning null for dev runs or non-Windows platforms.
 */
export function buildLoginItemSettings(opts: AutoLaunchOptions): Electron.Settings | null {
  if (opts.platform !== 'win32' || !opts.isPackaged || opts.isWindowsStore) {
    return null;
  }
  return {
    openAtLogin: opts.enabled,
    path: resolveAutoLaunchPath(opts.execPath, opts.env),
    args: ['--minimized']
  };
}
