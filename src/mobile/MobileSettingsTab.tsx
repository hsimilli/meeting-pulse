import {
  Activity,
  Bell,
  BellOff,
  CheckCircle2,
  Cloud,
  Download,
  Lock,
  QrCode,
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  Trash2
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { EnrichedMeeting } from '../shared/types';
import { createDefaultLearningState } from './mobileDefaults';
import {
  applyMobileRemoteUpdate,
  MobileNotificationPermission,
  requestMobileNotificationPermission,
  showMobileSystemNotification
} from './mobileNotifications';
import { mergeMobileSyncPayload, MobilePersistedState } from './mobileStore';
import { decodeMobileSyncPayload } from './mobileSync';

interface UpdateStatus {
  available: boolean;
  remoteVersion?: string;
  message?: string;
  checking?: boolean;
}

interface Props {
  state: MobilePersistedState;
  nowMs: number;
  isStandalone: boolean;
  isIos: boolean;
  notifPermission: MobileNotificationPermission;
  setNotifPermission: (perm: MobileNotificationPermission) => void;
  updateAvailable: UpdateStatus;
  onRunRemoteUpdateCheck: (manual: boolean) => Promise<void>;
  onInstallClick: () => Promise<void>;
  onUpdateState: (updater: (prev: MobilePersistedState) => MobilePersistedState) => void;
  onSyncNow: () => Promise<void>;
  syncing: boolean;
  nextMeeting: EnrichedMeeting | null;
  meetings: EnrichedMeeting[];
  onTestTakeover: (meeting: EnrichedMeeting) => void;
  firebaseUserEmail: string | null;
  fcmStatusMsg: string | null;
  onFirebaseSignIn: () => Promise<void>;
  onFirebaseSignOut: () => Promise<void>;
  onRegisterFcm: () => Promise<void>;
  onSendCloudPushTest: () => Promise<{ ok: boolean; error?: string }>;
}

export function MobileSettingsTab({
  state,
  nowMs,
  isStandalone,
  isIos,
  notifPermission,
  setNotifPermission,
  updateAvailable,
  onRunRemoteUpdateCheck,
  onInstallClick,
  onUpdateState,
  onSyncNow,
  syncing,
  nextMeeting,
  meetings,
  onTestTakeover,
  firebaseUserEmail,
  fcmStatusMsg,
  onFirebaseSignIn,
  onFirebaseSignOut,
  onRegisterFcm,
  onSendCloudPushTest
}: Props) {
  const [swStatus, setSwStatus] = useState<'checking' | 'active' | 'waiting' | 'unsupported'>('checking');
  const [pushTestMsg, setPushTestMsg] = useState<string | null>(null);
  const [syncLinkInput, setSyncLinkInput] = useState('');
  const [syncImportMsg, setSyncImportMsg] = useState<string | null>(null);
  const [confirmResetLearning, setConfirmResetLearning] = useState(false);
  const [adminToast, setAdminToast] = useState<string | null>(null);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      setSwStatus('unsupported');
      return;
    }
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (!reg) setSwStatus('unsupported');
        else if (reg.waiting) setSwStatus('waiting');
        else if (reg.active) setSwStatus('active');
        else setSwStatus('unsupported');
      })
      .catch(() => setSwStatus('unsupported'));
  }, []);

  const isPaused = Boolean(state.pausedUntil && state.pausedUntil > nowMs);
  const activeLearning = state.learningByMode[state.mode];
  const vipCount =
    Object.values(activeLearning.series).filter((s) => s.pin === 'vip').length +
    Object.values(activeLearning.attendees).filter((a) => a.pin === 'vip').length;
  const mutedCount = Object.values(activeLearning.series).filter((s) => s.pin === 'muted').length;
  const actionCount = Object.keys(state.eventActions).length;
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const handleImportSyncLink = () => {
    const decoded = decodeMobileSyncPayload(syncLinkInput);
    if (!decoded) {
      setSyncImportMsg('Invalid Desktop Sync link or code. Paste the full #sync=... URL.');
      return;
    }
    onUpdateState((prev) => mergeMobileSyncPayload(prev, decoded));
    setSyncLinkInput('');
    setSyncImportMsg(
      `Imported ${decoded.vipSeries.length} VIP, ${decoded.mutedSeries.length} muted rules, and push preferences.`
    );
  };

  return (
    <>
      {/* 1. App Version, Build & Update Diagnostics */}
      <div className="m-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <Shield size={16} color="#93c5fd" />
              <h2 style={{ fontSize: 16, fontWeight: 700 }}>App Version &amp; Admin</h2>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Build timestamp: <strong>{__MOBILE_BUILD_ID__.slice(0, 16).replace('T', ' ')} UTC</strong>
            </div>
          </div>
          <span className="m-badge m-badge-high" style={{ fontSize: 12, padding: '4px 10px' }}>
            v{__MOBILE_APP_VERSION__}
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
          <div style={{ background: 'var(--bg-base)', padding: 10, borderRadius: 10 }}>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Install Mode</div>
            <div style={{ fontSize: 13, fontWeight: 700, color: isStandalone ? '#6ee7b7' : '#cbd5e1' }}>
              {isStandalone ? 'Installed App' : 'Browser Tab'}
            </div>
          </div>
          <div style={{ background: 'var(--bg-base)', padding: 10, borderRadius: 10 }}>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Service Worker</div>
            <div style={{ fontSize: 13, fontWeight: 700, color: swStatus === 'active' ? '#6ee7b7' : '#fcd34d' }}>
              {swStatus === 'active'
                ? 'Active'
                : swStatus === 'waiting'
                  ? 'Update Waiting'
                  : swStatus === 'checking'
                    ? 'Checking...'
                    : 'Not Active'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {updateAvailable.available ? (
            <button
              className="m-btn m-btn-primary m-btn-sm"
              onClick={() => void applyMobileRemoteUpdate()}
            >
              <Download size={13} />
              Update to v{updateAvailable.remoteVersion ?? __MOBILE_APP_VERSION__}
            </button>
          ) : (
            <button
              className="m-btn m-btn-secondary m-btn-sm"
              disabled={updateAvailable.checking}
              onClick={() => void onRunRemoteUpdateCheck(true)}
            >
              <RefreshCw size={13} />
              {updateAvailable.checking ? 'Checking...' : 'Check Updates'}
            </button>
          )}
          <button
            className="m-btn m-btn-secondary m-btn-sm"
            onClick={() => void applyMobileRemoteUpdate()}
            title="Purge cached PWA files and reload fresh from server"
          >
            <RotateCcw size={13} />
            Clear Cache &amp; Reload
          </button>
          {!isStandalone && (
            <button
              className="m-btn m-btn-primary m-btn-sm"
              onClick={() => void onInstallClick()}
            >
              <Download size={13} />
              Install App
            </button>
          )}
        </div>

        {updateAvailable.message && (
          <div style={{ fontSize: 12, color: '#93c5fd', marginTop: 8 }}>{updateAvailable.message}</div>
        )}
      </div>

      {/* 2. Alert Timing, Pause & Device Notifications */}
      <div className="m-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Sliders size={16} color="#c084fc" />
          <h3 style={{ fontSize: 15, fontWeight: 700 }}>Alerts, Timing &amp; Notifications</h3>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            padding: '10px 12px',
            borderRadius: 10,
            background: isPaused ? 'rgba(245, 158, 11, 0.14)' : 'var(--bg-base)',
            border: isPaused ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid var(--border)',
            marginBottom: 12,
            flexWrap: 'wrap'
          }}
        >
          <div style={{ fontSize: 12.5 }}>
            {isPaused && state.pausedUntil ? (
              <>
                <strong style={{ color: '#fcd34d' }}>Alerts paused</strong> until{' '}
                {new Date(state.pausedUntil).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </>
            ) : (
              <span style={{ color: 'var(--text-secondary)' }}>Pause phone alert banners &amp; chimes</span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {isPaused ? (
              <button
                className="m-btn m-btn-primary m-btn-sm"
                onClick={() => onUpdateState((prev) => ({ ...prev, pausedUntil: null }))}
              >
                <Bell size={12} />
                Resume
              </button>
            ) : (
              <>
                <button
                  className="m-btn m-btn-secondary m-btn-sm"
                  onClick={() =>
                    onUpdateState((prev) => ({ ...prev, pausedUntil: Date.now() + 30 * 60_000 }))
                  }
                >
                  <BellOff size={12} />
                  30m
                </button>
                <button
                  className="m-btn m-btn-secondary m-btn-sm"
                  onClick={() =>
                    onUpdateState((prev) => ({ ...prev, pausedUntil: Date.now() + 60 * 60_000 }))
                  }
                >
                  1h
                </button>
              </>
            )}
          </div>
        </div>

        <div style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
            <span>Heads-Up Banner Lead Time</span>
            <strong>{state.headsUpMinutes} min before</strong>
          </div>
          <input
            type="range"
            style={{ width: '100%' }}
            min={1}
            max={10}
            value={state.headsUpMinutes}
            onChange={(e) => {
              const nextHeadsUp = Number(e.target.value);
              onUpdateState((prev) => ({
                ...prev,
                headsUpMinutes: nextHeadsUp,
                takeoverMinutes:
                  prev.takeoverMinutes >= nextHeadsUp ? Math.max(0, nextHeadsUp - 1) : prev.takeoverMinutes
              }));
            }}
          />
        </div>

        <div style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
            <span>Full-Screen Takeover Lead Time</span>
            <strong>{state.takeoverMinutes} min before</strong>
          </div>
          <input
            type="range"
            style={{ width: '100%' }}
            min={0}
            max={Math.max(0, Math.min(5, state.headsUpMinutes - 1))}
            value={Math.min(state.takeoverMinutes, Math.max(0, state.headsUpMinutes - 1))}
            onChange={(e) => {
              const nextTakeover = Number(e.target.value);
              onUpdateState((prev) => ({ ...prev, takeoverMinutes: nextTakeover }));
            }}
          />
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '10px 0',
            borderTop: '1px solid var(--border)'
          }}
        >
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Adaptive Early Escalation</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Alert 2–3m earlier when miss risk is high
            </div>
          </div>
          <button
            className={`m-switch ${state.adaptiveEscalation ? 'on' : ''}`}
            onClick={() =>
              onUpdateState((prev) => ({ ...prev, adaptiveEscalation: !prev.adaptiveEscalation }))
            }
          />
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '10px 0',
            borderTop: '1px solid var(--border)'
          }}
        >
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Sound &amp; Vibration</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Chime &amp; vibrate on heads-up and takeover
            </div>
          </div>
          <button
            className={`m-switch ${state.soundEnabled ? 'on' : ''}`}
            onClick={() => onUpdateState((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }))}
          />
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '10px 0',
            borderTop: '1px solid var(--border)',
            marginBottom: 10
          }}
        >
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Device Notifications</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Status: <strong>{notifPermission}</strong>
              {notifPermission === 'unsupported' && isIos
                ? ' (install to Home Screen on iOS)'
                : ''}
            </div>
          </div>
          {notifPermission === 'granted' ? (
            <button
              className={`m-switch ${state.notificationsEnabled ? 'on' : ''}`}
              onClick={() =>
                onUpdateState((prev) => ({
                  ...prev,
                  notificationsEnabled: !prev.notificationsEnabled
                }))
              }
            />
          ) : (
            <button
              className="m-btn m-btn-primary m-btn-sm"
              onClick={async () => {
                const next = await requestMobileNotificationPermission();
                setNotifPermission(next);
                if (next === 'granted') {
                  onUpdateState((prev) => ({ ...prev, notificationsEnabled: true }));
                }
              }}
            >
              Enable
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="m-btn m-btn-secondary m-btn-sm"
            onClick={async () => {
              const res = await showMobileSystemNotification({
                title: 'MeetingPulse Mobile Test',
                body: 'Tap to join or open your meeting!',
                url: nextMeeting?.meetingLink?.url,
                urgent: true
              });
              if (!res.ok && res.error) setPushTestMsg(res.error);
              else setPushTestMsg('Notification dispatched!');
            }}
          >
            <Bell size={13} />
            Test Notification
          </button>
          <button
            className="m-btn m-btn-danger m-btn-sm"
            onClick={() => {
              const target =
                nextMeeting ||
                meetings.find(
                  (m) =>
                    !m.isAllDay &&
                    m.importance.pinned !== 'muted' &&
                    m.userResponseStatus !== 'declined'
                ) ||
                meetings[0];
              if (target) onTestTakeover(target);
            }}
          >
            Test Takeover Popup
          </button>
        </div>
      </div>

      {/* 3. Firebase Cloud Sync & Background Push (FCM) */}
      <div className="m-card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 6
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Cloud size={16} color="#93c5fd" />
            <h3 style={{ fontSize: 15, fontWeight: 700 }}>Cloud Sync &amp; Background Push (FCM)</h3>
          </div>
          <button
            className={`m-switch ${state.pushEnabled ? 'on' : ''}`}
            onClick={() => onUpdateState((prev) => ({ ...prev, pushEnabled: !prev.pushEnabled }))}
          />
        </div>
        <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
          Sign in with Firebase Cloud Sync to sync VIP/mute rules and dismissed meetings in real time and receive Web Push (FCM) notifications when the app is in the background.
        </p>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            padding: '10px 12px',
            borderRadius: 10,
            background: firebaseUserEmail ? 'rgba(16, 185, 129, 0.12)' : 'rgba(59, 130, 246, 0.1)',
            border: `1px solid ${firebaseUserEmail ? 'rgba(16, 185, 129, 0.3)' : 'rgba(59, 130, 246, 0.25)'}`,
            marginBottom: 10,
            flexWrap: 'wrap'
          }}
        >
          <div style={{ minWidth: 0, flex: '1 1 170px' }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, overflowWrap: 'anywhere' }}>
              {firebaseUserEmail ? `Cloud Sync: ${firebaseUserEmail}` : 'Not signed in to Cloud Sync'}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {state.fcmToken ? 'FCM device token registered' : fcmStatusMsg || 'Tap Register Device after enabling notifications'}
            </div>
          </div>
          {firebaseUserEmail ? (
            <button className="m-btn m-btn-ghost m-btn-sm" onClick={() => void onFirebaseSignOut()}>
              Sign out
            </button>
          ) : (
            <button className="m-btn m-btn-primary m-btn-sm" onClick={() => void onFirebaseSignIn()}>
              Sign in with Google
            </button>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '8px 0',
            borderTop: '1px solid var(--border)',
            borderBottom: '1px solid var(--border)',
            marginBottom: 10
          }}
        >
          <div style={{ paddingRight: 10 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Lock size={12} color="#93c5fd" />
              Privacy Mode (Hide Titles &amp; Links)
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              Sends generic &ldquo;Upcoming meeting&rdquo; alerts via FCM Web Push
            </div>
          </div>
          <button
            className={`m-switch ${state.pushPrivacyMode ? 'on' : ''}`}
            onClick={() =>
              onUpdateState((prev) => ({ ...prev, pushPrivacyMode: !prev.pushPrivacyMode }))
            }
          />
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
          <button
            className="m-btn m-btn-secondary m-btn-sm"
            disabled={!firebaseUserEmail}
            onClick={() => void onRegisterFcm()}
          >
            Register Device for FCM
          </button>
          <button
            className="m-btn m-btn-secondary m-btn-sm"
            disabled={!firebaseUserEmail}
            onClick={async () => {
              setPushTestMsg('Sending test FCM cloud push...');
              const res = await onSendCloudPushTest();
              setPushTestMsg(res.ok ? 'Cloud push queued via Firebase!' : `Error: ${res.error}`);
            }}
          >
            Send Test Cloud Push
          </button>
          {pushTestMsg && <span style={{ fontSize: 12, color: '#93c5fd' }}>{pushTestMsg}</span>}
        </div>

        <div style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <div style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
            <QrCode size={14} color="#93c5fd" />
            Import Desktop Sync Link
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="m-input"
              value={syncLinkInput}
              onChange={(e) => setSyncLinkInput(e.target.value)}
              placeholder="Paste https://.../#sync=... from Desktop"
            />
            <button
              className="m-btn m-btn-primary m-btn-sm"
              disabled={!syncLinkInput.trim()}
              onClick={handleImportSyncLink}
            >
              Import
            </button>
          </div>
          {syncImportMsg && (
            <div style={{ fontSize: 12, color: syncImportMsg.startsWith('Invalid') ? '#fda4af' : '#6ee7b7', marginTop: 6 }}>
              {syncImportMsg}
            </div>
          )}
        </div>
      </div>

      {/* 4. System Diagnostics & Admin Data Controls */}
      <div className="m-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Activity size={16} color="#6ee7b7" />
            <h3 style={{ fontSize: 15, fontWeight: 700 }}>Diagnostics &amp; Storage</h3>
          </div>
          <button
            className="m-btn m-btn-secondary m-btn-sm"
            disabled={syncing}
            onClick={() => void onSyncNow()}
          >
            <RefreshCw size={12} />
            {syncing ? 'Syncing' : 'Sync All'}
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12, fontSize: 12 }}>
          <div style={{ background: 'var(--bg-base)', padding: 10, borderRadius: 10 }}>
            <div style={{ color: 'var(--text-secondary)', fontSize: 11 }}>Data Source &amp; Network</div>
            <div style={{ fontWeight: 600 }}>
              {state.mode === 'google' && state.accounts.length > 0 ? 'Google Live' : 'Demo Mode'} ·{' '}
              <span style={{ color: isOnline ? '#6ee7b7' : '#fda4af' }}>
                {isOnline ? 'Online' : 'Offline'}
              </span>
            </div>
          </div>
          <div style={{ background: 'var(--bg-base)', padding: 10, borderRadius: 10 }}>
            <div style={{ color: 'var(--text-secondary)', fontSize: 11 }}>Saved Pins &amp; Logs</div>
            <div style={{ fontWeight: 600 }}>
              {vipCount} VIP · {mutedCount} Muted · {activeLearning.history.length} Logs · {actionCount} Actions
            </div>
          </div>
        </div>

        {state.accounts.length > 0 && (
          <div style={{ marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
              Google OAuth Sessions
            </div>
            {state.accounts.map((acc) => {
              const minsRemaining = Math.round((acc.expiresAt - nowMs) / 60_000);
              const expired = minsRemaining <= 1;
              return (
                <div
                  key={acc.email}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    padding: '7px 10px',
                    background: 'var(--bg-base)',
                    borderRadius: 8,
                    fontSize: 12
                  }}
                >
                  <span style={{ minWidth: 0, flex: 1, overflowWrap: 'anywhere' }}>{acc.email}</span>
                  <span
                    className={`m-badge ${expired ? 'm-badge-risk-high' : 'm-badge-risk-low'}`}
                    style={{ flexShrink: 0 }}
                  >
                    {expired ? 'Expired (auto-refreshes)' : `${minsRemaining}m left`}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="m-btn m-btn-secondary m-btn-sm"
            disabled={actionCount === 0}
            onClick={() => {
              onUpdateState((prev) => ({ ...prev, eventActions: {} }));
              setAdminToast('Cleared saved snoozes and meeting join states.');
            }}
          >
            <RotateCcw size={12} />
            Clear Snoozes &amp; Actions
          </button>

          <button
            className="m-btn m-btn-danger m-btn-sm"
            onClick={() => {
              if (!confirmResetLearning) {
                setConfirmResetLearning(true);
                setTimeout(() => setConfirmResetLearning(false), 4000);
                return;
              }
              setConfirmResetLearning(false);
              onUpdateState((prev) => ({
                ...prev,
                learningByMode: {
                  ...prev.learningByMode,
                  [prev.mode]: createDefaultLearningState(prev.mode === 'demo')
                }
              }));
              setAdminToast(`Reset local learning data (${state.mode} mode).`);
            }}
          >
            <Trash2 size={12} />
            {confirmResetLearning ? 'Tap Again to Confirm Reset' : 'Reset Learned Data'}
          </button>
        </div>

        {adminToast && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#6ee7b7', marginTop: 8 }}>
            <CheckCircle2 size={13} />
            {adminToast}
          </div>
        )}
      </div>
    </>
  );
}
