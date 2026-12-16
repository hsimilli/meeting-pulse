import { describe, expect, it } from 'vitest';
import { buildLoginItemSettings, resolveAutoLaunchPath } from '../src/main/autoLaunch';

describe('autoLaunch', () => {
  it('returns null on non-Windows platforms', () => {
    expect(
      buildLoginItemSettings({
        enabled: true,
        platform: 'darwin',
        isPackaged: true,
        execPath: '/Applications/MeetingPulse.app/Contents/MacOS/MeetingPulse'
      })
    ).toBeNull();

    expect(
      buildLoginItemSettings({
        enabled: true,
        platform: 'linux',
        isPackaged: true,
        execPath: '/usr/bin/meeting-pulse'
      })
    ).toBeNull();
  });

  it('returns null on unpackaged dev runs', () => {
    expect(
      buildLoginItemSettings({
        enabled: true,
        platform: 'win32',
        isPackaged: false,
        execPath: 'C:\\repo\\node_modules\\electron\\dist\\electron.exe'
      })
    ).toBeNull();
  });

  it('returns Windows login item settings with --minimized when packaged (enabled and disabled)', () => {
    const execPath = 'C:\\Program Files\\MeetingPulse\\MeetingPulse.exe';

    expect(
      buildLoginItemSettings({
        enabled: true,
        platform: 'win32',
        isPackaged: true,
        execPath,
        env: {}
      })
    ).toEqual({
      openAtLogin: true,
      path: execPath,
      args: ['--minimized']
    });

    expect(
      buildLoginItemSettings({
        enabled: false,
        platform: 'win32',
        isPackaged: true,
        execPath,
        env: {}
      })
    ).toEqual({
      openAtLogin: false,
      path: execPath,
      args: ['--minimized']
    });
  });

  it('prefers PORTABLE_EXECUTABLE_FILE over temp execPath for portable builds', () => {
    const tempExec = 'C:\\Users\\hanss\\AppData\\Local\\Temp\\2abc\\MeetingPulse.exe';
    const portableExe = 'D:\\Tools\\MeetingPulse-1.6.0-Portable.exe';

    expect(resolveAutoLaunchPath(tempExec, { PORTABLE_EXECUTABLE_FILE: `  ${portableExe}  ` })).toBe(
      portableExe
    );
    expect(resolveAutoLaunchPath(tempExec, { PORTABLE_EXECUTABLE_FILE: '   ' })).toBe(tempExec);

    expect(
      buildLoginItemSettings({
        enabled: true,
        platform: 'win32',
        isPackaged: true,
        execPath: tempExec,
        env: { PORTABLE_EXECUTABLE_FILE: portableExe }
      })
    ).toEqual({
      openAtLogin: true,
      path: portableExe,
      args: ['--minimized']
    });
  });

  it('returns null for Microsoft Store builds (managed via MSIX StartupTask)', () => {
    expect(
      buildLoginItemSettings({
        enabled: true,
        platform: 'win32',
        isPackaged: true,
        isWindowsStore: true,
        execPath: 'C:\\Program Files\\WindowsApps\\MeetingPulse\\MeetingPulse.exe'
      })
    ).toBeNull();
  });
});
