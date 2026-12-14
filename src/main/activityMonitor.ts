import { ChildProcessByStdio, spawn } from 'child_process';
import { powerMonitor } from 'electron';
import { Readable, Writable } from 'stream';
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

const PERSISTENT_FOREGROUND_LOOP = `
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
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
while (($line = [Console]::In.ReadLine()) -ne $null) {
  try {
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
    [Console]::Out.WriteLine((@{ processName = $proc; windowTitle = $sb.ToString() } | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
  } catch {
    [Console]::Out.WriteLine('{"processName":"","windowTitle":""}')
    [Console]::Out.Flush()
  }
}
`;

const ENCODED_PS_SCRIPT = Buffer.from(PERSISTENT_FOREGROUND_LOOP, 'utf16le').toString('base64');

type PsWorker = ChildProcessByStdio<Writable, Readable, null>;

let psWorker: PsWorker | null = null;
let workerWarm = false;
let stdoutBuffer = '';
let inFlightSample: Promise<ActivityContext> | null = null;
let pendingSampleHandler:
  | {
      resolve: (ctx: ActivityContext) => void;
      idleSeconds: number;
      timer: NodeJS.Timeout;
    }
  | null = null;

function fallbackActivity(idleSeconds: number): ActivityContext {
  return {
    idleSeconds,
    processName: '',
    windowTitle: '',
    category: idleSeconds >= 120 ? 'idle' : 'other',
    updatedAt: Date.now()
  };
}

function resetPsWorker(): void {
  if (pendingSampleHandler) {
    clearTimeout(pendingSampleHandler.timer);
    const { resolve, idleSeconds } = pendingSampleHandler;
    pendingSampleHandler = null;
    inFlightSample = null;
    resolve(fallbackActivity(idleSeconds));
  }
  stdoutBuffer = '';
  workerWarm = false;
  if (psWorker) {
    try {
      psWorker.kill();
    } catch {
      // ignore
    }
    psWorker = null;
  }
}

function ensurePsWorker(): PsWorker | null {
  if (psWorker && !psWorker.killed && psWorker.stdin.writable) {
    return psWorker;
  }

  try {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', ENCODED_PS_SCRIPT],
      {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore']
      }
    );

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdoutBuffer += chunk;
      let newlineIdx = -1;
      while ((newlineIdx = stdoutBuffer.indexOf('\n')) !== -1) {
        const line = stdoutBuffer.slice(0, newlineIdx).trim();
        stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1);

        if (!pendingSampleHandler) continue;
        const handler = pendingSampleHandler;
        pendingSampleHandler = null;
        inFlightSample = null;
        clearTimeout(handler.timer);

        if (!line) {
          handler.resolve(fallbackActivity(handler.idleSeconds));
          continue;
        }

        try {
          const parsed = JSON.parse(line) as {
            processName?: string;
            windowTitle?: string;
          };
          workerWarm = true;
          const processName = parsed.processName ?? '';
          const windowTitle = parsed.windowTitle ?? '';
          handler.resolve({
            idleSeconds: handler.idleSeconds,
            processName,
            windowTitle,
            category: classifyActivity(processName, windowTitle, handler.idleSeconds),
            updatedAt: Date.now()
          });
        } catch {
          handler.resolve(fallbackActivity(handler.idleSeconds));
        }
      }
    });

    child.on('error', () => {
      if (psWorker === child) {
        resetPsWorker();
      }
    });

    child.on('exit', () => {
      if (psWorker === child) {
        psWorker = null;
        resetPsWorker();
      }
    });

    psWorker = child;
    return child;
  } catch {
    psWorker = null;
    return null;
  }
}

export function disposeActivityMonitor(): void {
  if (psWorker) {
    try {
      psWorker.stdin.end();
    } catch {
      // ignore
    }
  }
  resetPsWorker();
}

export function sampleLocalActivity(): Promise<ActivityContext> {
  const idleSeconds = powerMonitor.getSystemIdleTime();
  if (process.platform !== 'win32') {
    return Promise.resolve(fallbackActivity(idleSeconds));
  }

  if (inFlightSample) {
    return inFlightSample;
  }

  const worker = ensurePsWorker();
  if (!worker) {
    return Promise.resolve(fallbackActivity(idleSeconds));
  }

  inFlightSample = new Promise<ActivityContext>((resolve) => {
    const timeoutMs = workerWarm ? 1500 : 4500;
    const timer = setTimeout(() => {
      if (pendingSampleHandler?.resolve === resolve) {
        pendingSampleHandler = null;
        inFlightSample = null;
        resolve(fallbackActivity(idleSeconds));
      }
    }, timeoutMs);

    pendingSampleHandler = { resolve, idleSeconds, timer };

    try {
      worker.stdin.write('SAMPLE\n');
    } catch {
      clearTimeout(timer);
      pendingSampleHandler = null;
      inFlightSample = null;
      resetPsWorker();
      resolve(fallbackActivity(idleSeconds));
    }
  });

  return inFlightSample;
}
