import { User } from 'firebase/auth';
import {
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Lock,
  LogOut,
  RefreshCw,
  SkipForward,
  Trash2,
  Zap
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { sanitizeExternalUrl } from '../shared/urlSafety';
import {
  CloudEventAction,
  CloudUpcomingMeeting,
  formatShortCountdown,
  formatShortTimeRange,
  selectUpcomingActionableMeetings
} from './cloudMeetings';
import {
  consumeFirebaseRedirectResult,
  createCloudPushRequest,
  deleteCloudAccountData,
  registerDeviceFcmToken,
  signInFirebaseWithGoogle,
  signOutFirebase,
  subscribeCloudEventActions,
  subscribeCloudUpcomingMeetings,
  subscribeCloudUserDoc,
  subscribeFirebaseAuth,
  subscribeForegroundFcm,
  writeCloudEventAction,
  writeCloudUserDoc
} from './firebaseClient';
import {
  applyMobileRemoteUpdate,
  checkForMobileRemoteUpdate,
  getNotificationPermissionState,
  MobileNotificationPermission,
  requestMobileNotificationPermission,
  showMobileSystemNotification
} from './mobileNotifications';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as unknown as { standalone?: boolean }).standalone)
  );
}

function detectIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function MobileApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [meetings, setMeetings] = useState<CloudUpcomingMeeting[]>([]);
  const [eventActions, setEventActions] = useState<Record<string, CloudEventAction>>({});
  const [pushEnabled, setPushEnabled] = useState(true);
  const [pushPrivacyMode, setPushPrivacyMode] = useState(false);
  const [pausedUntil, setPausedUntil] = useState<number | null>(null);
  const [fcmRegistered, setFcmRegistered] = useState(false);
  const [enablingPush, setEnablingPush] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [notifPermission, setNotifPermission] = useState<MobileNotificationPermission>(
    getNotificationPermissionState
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [isStandalone, setIsStandalone] = useState(detectStandalone);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosInstallTip, setShowIosInstallTip] = useState(false);
  const [confirmDeleteCloud, setConfirmDeleteCloud] = useState(false);
  const [deletingCloud, setDeletingCloud] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{
    available: boolean;
    remoteVersion?: string;
    checking?: boolean;
  }>({ available: false });

  const isIos = useMemo(() => detectIos(), []);

  const checkUpdates = useCallback(async (manual = false) => {
    if (manual) setUpdateInfo((prev) => ({ ...prev, checking: true }));
    const res = await checkForMobileRemoteUpdate(__MOBILE_BUILD_ID__);
    if (res.updateAvailable) {
      setUpdateInfo({ available: true, remoteVersion: res.remoteVersion, checking: false });
      return;
    }
    setUpdateInfo({ available: false, checking: false });
    if (manual) {
      setStatusMsg(res.error || `Up to date (v${__MOBILE_APP_VERSION__}).`);
    }
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    void checkUpdates(false);
    const id = setInterval(() => void checkUpdates(false), 600_000);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsStandalone(true);
      setDeferredPrompt(null);
      setShowIosInstallTip(false);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    const unsubAuth = subscribeFirebaseAuth((nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    void consumeFirebaseRedirectResult().catch((err) => {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    });
    const unsubFcm = subscribeForegroundFcm((msg) => {
      if (getNotificationPermissionState() === 'granted') {
        void showMobileSystemNotification({
          title: msg.title,
          body: msg.body,
          url: msg.url,
          tag: 'meetingpulse-fcm-fg',
          urgent: msg.urgent
        });
      }
    });
    return () => {
      clearInterval(id);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      unsubAuth();
      unsubFcm();
    };
  }, [checkUpdates]);

  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      setMeetings([]);
      setEventActions({});
      setFcmRegistered(false);
      return;
    }

    if (notifPermission === 'granted') {
      void registerDeviceFcmToken(uid).then((res) => {
        if (res.ok && res.registered) setFcmRegistered(true);
      });
    }

    const unsubDoc = subscribeCloudUserDoc(uid, (profile) => {
      if (!profile) return;
      if (typeof profile.pushEnabled === 'boolean') setPushEnabled(profile.pushEnabled);
      if (typeof profile.pushPrivacyMode === 'boolean') {
        setPushPrivacyMode(profile.pushPrivacyMode);
      }
      if (profile.pausedUntil !== undefined) setPausedUntil(profile.pausedUntil ?? null);
    });
    const unsubMeetings = subscribeCloudUpcomingMeetings(uid, setMeetings);
    const unsubActions = subscribeCloudEventActions(uid, setEventActions);

    return () => {
      unsubDoc();
      unsubMeetings();
      unsubActions();
    };
  }, [user?.uid, notifPermission]);

  const actionableMeetings = useMemo(
    () => selectUpcomingActionableMeetings(meetings, eventActions, nowMs),
    [meetings, eventActions, nowMs]
  );
  const nextMeeting = actionableMeetings[0] ?? null;
  const queuedMeetings = actionableMeetings.slice(1, 5);
  const isPaused = Boolean(pausedUntil && pausedUntil > nowMs);
  const pushActive =
    Boolean(user) && notifPermission === 'granted' && fcmRegistered && pushEnabled && !isPaused;

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') setIsStandalone(true);
      setDeferredPrompt(null);
      return;
    }
    setShowIosInstallTip((v) => !v);
  };

  const handleEnablePush = async () => {
    if (!user?.uid) return;
    setEnablingPush(true);
    setStatusMsg(null);
    try {
      const perm =
        notifPermission === 'granted'
          ? 'granted'
          : await requestMobileNotificationPermission();
      setNotifPermission(perm);
      if (perm !== 'granted') {
        setStatusMsg(
          isIos && !isStandalone
            ? 'On iPhone, add this page to your Home Screen first, then tap Enable Push.'
            : 'Allow notifications in your browser settings, then tap Enable Push again.'
        );
        return;
      }
      const reg = await registerDeviceFcmToken(user.uid);
      if (!reg.ok) {
        setStatusMsg(reg.error || 'Could not register this device for Web Push.');
        return;
      }
      setFcmRegistered(true);
      setPushEnabled(true);
      await writeCloudUserDoc(user.uid, { pushEnabled: true, updatedAt: Date.now() });
      setStatusMsg('Push alerts active on this device.');
    } finally {
      setEnablingPush(false);
    }
  };

  const handleTogglePrivacy = async () => {
    if (!user?.uid) return;
    const next = !pushPrivacyMode;
    setPushPrivacyMode(next);
    await writeCloudUserDoc(user.uid, { pushPrivacyMode: next, updatedAt: Date.now() });
  };

  const handleTogglePause = async () => {
    if (!user?.uid) return;
    const nextPaused = isPaused ? null : Date.now() + 2 * 3600_000;
    setPausedUntil(nextPaused);
    await writeCloudUserDoc(user.uid, { pausedUntil: nextPaused, updatedAt: Date.now() });
    setStatusMsg(
      nextPaused
        ? `Push alerts paused until ${new Date(nextPaused).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
        : 'Push alerts resumed.'
    );
  };

  const handleTestPush = async () => {
    if (!user?.uid) return;
    setTestingPush(true);
    try {
      const res = await createCloudPushRequest(user.uid, {
        kind: 'test',
        title: 'MeetingPulse Push Test',
        body: 'Background alerts are working on your phone.',
        url: nextMeeting?.meetingUrl || window.location.origin,
        stage: 'test',
        privacyMode: pushPrivacyMode
      });
      setStatusMsg(res.ok ? 'Test notification sent!' : `Could not send: ${res.error}`);
    } finally {
      setTestingPush(false);
    }
  };

  const handleMeetingAction = async (
    meeting: CloudUpcomingMeeting,
    action: 'joined' | 'skipped'
  ) => {
    if (action === 'joined') {
      const safeUrl = sanitizeExternalUrl(meeting.meetingUrl ?? undefined);
      if (safeUrl) window.open(safeUrl, '_blank', 'noopener,noreferrer');
    }
    if (!user?.uid) return;
    const prev = eventActions[meeting.eventId];
    const nextState: CloudEventAction = {
      action,
      snoozeCount: prev?.snoozeCount ?? 0,
      updatedAt: Date.now()
    };
    setEventActions((curr) => ({ ...curr, [meeting.eventId]: nextState }));
    await writeCloudEventAction(user.uid, meeting.eventId, nextState);
  };

  const handleSnooze = async (meeting: CloudUpcomingMeeting) => {
    if (!user?.uid) return;
    const prev = eventActions[meeting.eventId];
    const nextState: CloudEventAction = {
      snoozedUntil: Date.now() + 120_000,
      snoozeCount: (prev?.snoozeCount ?? 0) + 1,
      updatedAt: Date.now()
    };
    setEventActions((curr) => ({ ...curr, [meeting.eventId]: nextState }));
    await writeCloudEventAction(user.uid, meeting.eventId, nextState);
    setStatusMsg(`Snoozed "${meeting.title}" for 2m across all devices.`);
  };

  if (!authReady) {
    return (
      <div className="m-shell" style={{ justifyContent: 'center', alignItems: 'center' }}>
        <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Loading MeetingPulse…</span>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="m-shell" style={{ justifyContent: 'center', padding: 20 }}>
        <div
          className="m-card"
          style={{ maxWidth: 420, width: '100%', margin: '0 auto', padding: 24, textAlign: 'center' }}
        >
          <div className="m-brand-icon" style={{ width: 44, height: 44, margin: '0 auto 14px', borderRadius: 12 }}>
            <Zap size={22} />
          </div>
          <h1 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>MeetingPulse</h1>
          <p style={{ fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 18 }}>
            Smart meeting push alerts synced from your Windows PC. Sign in once with the Google
            account shown under Desktop &rarr; Phone Alerts &mdash; your phone automatically
            receives alerts for every work and personal calendar connected on your PC.
          </p>
          <button
            className="m-btn m-btn-primary"
            style={{ width: '100%', padding: '12px 16px' }}
            onClick={() => {
              setStatusMsg(null);
              void signInFirebaseWithGoogle().catch((err) => {
                setStatusMsg(err instanceof Error ? err.message : String(err));
              });
            }}
          >
            Sign in with Google
          </button>

          {!isStandalone && (
            <button
              className="m-btn m-btn-secondary"
              style={{ width: '100%', marginTop: 10 }}
              onClick={() => void handleInstallClick()}
            >
              <Download size={14} />
              Install App
            </button>
          )}
          {showIosInstallTip && (
            <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 10 }}>
              On Safari: tap Share → <strong>Add to Home Screen</strong>.
            </p>
          )}
          {statusMsg && (
            <p style={{ fontSize: 12, color: '#fda4af', marginTop: 10 }}>{statusMsg}</p>
          )}
          <a
            href="https://github.com/hsimilli/meeting-pulse/releases/latest"
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'inline-block',
              marginTop: 12,
              fontSize: 12,
              color: '#93c5fd',
              textDecoration: 'none'
            }}
          >
            Need the Windows app? Download for Windows
          </a>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 14, marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)', fontSize: 12 }}>
            <a href="./privacy" style={{ color: 'var(--text-secondary)' }}>Privacy</a>
            <a href="./terms" style={{ color: 'var(--text-secondary)' }}>Terms</a>
            <a href="./support" style={{ color: 'var(--text-secondary)' }}>Support</a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="m-shell">
      <header className="m-header">
        <div className="m-brand">
          <div className="m-brand-icon">
            <Zap size={16} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>MeetingPulse</div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
              {user.email}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {!isStandalone && (
            <button className="m-btn m-btn-secondary m-btn-sm" onClick={() => void handleInstallClick()}>
              <Download size={13} />
              Install
            </button>
          )}
          {updateInfo.available && (
            <button
              className="m-btn m-btn-primary m-btn-sm"
              onClick={() => void applyMobileRemoteUpdate()}
            >
              Update {updateInfo.remoteVersion ? `v${updateInfo.remoteVersion}` : ''}
            </button>
          )}
          <button
            className="m-btn m-btn-ghost m-btn-sm"
            aria-label="Sign out"
            onClick={() => void signOutFirebase()}
          >
            <LogOut size={14} />
          </button>
        </div>
      </header>

      <main className="m-content">
        {showIosInstallTip && !isStandalone && (
          <div className="m-card" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            On iPhone/iPad Safari: tap <strong>Share</strong> → <strong>Add to Home Screen</strong> for background push alerts.
          </div>
        )}

        {/* Push Control Card */}
        <section className="m-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {isPaused ? (
                <BellOff size={16} color="#fcd34d" />
              ) : (
                <Bell size={16} color={pushActive ? '#6ee7b7' : '#93c5fd'} />
              )}
              <span style={{ fontSize: 14.5, fontWeight: 700 }}>Phone Push Alerts</span>
            </div>
            <span
              className={`m-badge ${
                isPaused ? 'm-badge-risk-medium' : pushActive ? 'm-badge-risk-low' : 'm-badge-risk-high'
              }`}
            >
              {isPaused ? (
                <>Paused until {new Date(pausedUntil!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</>
              ) : pushActive ? (
                <>
                  <CheckCircle2 size={11} />
                  Active
                </>
              ) : (
                'Alerts Off'
              )}
            </span>
          </div>

          {(!fcmRegistered || !pushEnabled || notifPermission !== 'granted') && (
            <button
              className="m-btn m-btn-primary"
              style={{ width: '100%', marginBottom: 10 }}
              disabled={enablingPush}
              onClick={() => void handleEnablePush()}
            >
              <Bell size={15} />
              {enablingPush ? 'Enabling Push…' : 'Enable Push Alerts'}
            </button>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
              paddingTop: 8,
              borderTop: '1px solid var(--border)'
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
              <button
                type="button"
                role="switch"
                aria-checked={pushPrivacyMode}
                aria-label="Toggle Privacy Mode"
                className={`m-switch ${pushPrivacyMode ? 'on' : ''}`}
                onClick={() => void handleTogglePrivacy()}
              />
              <Lock size={12} color="#93c5fd" />
              Hide titles
            </label>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="m-btn m-btn-secondary m-btn-sm" onClick={() => void handleTogglePause()}>
                {isPaused ? 'Resume' : 'Pause 2h'}
              </button>
              <button
                className="m-btn m-btn-secondary m-btn-sm"
                disabled={testingPush}
                onClick={() => void handleTestPush()}
              >
                {testingPush ? 'Sending…' : 'Test Push'}
              </button>
            </div>
          </div>

          {statusMsg && (
            <div style={{ fontSize: 12, color: '#93c5fd', marginTop: 8 }}>{statusMsg}</div>
          )}
        </section>

        {/* Up Next Card */}
        {nextMeeting ? (
          <section className="m-card m-hero">
            {(() => {
              const cd = formatShortCountdown(nextMeeting.startMs, nowMs);
              return (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <span className={`m-badge m-badge-${nextMeeting.importanceTier}`}>
                        {nextMeeting.importanceTier.toUpperCase()} {nextMeeting.importanceScore}
                      </span>
                      <span className={`m-badge m-badge-risk-${nextMeeting.missRiskLevel}`}>
                        {nextMeeting.missRiskLevel === 'high'
                          ? 'High late risk'
                          : nextMeeting.missRiskLevel === 'medium'
                            ? 'Med late risk'
                            : 'Low late risk'}
                      </span>
                    </div>
                    <span
                      style={{
                        fontSize: 15,
                        fontWeight: 800,
                        color: cd.isLive ? '#fda4af' : '#93c5fd',
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    >
                      {cd.label}
                    </span>
                  </div>

                  <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>{nextMeeting.title}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
                    {formatShortTimeRange(nextMeeting.startMs, nextMeeting.endMs)}
                    {nextMeeting.calendarName ? ` · ${nextMeeting.calendarName}` : ''}
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {sanitizeExternalUrl(nextMeeting.meetingUrl ?? undefined) && (
                      <button
                        className="m-btn m-btn-primary"
                        style={{ flex: '1 1 140px' }}
                        onClick={() => void handleMeetingAction(nextMeeting, 'joined')}
                      >
                        Join
                        <ExternalLink size={14} />
                      </button>
                    )}
                    <button
                      className="m-btn m-btn-secondary"
                      onClick={() => void handleSnooze(nextMeeting)}
                    >
                      <Clock size={14} />
                      Snooze 2m
                    </button>
                    <button
                      className="m-btn m-btn-ghost"
                      onClick={() => void handleMeetingAction(nextMeeting, 'skipped')}
                    >
                      <SkipForward size={14} />
                      Skip
                    </button>
                  </div>
                </>
              );
            })()}
          </section>
        ) : (
          <section className="m-card" style={{ textAlign: 'center', padding: 22, color: 'var(--text-secondary)', fontSize: 13 }}>
            No upcoming meetings synced yet. Open MeetingPulse on Windows and make sure{' '}
            <strong>Phone Alerts</strong> is paired with <strong>{user.email}</strong> (meetings from
            all your connected Google accounts sync automatically).
          </section>
        )}

        {/* Compact Later Queue */}
        {queuedMeetings.length > 0 && (
          <section className="m-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)', letterSpacing: '0.04em' }}>
              UPCOMING ({queuedMeetings.length})
            </div>
            {queuedMeetings.map((m) => (
              <div
                key={m.eventId}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  paddingTop: 8,
                  borderTop: '1px solid var(--border)'
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, overflowWrap: 'anywhere' }}>{m.title}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    {formatShortTimeRange(m.startMs, m.endMs)} · {m.importanceTier.toUpperCase()}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  {sanitizeExternalUrl(m.meetingUrl ?? undefined) && (
                    <button
                      className="m-btn m-btn-secondary m-btn-sm"
                      onClick={() => void handleMeetingAction(m, 'joined')}
                    >
                      Join
                    </button>
                  )}
                  <button
                    className="m-btn m-btn-ghost m-btn-sm"
                    aria-label={`Skip ${m.title}`}
                    onClick={() => void handleMeetingAction(m, 'skipped')}
                  >
                    <SkipForward size={13} />
                  </button>
                </div>
              </div>
            ))}
          </section>
        )}

        <footer style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--text-muted)', paddingTop: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span>v{__MOBILE_APP_VERSION__}</span>
            <span>·</span>
            <button
              className="m-btn m-btn-ghost m-btn-sm"
              style={{ padding: '4px 8px', fontSize: 11.5 }}
              disabled={updateInfo.checking}
              onClick={() => void checkUpdates(true)}
            >
              <RefreshCw size={11} />
              {updateInfo.checking ? 'Checking…' : 'Check update'}
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
            <a href="./privacy" style={{ color: 'var(--text-secondary)' }}>Privacy</a>
            <a href="./terms" style={{ color: 'var(--text-secondary)' }}>Terms</a>
            <a href="./support" style={{ color: 'var(--text-secondary)' }}>Support</a>
            {!confirmDeleteCloud ? (
              <button
                className="m-btn m-btn-ghost m-btn-sm"
                style={{ padding: '3px 8px', fontSize: 11.5, color: '#fda4af' }}
                disabled={deletingCloud}
                onClick={() => setConfirmDeleteCloud(true)}
              >
                <Trash2 size={11} />
                Delete cloud data
              </button>
            ) : (
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <button
                  className="m-btn m-btn-danger m-btn-sm"
                  style={{ padding: '3px 8px', fontSize: 11 }}
                  disabled={deletingCloud}
                  onClick={async () => {
                    if (!user?.uid) return;
                    setDeletingCloud(true);
                    const res = await deleteCloudAccountData(user.uid);
                    setDeletingCloud(false);
                    setConfirmDeleteCloud(false);
                    if (res.ok) {
                      setMeetings([]);
                      setEventActions({});
                      setFcmRegistered(false);
                      setStatusMsg('Cloud data deleted and signed out.');
                    } else {
                      setStatusMsg(`Could not delete data: ${res.error}`);
                    }
                  }}
                >
                  {deletingCloud ? 'Deleting…' : 'Confirm delete'}
                </button>
                <button
                  className="m-btn m-btn-secondary m-btn-sm"
                  style={{ padding: '3px 8px', fontSize: 11 }}
                  onClick={() => setConfirmDeleteCloud(false)}
                >
                  Cancel
                </button>
              </span>
            )}
          </div>
        </footer>
      </main>
    </div>
  );
}
