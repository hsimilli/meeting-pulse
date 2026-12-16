import { contextBridge, ipcRenderer } from 'electron';
import { AppSettings, AppSnapshot, MeetingPulseAPI } from '../shared/types';

const api: MeetingPulseAPI = {
  getSnapshot: () => ipcRenderer.invoke('mp:get-snapshot'),
  onSnapshot: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: AppSnapshot) => cb(snapshot);
    ipcRenderer.on('mp:snapshot', listener);
    return () => {
      ipcRenderer.removeListener('mp:snapshot', listener);
    };
  },
  joinMeeting: (eventId: string) => ipcRenderer.invoke('mp:join-meeting', eventId),
  markAlreadyIn: (eventId: string) => ipcRenderer.invoke('mp:mark-already-in', eventId),
  skipMeeting: (eventId: string) => ipcRenderer.invoke('mp:skip-meeting', eventId),
  snoozeMeeting: (eventId: string, minutes: number) =>
    ipcRenderer.invoke('mp:snooze-meeting', eventId, minutes),
  clearMeetingAction: (eventId: string) =>
    ipcRenderer.invoke('mp:clear-meeting-action', eventId),
  togglePin: (kind, key, label, pin) =>
    ipcRenderer.invoke('mp:toggle-pin', kind, key, label, pin),
  updateSettings: (partial: Partial<AppSettings>) =>
    ipcRenderer.invoke('mp:update-settings', partial),
  syncNow: () => ipcRenderer.invoke('mp:sync-now'),
  connectGoogle: (loginHint?: string) => ipcRenderer.invoke('mp:connect-google', loginHint),
  cancelGoogleAuth: () => ipcRenderer.invoke('mp:cancel-google-auth'),
  disconnectGoogle: () => ipcRenderer.invoke('mp:disconnect-google'),
  removeGoogleAccount: (email: string) =>
    ipcRenderer.invoke('mp:remove-google-account', email),
  setAccountCalendars: (email: string, calendarIds: string[]) =>
    ipcRenderer.invoke('mp:set-account-calendars', email, calendarIds),
  importGoogleCredentialsJson: () => ipcRenderer.invoke('mp:import-google-json'),
  triggerTestAlert: (stage) => ipcRenderer.invoke('mp:test-alert', stage),
  showBriefing: (period) => ipcRenderer.invoke('mp:show-briefing', period),
  dismissBriefing: () => ipcRenderer.invoke('mp:dismiss-briefing'),
  openDashboard: (tab) => ipcRenderer.invoke('mp:open-dashboard', tab),
  onNavigateTab: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, tab: string) => cb(tab);
    ipcRenderer.on('mp:navigate-tab', listener);
    return () => {
      ipcRenderer.removeListener('mp:navigate-tab', listener);
    };
  },
  resetLearning: () => ipcRenderer.invoke('mp:reset-learning'),
  pauseAlerts: (minutes) => ipcRenderer.invoke('mp:pause-alerts', minutes),
  checkForUpdates: () => ipcRenderer.invoke('mp:check-for-updates'),
  installUpdate: () => ipcRenderer.invoke('mp:install-update'),
  openReleasesPage: () => ipcRenderer.invoke('mp:open-releases'),
  sendTestMobilePush: () => ipcRenderer.invoke('mp:test-mobile-push'),
  syncCloudNow: () => ipcRenderer.invoke('mp:sync-cloud-now'),
  deleteCloudData: () => ipcRenderer.invoke('mp:delete-cloud-data'),
  setCloudSyncAccount: (email: string) => ipcRenderer.invoke('mp:set-cloud-account', email),
  openExternalUrl: (url: string) => ipcRenderer.invoke('mp:open-external-url', url),
  resetWindowPositions: () => ipcRenderer.invoke('mp:reset-window-positions'),
  openWindowsStartupSettings: () => ipcRenderer.invoke('mp:open-startup-settings')
};

contextBridge.exposeInMainWorld('meetingPulse', api);
