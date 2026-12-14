import { execFile } from 'child_process';
import { powerMonitor } from 'electron';
import { ActivityCategory, ActivityContext } from '../shared/types';

const DEEP_FOCUS_PROCESSES = new Set([
  'code',
  'devenv',
  'idea64',
  'pycharm64',
  'webstorm64',
  'cursor',
  'antigravity',
  'winword',
  'excel',
  'powerpnt',
  'figma',
  'obsidian',
  'notion',
  'windowsterminal',
  'powershell',
  'pwsh',
  'sublime_text'
]);

const CALL_PROCESSES = new Set(['zoom', 'ms-teams', 'teams', 'webex', 'ciscojabber', 'slack']);

const BROWSER_PROCESSES = new Set(['chrome', 'msedge', 'firefox', 'brave', 'arc']);

export function classifyActivity(
  processName: string,
  windowTitle: string,
  idleSeconds: number
): ActivityCategory {
  if (idleSeconds >= 120) return 'idle';

  const proc = processName.toLowerCase();
  const title = windowTitle.toLowerCase();

  if (
    CALL_PROCESSES.has(proc) ||
    /\b(meet - |zoom meeting|microsoft teams|huddle)\b/i.test(title)
  ) {
    return 'active-call';
  }

  if (DEEP_FOCUS_PROCESSES.has(proc)) {
    return 'deep-focus';
  }

  if (
    BROWSER_PROCESSES.has(proc) &&
    /\b(github|gitlab|figma|google docs|notion|jira|linear|localhost)\b/i.test(title)
  ) {
    return 'deep-focus';
  }

  if (BROWSER_PROCESSES.has(proc)) {
    return 'browser';
  }

  return 'other';
}

const FOREGROUND_SCRIPT = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class Win32Fg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@
$h = [Win32Fg]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 256
[void][Win32Fg]::GetWindowText($h, $sb, 256)
$pidOut = 0
[void][Win32Fg]::GetWindowThreadProcessId($h, [ref]$pidOut)
$proc = ""
if ($pidOut -gt 0) {
  $p = Get-Process -Id $pidOut -ErrorAction SilentlyContinue
  if ($p) { $proc = $p.ProcessName }
}
@{ processName = $proc; windowTitle = $sb.ToString() } | ConvertTo-Json -Compress
`;

export function sampleLocalActivity(): Promise<ActivityContext> {
  const idleSeconds = powerMonitor.getSystemIdleTime();
  if (process.platform !== 'win32') {
    return Promise.resolve({
      idleSeconds,
      processName: '',
      windowTitle: '',
      category: idleSeconds >= 120 ? 'idle' : 'other',
      updatedAt: Date.now()
    });
  }

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', FOREGROUND_SCRIPT],
      { windowsHide: true, timeout: 2200 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({
            idleSeconds,
            processName: '',
            windowTitle: '',
            category: idleSeconds >= 120 ? 'idle' : 'other',
            updatedAt: Date.now()
          });
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as {
            processName?: string;
            windowTitle?: string;
          };
          const processName = parsed.processName ?? '';
          const windowTitle = parsed.windowTitle ?? '';
          resolve({
            idleSeconds,
            processName,
            windowTitle,
            category: classifyActivity(processName, windowTitle, idleSeconds),
            updatedAt: Date.now()
          });
        } catch {
          resolve({
            idleSeconds,
            processName: '',
            windowTitle: '',
            category: idleSeconds >= 120 ? 'idle' : 'other',
            updatedAt: Date.now()
          });
        }
      }
    );
  });
}
