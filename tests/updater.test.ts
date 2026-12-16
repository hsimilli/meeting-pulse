import { describe, expect, it } from 'vitest';
import { detectUpdaterSupport } from '../src/main/updater';

describe('auto-updater environment detection', () => {
  it('supports auto-updates in packaged installed mode', () => {
    expect(detectUpdaterSupport(true, {})).toEqual({ supported: true });
  });

  it('disables auto-updates in portable exe mode with clear message', () => {
    const res = detectUpdaterSupport(true, {
      PORTABLE_EXECUTABLE_DIR: 'C:\\Users\\hanss\\Downloads'
    });
    expect(res.supported).toBe(false);
    expect(res.reason).toContain('Portable mode');
  });

  it('disables auto-updates in unpackaged dev mode', () => {
    const res = detectUpdaterSupport(false, {});
    expect(res.supported).toBe(false);
    expect(res.reason).toContain('MeetingPulse-Setup.exe');
  });

  it('delegates updates to Microsoft Store when running as Store package', () => {
    expect(detectUpdaterSupport(true, {}, true)).toEqual({
      supported: false,
      isStoreManaged: true,
      reason: 'Updates are delivered automatically through the Microsoft Store.'
    });
  });
});
