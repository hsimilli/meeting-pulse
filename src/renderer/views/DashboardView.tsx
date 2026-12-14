import {
  Activity,
  Bell,
  BellOff,
  Brain,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FolderOpen,
  RefreshCw,
  Settings,
  ShieldAlert,
  SkipForward,
  Smartphone,
  Sparkles,
  Star,
  VolumeX,
  Zap
} from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { AppSnapshot, EnrichedMeeting, MobilePushMode } from '../../shared/types';
import {
  formatCountdown,
  formatProviderName,
  formatTimeRange,
  getNextActionableMeeting,
  isToday
} from '../utils';

interface Props {
  snapshot: AppSnapshot;
}

type Tab = 'today' | 'learning' | 'google' | 'mobile' | 'settings';

export function DashboardView({ snapshot }: Props) {
  const [tab, setTab] = useState<Tab>('today');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [clientIdDraft, setClientIdDraft] = useState(snapshot.settings.googleClientId);
  const [clientSecretDraft, setClientSecretDraft] = useState(snapshot.settings.googleClientSecret);
  const [googleStatusMsg, setGoogleStatusMsg] = useState<string | null>(null);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [mobileAppQr, setMobileAppQr] = useState<string>('');
  const [ntfyQr, setNtfyQr] = useState<string>('');
  const [mobilePushMsg, setMobilePushMsg] = useState<string | null>(null);
  const [sendingTestPush, setSendingTestPush] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setClientIdDraft(snapshot.settings.googleClientId);
    setClientSecretDraft(snapshot.settings.googleClientSecret);
  }, [snapshot.settings.googleClientId, snapshot.settings.googleClientSecret]);

  const {
    settings,
    meetings,
    learning,
    activity,
    syncStatus,
    googleAccounts,
    googleConnected,
    hasBundledGoogleAuth,
    oauthCredentialSource,
    updateState,
    mobileAppUrl
  } = snapshot;

  const mobilePush = settings.mobilePush;

  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(mobileAppUrl, {
      width: 170,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' }
    }).then((url) => {
      if (active) setMobileAppQr(url);
    });
    return () => {
      active = false;
    };
  }, [mobileAppUrl]);

  useEffect(() => {
    let active = true;
    const rawHost = (mobilePush.serverUrl || 'https://ntfy.sh')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');
    const deepLink = `ntfy://${rawHost}/${encodeURIComponent(mobilePush.topic)}`;
    void QRCode.toDataURL(deepLink, {
      width: 170,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' }
    }).then((url) => {
      if (active) setNtfyQr(url);
    });
    return () => {
      active = false;
    };
  }, [mobilePush.serverUrl, mobilePush.topic]);

  const isPaused = Boolean(settings.pausedUntil && settings.pausedUntil > nowMs);
  const nextMeeting = getNextActionableMeeting(meetings);
  const todayMeetings = meetings.filter((m) => isToday(m.startIso, nowMs));
  const upcomingLater = meetings.filter((m) => !isToday(m.startIso, nowMs));

  const handleTogglePin = (m: EnrichedMeeting, target: 'vip' | 'muted') => {
    const nextPin = m.importance.pinned === target ? null : target;
    void window.meetingPulse.togglePin('series', m.seriesKey, m.title, nextPin);
  };

  const handleSaveGoogleCreds = () => {
    void window.meetingPulse.updateSettings({
      googleClientId: clientIdDraft.trim(),
      googleClientSecret: clientSecretDraft.trim()
    });
    setGoogleStatusMsg('Saved Client ID & Secret.');
  };

  const handleImportJson = async () => {
    const res = await window.meetingPulse.importGoogleCredentialsJson();
    if (res.ok) {
      setGoogleStatusMsg('Imported credentials JSON successfully. Click "Sign in with Google".');
    } else if (res.error !== 'Cancelled') {
      setGoogleStatusMsg(`Import error: ${res.error}`);
    }
  };

  const handleConnectGoogle = async () => {
    setConnectingGoogle(true);
    setGoogleStatusMsg('Opening your browser to sign in with Google...');
    if (clientIdDraft.trim() || clientSecretDraft.trim()) {
      await window.meetingPulse.updateSettings({
        googleClientId: clientIdDraft.trim(),
        googleClientSecret: clientSecretDraft.trim()
      });
    }
    const res = await window.meetingPulse.connectGoogle();
    setConnectingGoogle(false);
    if (res.ok) {
      setGoogleStatusMsg('Connected to Google Calendar!');
    } else {
      setGoogleStatusMsg(`Sign-in not completed: ${res.error}`);
    }
  };

  const handleCancelGoogleAuth = async () => {
    await window.meetingPulse.cancelGoogleAuth();
    setConnectingGoogle(false);
    setGoogleStatusMsg('Sign-in cancelled.');
  };

  // Learning KPIs
  const totalDecisions = learning.history.filter((h) => h.action !== 'skipped').length;
  const onTimeCount = learning.history.filter(
    (h) => (h.action === 'joined' || h.action === 'already-in') && h.offsetSeconds <= 45
  ).length;
  const onTimeRate = totalDecisions > 0 ? Math.round((onTimeCount / totalDecisions) * 100) : 100;
  const avgOffset =
    totalDecisions > 0
      ? Math.round(
          learning.history
            .filter((h) => h.action !== 'skipped')
            .reduce((acc, h) => acc + h.offsetSeconds, 0) / totalDecisions
        )
      : 0;

  return (
    <div className="dash-shell">
      <aside className="dash-sidebar">
        <div className="brand">
          <div className="brand-icon">
            <Zap size={18} />
          </div>
          <div className="brand-text">
            <h1>MeetingPulse</h1>
            <span>Adaptive Alert Engine</span>
          </div>
        </div>

        <nav className="nav-list">
          <button
            className={`nav-item ${tab === 'today' ? 'active' : ''}`}
            onClick={() => setTab('today')}
          >
            <Calendar size={16} />
            Today &amp; Upcoming
          </button>
          <button
            className={`nav-item ${tab === 'learning' ? 'active' : ''}`}
            onClick={() => setTab('learning')}
          >
            <Brain size={16} />
            Learning Insights
          </button>
          <button
            className={`nav-item ${tab === 'google' ? 'active' : ''}`}
            onClick={() => setTab('google')}
          >
            <Sparkles size={16} />
            <span style={{ flex: 1 }}>Google Accounts</span>
            {googleAccounts.length > 0 && (
              <span className="badge badge-risk-low" style={{ fontSize: 10, padding: '1px 6px' }}>
                {googleAccounts.length}
              </span>
            )}
          </button>
          <button
            className={`nav-item ${tab === 'mobile' ? 'active' : ''}`}
            onClick={() => setTab('mobile')}
          >
            <Smartphone size={16} />
            <span style={{ flex: 1 }}>Mobile Companion</span>
            {mobilePush.enabled && (
              <span className="badge badge-risk-low" style={{ fontSize: 10, padding: '1px 6px' }}>
                Push On
              </span>
            )}
          </button>
          <button
            className={`nav-item ${tab === 'settings' ? 'active' : ''}`}
            onClick={() => setTab('settings')}
          >
            <Settings size={16} />
            Alert Settings
          </button>
        </nav>

        <div className="sidebar-footer">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Calendar Source</span>
            <span
              className={`badge ${
                settings.mode === 'google' && googleConnected ? 'badge-risk-low' : 'badge-high'
              }`}
            >
              {settings.mode === 'google' && googleConnected ? 'Google Live' : 'Demo Mode'}
            </span>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', wordBreak: 'break-all' }}>
            {settings.mode === 'google' && googleAccounts.length > 0
              ? googleAccounts.map((a) => <div key={a.email}>{a.email}</div>)
              : settings.userEmail}
          </div>
          {settings.activitySensingEnabled && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)', fontSize: 11.5 }}>
              <Activity size={13} color="#60a5fa" />
              <span>
                Focus: <strong>{activity.category}</strong>
                {activity.processName ? ` (${activity.processName})` : ''}
              </span>
            </div>
          )}
        </div>
      </aside>

      <main className="dash-main">
        <header className="dash-topbar">
          <div className="topbar-left">
            <h2 style={{ fontSize: 16, fontWeight: 700 }}>
              {tab === 'today' && 'Schedule & Risk Overview'}
              {tab === 'learning' && 'Local Learning & Lateness Patterns'}
              {tab === 'google' && 'Google Accounts & Calendar Selection'}
              {tab === 'mobile' && 'iPhone & Android Mobile Companion'}
              {tab === 'settings' && 'Escalation, Briefing & Windows Settings'}
            </h2>
            {syncStatus.error && (
              <span className="badge badge-risk-high" title={syncStatus.error}>
                Sync issue
              </span>
            )}
          </div>

          <div className="topbar-actions">
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => void window.meetingPulse.syncNow()}
              disabled={syncStatus.syncing}
            >
              <RefreshCw size={13} />
              {syncStatus.syncing ? 'Syncing...' : 'Sync Now'}
            </button>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => void window.meetingPulse.showBriefing()}
            >
              <Calendar size={13} />
              Briefing
            </button>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => void window.meetingPulse.triggerTestAlert('heads-up')}
            >
              <Bell size={13} />
              Test 3m
            </button>
            <button
              className="btn btn-danger btn-sm"
              onClick={() => void window.meetingPulse.triggerTestAlert('takeover')}
            >
              <ShieldAlert size={13} />
              Test Takeover
            </button>
            <button
              className={`btn btn-sm ${isPaused ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => void window.meetingPulse.pauseAlerts(isPaused ? null : 30)}
              title={isPaused ? 'Resume alerts' : 'Pause alerts for 30m'}
            >
              {isPaused ? <Bell size={13} /> : <BellOff size={13} />}
              {isPaused ? 'Resume' : 'Pause 30m'}
            </button>
          </div>
        </header>

        <div className="dash-content">
          {(updateState.status === 'available' ||
            updateState.status === 'downloading' ||
            updateState.status === 'downloaded') && (
            <div
              className="card"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 14,
                background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.16), rgba(168, 85, 247, 0.14))',
                borderColor: 'rgba(59, 130, 246, 0.45)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Download size={18} color="#93c5fd" />
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                    {updateState.status === 'downloaded'
                      ? `MeetingPulse v${updateState.availableVersion} is ready to install`
                      : `Updating MeetingPulse to v${updateState.availableVersion ?? ''}`}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {updateState.message}
                  </div>
                </div>
              </div>
              {updateState.status === 'downloaded' && (
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => void window.meetingPulse.installUpdate()}
                >
                  Restart &amp; Update
                </button>
              )}
            </div>
          )}

          {tab === 'today' && (
            <>
              {!googleConnected && !settings.onboardingDismissed && (
                <div
                  className="card"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 16,
                    background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.14), rgba(59, 130, 246, 0.14))',
                    borderColor: 'rgba(16, 185, 129, 0.35)'
                  }}
                >
                  <div>
                    <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
                      {hasBundledGoogleAuth
                        ? 'Connect your Google Calendar to get started'
                        : 'Running in Demo Mode (no bundled Google OAuth key)'}
                    </h3>
                    <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      {hasBundledGoogleAuth
                        ? 'Sign in with your Google account in one click so MeetingPulse can learn your schedule and alert you before meetings.'
                        : 'You can test all alerts right now in Demo Mode, or configure an OAuth Desktop client in the Google Workspace tab.'}
                    </p>
                    {googleStatusMsg && (
                      <p style={{ fontSize: 12, color: '#93c5fd', marginTop: 6 }}>{googleStatusMsg}</p>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    {hasBundledGoogleAuth ? (
                      <>
                        {connectingGoogle ? (
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => void handleCancelGoogleAuth()}
                          >
                            Cancel Sign-In
                          </button>
                        ) : (
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => void handleConnectGoogle()}
                          >
                            Sign in with Google
                          </button>
                        )}
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            void window.meetingPulse.updateSettings({ onboardingDismissed: true })
                          }
                        >
                          Keep exploring Demo Mode
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => setTab('google')}
                        >
                          Set up Google Sign-In
                        </button>
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            void window.meetingPulse.updateSettings({ onboardingDismissed: true })
                          }
                        >
                          Dismiss
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {nextMeeting ? (
                <div className="card hero-card">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="badge badge-high">UP NEXT</span>
                      <span className={`badge badge-${nextMeeting.importance.tier}`}>
                        Importance {nextMeeting.importance.score} ({nextMeeting.importance.tier.toUpperCase()})
                      </span>
                      <span className={`badge badge-risk-${nextMeeting.missRisk.level}`}>
                        Miss Risk {nextMeeting.missRisk.score} ({nextMeeting.missRisk.level.toUpperCase()})
                      </span>
                    </div>
                    <h3 style={{ fontSize: 21, fontWeight: 700 }}>{nextMeeting.title}</h3>
                    <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                      {formatTimeRange(nextMeeting.startIso, nextMeeting.endIso)}
                      {nextMeeting.calendarName ? ` · ${nextMeeting.calendarName}` : ''}
                      {nextMeeting.accountEmail && googleAccounts.length > 1
                        ? ` (${nextMeeting.accountEmail})`
                        : ''}
                      {' · '}Heads-up at{' '}
                      <strong>{nextMeeting.missRisk.effectiveHeadsUpMin}m</strong>, Takeover at{' '}
                      <strong>{nextMeeting.missRisk.effectiveTakeoverMin}m</strong>
                    </div>
                    <div className="reason-chips">
                      {[...nextMeeting.importance.reasons, ...nextMeeting.missRisk.reasons].map((r) => (
                        <span key={r} className="reason-chip">
                          {r}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 10, flexShrink: 0 }}>
                    <div className="hero-countdown">
                      {formatCountdown(nextMeeting.startIso, nowMs).label}
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      {nextMeeting.meetingLink && (
                        <button
                          className="btn btn-primary"
                          onClick={() => void window.meetingPulse.joinMeeting(nextMeeting.id)}
                        >
                          Join {formatProviderName(nextMeeting.meetingLink.provider)}
                          <ExternalLink size={14} />
                        </button>
                      )}
                      <button
                        className="btn btn-secondary"
                        onClick={() => void window.meetingPulse.snoozeMeeting(nextMeeting.id, 1)}
                      >
                        Snooze 1m
                      </button>
                      <button
                        className="btn btn-ghost"
                        onClick={() => void window.meetingPulse.skipMeeting(nextMeeting.id)}
                      >
                        Skip
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="card" style={{ textAlign: 'center', padding: 28 }}>
                  <h3 style={{ marginBottom: 6 }}>Clear schedule ahead</h3>
                  <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    No active upcoming meetings in your current window.
                  </p>
                </div>
              )}

              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10, color: 'var(--text-secondary)' }}>
                  Today ({todayMeetings.length})
                </h3>
                <div className="meeting-list">
                  {todayMeetings.map((m) => (
                    <MeetingRow
                      key={m.id}
                      meeting={m}
                      nowMs={nowMs}
                      expanded={expandedId === m.id}
                      onToggleExpand={() => setExpandedId(expandedId === m.id ? null : m.id)}
                      onTogglePin={(pin) => handleTogglePin(m, pin)}
                    />
                  ))}
                </div>
              </div>

              {upcomingLater.length > 0 && (
                <div>
                  <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10, color: 'var(--text-secondary)' }}>
                    Tomorrow &amp; Upcoming ({upcomingLater.length})
                  </h3>
                  <div className="meeting-list">
                    {upcomingLater.map((m) => (
                      <MeetingRow
                        key={m.id}
                        meeting={m}
                        nowMs={nowMs}
                        expanded={expandedId === m.id}
                        onToggleExpand={() => setExpandedId(expandedId === m.id ? null : m.id)}
                        onTogglePin={(pin) => handleTogglePin(m, pin)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'learning' && (
            <>
              <div className="grid-3">
                <div className="card">
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>On-Time Join Rate</div>
                  <div className="kpi-value" style={{ color: '#6ee7b7' }}>
                    {onTimeRate}%
                  </div>
                </div>
                <div className="card">
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Avg Join Offset</div>
                  <div className="kpi-value">
                    {avgOffset > 0 ? `+${avgOffset}s late` : `${Math.abs(avgOffset)}s early`}
                  </div>
                </div>
                <div className="card">
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Tracked Decisions</div>
                  <div className="kpi-value">{learning.history.length}</div>
                </div>
              </div>

              <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                  <div>
                    <h3 style={{ fontSize: 15, fontWeight: 700 }}>Time-of-Day Lateness Risk</h3>
                    <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      MeetingPulse shifts heads-up &amp; takeover alerts earlier during windows where you tend to run late.
                    </p>
                  </div>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => void window.meetingPulse.resetLearning()}
                  >
                    Reset Learned Data
                  </button>
                </div>
                <div className="grid-2">
                  {(['early-morning', 'late-morning', 'early-afternoon', 'late-afternoon'] as const).map(
                    (slot) => {
                      const stats = learning.timeSlots[slot] ?? {
                        totalEvents: 0,
                        lateCount: 0,
                        missedCount: 0,
                        emaLateSeconds: 0
                      };
                      const latePct =
                        stats.totalEvents > 0
                          ? Math.round(((stats.lateCount + stats.missedCount) / stats.totalEvents) * 100)
                          : 0;
                      return (
                        <div
                          key={slot}
                          style={{
                            padding: 12,
                            borderRadius: 10,
                            background: 'var(--bg-base)',
                            border: '1px solid var(--border)'
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                            <strong style={{ fontSize: 13 }}>{slot.replace('-', ' ')}</strong>
                            <span
                              className={`badge ${
                                latePct >= 45
                                  ? 'badge-risk-high'
                                  : latePct >= 20
                                    ? 'badge-risk-medium'
                                    : 'badge-risk-low'
                              }`}
                            >
                              {latePct}% late
                            </span>
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                            {stats.totalEvents} meetings · avg offset {stats.emaLateSeconds}s
                          </div>
                        </div>
                      );
                    }
                  )}
                </div>
              </div>

              <div className="card">
                <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>
                  Learned Meeting Series &amp; VIP Pins
                </h3>
                {Object.values(learning.series).length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    Join, skip, or pin meetings to train series importance.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {Object.values(learning.series).map((s) => (
                      <div
                        key={s.key}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '10px 12px',
                          background: 'var(--bg-base)',
                          borderRadius: 9,
                          border: '1px solid var(--border)'
                        }}
                      >
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>{s.label}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                            Joined {s.joinedCount} · Skipped {s.skippedCount} · Late {s.lateCount}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            className={`btn btn-sm ${s.pin === 'vip' ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() =>
                              void window.meetingPulse.togglePin(
                                'series',
                                s.key,
                                s.label,
                                s.pin === 'vip' ? null : 'vip'
                              )
                            }
                          >
                            <Star size={12} />
                            VIP
                          </button>
                          <button
                            className={`btn btn-sm ${s.pin === 'muted' ? 'btn-danger' : 'btn-secondary'}`}
                            onClick={() =>
                              void window.meetingPulse.togglePin(
                                'series',
                                s.key,
                                s.label,
                                s.pin === 'muted' ? null : 'muted'
                              )
                            }
                          >
                            <VolumeX size={12} />
                            Mute
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="card">
                <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>Recent Join Log</h3>
                {learning.history.slice(0, 10).map((h) => (
                  <div key={h.id} className="toggle-row" style={{ padding: '8px 0' }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{h.title}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {new Date(h.actionAtIso).toLocaleString()}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="badge badge-normal">{h.action}</span>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {h.offsetSeconds > 0 ? `+${h.offsetSeconds}s` : `${h.offsetSeconds}s`}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'google' && (
            <>
              <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <h3 style={{ fontSize: 16, fontWeight: 700 }}>Connected Google Accounts</h3>
                      <span
                        className={`badge ${googleConnected ? 'badge-risk-low' : 'badge-normal'}`}
                      >
                        {googleAccounts.length > 0
                          ? `${googleAccounts.length} connected`
                          : 'Not connected'}
                      </span>
                    </div>
                    <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      {googleAccounts.length > 0
                        ? 'Add both your work Google Workspace account and personal @gmail.com account, then pick which calendars to monitor for each.'
                        : oauthCredentialSource === 'none'
                          ? 'Add a Google OAuth Desktop Client ID below once, or use a pre-configured build.'
                          : 'Click Add Google Account to authorize read-only access to one or more Google accounts.'}
                    </p>
                  </div>

                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {connectingGoogle ? (
                      <button
                        className="btn btn-secondary"
                        onClick={() => void handleCancelGoogleAuth()}
                      >
                        Cancel Sign-In
                      </button>
                    ) : (
                      <button
                        className="btn btn-primary"
                        onClick={() => void handleConnectGoogle()}
                        disabled={oauthCredentialSource === 'none' && !clientIdDraft.trim()}
                      >
                        {googleAccounts.length > 0 ? '+ Add Google Account' : 'Sign in with Google'}
                      </button>
                    )}

                    {googleAccounts.length > 0 && (
                      <button
                        className="btn btn-ghost"
                        onClick={() => void window.meetingPulse.disconnectGoogle()}
                      >
                        Sign out all
                      </button>
                    )}
                  </div>
                </div>

                {googleStatusMsg && (
                  <p style={{ marginTop: 12, fontSize: 12.5, color: '#93c5fd' }}>{googleStatusMsg}</p>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Active Calendar Source</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      Switch between built-in Demo meetings and your merged live Google Calendars
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      className={`btn btn-sm ${settings.mode === 'demo' ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => void window.meetingPulse.updateSettings({ mode: 'demo' })}
                    >
                      Demo Mode
                    </button>
                    <button
                      className={`btn btn-sm ${settings.mode === 'google' ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => void window.meetingPulse.updateSettings({ mode: 'google' })}
                      disabled={googleAccounts.length === 0}
                      title={googleAccounts.length === 0 ? 'Add at least one Google account first' : undefined}
                    >
                      Google Live ({googleAccounts.length})
                    </button>
                  </div>
                </div>
              </div>

              {googleAccounts.map((account) => {
                const selectedCount = account.selectedCalendarIds.length;
                return (
                  <div key={account.email} className="card">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                        marginBottom: 12,
                        flexWrap: 'wrap'
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <h3 style={{ fontSize: 15, fontWeight: 700 }}>{account.email}</h3>
                          <span
                            className={`badge ${account.error ? 'badge-risk-high' : 'badge-risk-low'}`}
                            title={account.error ?? undefined}
                          >
                            {account.error ? 'Sync error' : 'Synced'}
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                          {selectedCount} of {account.calendars.length} calendars monitored
                          {account.error ? ` · ${account.error}` : ''}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleConnectGoogle()}
                          disabled={connectingGoogle}
                        >
                          Reconnect
                        </button>
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            void window.meetingPulse.removeGoogleAccount(account.email)
                          }
                        >
                          Remove
                        </button>
                      </div>
                    </div>

                    {account.calendars.length === 0 ? (
                      <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                        No calendars loaded yet — click Sync Now to refresh.
                      </p>
                    ) : (
                      account.calendars.map((cal) => {
                        const checked = account.selectedCalendarIds.includes(cal.id);
                        return (
                          <div key={cal.id} className="toggle-row">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <span
                                style={{
                                  width: 10,
                                  height: 10,
                                  borderRadius: '50%',
                                  background: cal.backgroundColor || '#3b82f6',
                                  flexShrink: 0
                                }}
                              />
                              <span style={{ fontSize: 13 }}>{cal.summary}</span>
                              {cal.primary && (
                                <span className="badge badge-normal" style={{ fontSize: 10 }}>
                                  Primary
                                </span>
                              )}
                            </div>
                            <button
                              className={`switch ${checked ? 'on' : ''}`}
                              onClick={() => {
                                const next = checked
                                  ? account.selectedCalendarIds.filter((id) => id !== cal.id)
                                  : [...account.selectedCalendarIds, cal.id];
                                void window.meetingPulse.setAccountCalendars(account.email, next);
                              }}
                            />
                          </div>
                        );
                      })
                    )}
                  </div>
                );
              })}

              <div className="card">
                <details open={oauthCredentialSource === 'none'}>
                  <summary style={{ cursor: 'pointer', fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
                    Advanced / Publisher OAuth Configuration
                    {hasBundledGoogleAuth && ' (Bundled credentials active)'}
                  </summary>

                  <div style={{ marginTop: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                      <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        Override bundled credentials or configure your own Google Cloud Desktop OAuth Client. Tokens are encrypted via Windows DPAPI.
                      </p>
                      <button className="btn btn-secondary btn-sm" onClick={() => void handleImportJson()}>
                        <FolderOpen size={13} />
                        Import client_secret.json
                      </button>
                    </div>

                    <div className="field-group">
                      <label className="field-label">Google OAuth Client ID (optional override)</label>
                      <input
                        className="input"
                        value={clientIdDraft}
                        onChange={(e) => setClientIdDraft(e.target.value)}
                        placeholder={
                          hasBundledGoogleAuth
                            ? 'Using bundled publisher Client ID'
                            : '1234567890-abc....apps.googleusercontent.com'
                        }
                      />
                    </div>

                    <div className="field-group">
                      <label className="field-label">Google OAuth Client Secret (from Desktop App client)</label>
                      <input
                        className="input"
                        type="password"
                        value={clientSecretDraft}
                        onChange={(e) => setClientSecretDraft(e.target.value)}
                        placeholder={hasBundledGoogleAuth ? 'Using bundled publisher secret' : 'GOCSPX-...'}
                      />
                    </div>

                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <button className="btn btn-secondary btn-sm" onClick={handleSaveGoogleCreds}>
                        Save Custom Credentials
                      </button>
                      {(settings.googleClientId || settings.googleClientSecret) && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setClientIdDraft('');
                            setClientSecretDraft('');
                            void window.meetingPulse.updateSettings({
                              googleClientId: '',
                              googleClientSecret: ''
                            });
                            setGoogleStatusMsg('Cleared custom override.');
                          }}
                        >
                          Reset to Bundled Default
                        </button>
                      )}
                    </div>

                    <div style={{ marginTop: 16, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      <strong style={{ color: 'var(--text-primary)' }}>
                        One-Time Publisher Setup (so everyone you share this app with just clicks Sign in with Google):
                      </strong>
                      <ol style={{ paddingLeft: 20, marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <li>Open Google Cloud Console and create (or select) a project.</li>
                        <li>Enable the <strong>Google Calendar API</strong> under APIs &amp; Services → Library.</li>
                        <li>
                          Configure OAuth Consent Screen: pick <strong>Internal</strong> to allow everyone in your Google Workspace organization with zero Google review, or <strong>External</strong> (Testing allows up to 100 listed test users; Publishing allows any Google account after Google verification).
                        </li>
                        <li>Go to Credentials → Create Credentials → <strong>OAuth client ID</strong> → Application type: <strong>Desktop app</strong>.</li>
                        <li>Download the JSON and bundle it into your installer with <code>node scripts/prepare-release.js --client-json path\to\client_secret.json</code> before running <code>npm run dist</code>.</li>
                      </ol>
                    </div>
                  </div>
                </details>
              </div>
            </>
          )}

          {tab === 'mobile' && (
            <div className="grid-2">
              <div className="card">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <Smartphone size={17} color="#93c5fd" />
                  <h3 style={{ fontSize: 15, fontWeight: 700 }}>Mobile Web App (iPhone &amp; Android)</h3>
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 14 }}>
                  Open this URL on your phone and add it to your Home Screen for a live meeting countdown, 1-tap Join, and schedule overview anywhere.
                </p>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 16,
                    padding: 14,
                    borderRadius: 12,
                    background: 'var(--bg-base)',
                    border: '1px solid var(--border)',
                    marginBottom: 14
                  }}
                >
                  {mobileAppQr && (
                    <img
                      src={mobileAppQr}
                      alt="Mobile App QR Code"
                      style={{ width: 128, height: 128, borderRadius: 8, flexShrink: 0 }}
                    />
                  )}
                  <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#93c5fd', wordBreak: 'break-all' }}>
                      {mobileAppUrl}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                      <strong>iPhone (Safari):</strong> Tap Share → <em>Add to Home Screen</em>
                      <br />
                      <strong>Android (Chrome):</strong> Tap Menu → <em>Install app</em>
                    </div>
                  </div>
                </div>
              </div>

              <div className="card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Bell size={17} color="#6ee7b7" />
                    <h3 style={{ fontSize: 15, fontWeight: 700 }}>Instant Phone Push Alerts (ntfy)</h3>
                  </div>
                  <button
                    className={`switch ${mobilePush.enabled ? 'on' : ''}`}
                    onClick={() =>
                      void window.meetingPulse.updateSettings({
                        mobilePush: { ...mobilePush, enabled: !mobilePush.enabled }
                      })
                    }
                  />
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
                  When your laptop detects you&apos;re away or a critical meeting is starting, it pushes an instant notification with a 1-tap <strong>Join Meeting</strong> button to your phone via the free open-source <strong>ntfy</strong> app (iOS &amp; Android).
                </p>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 16,
                    padding: 14,
                    borderRadius: 12,
                    background: 'var(--bg-base)',
                    border: '1px solid var(--border)',
                    marginBottom: 14
                  }}
                >
                  {ntfyQr && (
                    <img
                      src={ntfyQr}
                      alt="ntfy Topic QR Code"
                      style={{ width: 128, height: 128, borderRadius: 8, flexShrink: 0 }}
                    />
                  )}
                  <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      1. Install <strong>ntfy</strong> on iOS App Store / Google Play
                      <br />
                      2. Tap <strong>+</strong> and scan this QR code (or enter topic):
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <code
                        style={{
                          fontSize: 12,
                          padding: '4px 8px',
                          borderRadius: 6,
                          background: 'var(--bg-elevated)',
                          border: '1px solid var(--border)',
                          color: '#f8fafc',
                          flex: 1,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                      >
                        {mobilePush.topic}
                      </code>
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => void window.meetingPulse.regenerateMobileTopic()}
                        title="Generate a new private topic"
                      >
                        <RefreshCw size={12} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="field-group">
                  <label className="field-label">When to Ping Your Phone</label>
                  <select
                    className="input"
                    value={mobilePush.mode}
                    onChange={(e) =>
                      void window.meetingPulse.updateSettings({
                        mobilePush: { ...mobilePush, mode: e.target.value as MobilePushMode }
                      })
                    }
                  >
                    <option value="away-or-high-risk">
                      When away from laptop, high miss-risk, VIP, or 1m takeover (Recommended)
                    </option>
                    <option value="always">Always on every heads-up &amp; takeover</option>
                    <option value="takeover-only">Only at 1-minute takeover</option>
                  </select>
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Send Twice-Daily Briefings to Phone</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Morning &amp; afternoon schedule summary push
                    </div>
                  </div>
                  <button
                    className={`switch ${mobilePush.sendBriefings ? 'on' : ''}`}
                    onClick={() =>
                      void window.meetingPulse.updateSettings({
                        mobilePush: { ...mobilePush, sendBriefings: !mobilePush.sendBriefings }
                      })
                    }
                  />
                </div>

                <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12 }}>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={sendingTestPush}
                    onClick={async () => {
                      setSendingTestPush(true);
                      setMobilePushMsg('Sending test push to ntfy...');
                      const res = await window.meetingPulse.sendTestMobilePush();
                      setSendingTestPush(false);
                      setMobilePushMsg(
                        res.ok
                          ? 'Sent! Check your phone notification.'
                          : `Push error: ${res.error}`
                      );
                    }}
                  >
                    <Bell size={13} />
                    {sendingTestPush ? 'Sending...' : 'Send Test Phone Alert'}
                  </button>
                  {mobilePushMsg && (
                    <span style={{ fontSize: 12, color: '#93c5fd' }}>{mobilePushMsg}</span>
                  )}
                </div>

                <details style={{ marginTop: 14, fontSize: 12, color: 'var(--text-secondary)' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                    Custom ntfy Server / Auth Token (Optional)
                  </summary>
                  <div style={{ marginTop: 10 }}>
                    <div className="field-group">
                      <label className="field-label">ntfy Server URL</label>
                      <input
                        className="input"
                        value={mobilePush.serverUrl}
                        onChange={(e) =>
                          void window.meetingPulse.updateSettings({
                            mobilePush: { ...mobilePush, serverUrl: e.target.value }
                          })
                        }
                        placeholder="https://ntfy.sh"
                      />
                    </div>
                    <div className="field-group" style={{ marginBottom: 0 }}>
                      <label className="field-label">Access Token (if private server)</label>
                      <input
                        className="input"
                        type="password"
                        value={mobilePush.authToken}
                        onChange={(e) =>
                          void window.meetingPulse.updateSettings({
                            mobilePush: { ...mobilePush, authToken: e.target.value }
                          })
                        }
                        placeholder="tk_..."
                      />
                    </div>
                  </div>
                </details>
              </div>
            </div>
          )}

          {tab === 'settings' && (
            <div className="grid-2">
              <div className="card">
                <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>Alert Timing &amp; Escalation</h3>

                <div className="field-group">
                  <label className="field-label">
                    Standard Heads-Up Banner ({settings.headsUpMinutes} min before)
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    value={settings.headsUpMinutes}
                    onChange={(e) =>
                      void window.meetingPulse.updateSettings({
                        headsUpMinutes: Number(e.target.value)
                      })
                    }
                  />
                </div>

                <div className="field-group">
                  <label className="field-label">
                    Screen Takeover Popup ({settings.takeoverMinutes} min before)
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    value={settings.takeoverMinutes}
                    onChange={(e) =>
                      void window.meetingPulse.updateSettings({
                        takeoverMinutes: Number(e.target.value)
                      })
                    }
                  />
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Adaptive Early Escalation</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Alert 2-3m earlier when miss risk is high
                    </div>
                  </div>
                  <button
                    className={`switch ${settings.adaptiveEscalation ? 'on' : ''}`}
                    onClick={() =>
                      void window.meetingPulse.updateSettings({
                        adaptiveEscalation: !settings.adaptiveEscalation
                      })
                    }
                  />
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Top-Edge Countdown Mini-Bar</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Show compact pill {settings.miniBarWindowMinutes}m before start
                    </div>
                  </div>
                  <button
                    className={`switch ${settings.showMiniBar ? 'on' : ''}`}
                    onClick={() =>
                      void window.meetingPulse.updateSettings({
                        showMiniBar: !settings.showMiniBar
                      })
                    }
                  />
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Alert Sound Chime</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Play soft chime on heads-up &amp; takeover
                    </div>
                  </div>
                  <button
                    className={`switch ${settings.soundEnabled ? 'on' : ''}`}
                    onClick={() =>
                      void window.meetingPulse.updateSettings({
                        soundEnabled: !settings.soundEnabled
                      })
                    }
                  />
                </div>
              </div>

              <div className="card">
                <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>
                  Daily Briefings &amp; Local Sensing
                </h3>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Morning Briefing</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Daily summary popup
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      type="time"
                      className="input"
                      style={{ padding: '4px 8px' }}
                      value={settings.morningBriefingTime}
                      onChange={(e) =>
                        void window.meetingPulse.updateSettings({
                          morningBriefingTime: e.target.value
                        })
                      }
                    />
                    <button
                      className={`switch ${settings.morningBriefingEnabled ? 'on' : ''}`}
                      onClick={() =>
                        void window.meetingPulse.updateSettings({
                          morningBriefingEnabled: !settings.morningBriefingEnabled
                        })
                      }
                    />
                  </div>
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Afternoon Check-In</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Second daily overview
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      type="time"
                      className="input"
                      style={{ padding: '4px 8px' }}
                      value={settings.afternoonBriefingTime}
                      onChange={(e) =>
                        void window.meetingPulse.updateSettings({
                          afternoonBriefingTime: e.target.value
                        })
                      }
                    />
                    <button
                      className={`switch ${settings.afternoonBriefingEnabled ? 'on' : ''}`}
                      onClick={() =>
                        void window.meetingPulse.updateSettings({
                          afternoonBriefingEnabled: !settings.afternoonBriefingEnabled
                        })
                      }
                    />
                  </div>
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Local Focus &amp; Call Sensing</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Checks foreground app locally (never stored) to detect deep focus or active calls
                    </div>
                  </div>
                  <button
                    className={`switch ${settings.activitySensingEnabled ? 'on' : ''}`}
                    onClick={() =>
                      void window.meetingPulse.updateSettings({
                        activitySensingEnabled: !settings.activitySensingEnabled
                      })
                    }
                  />
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Launch on Windows Startup</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Start minimized in system tray
                    </div>
                  </div>
                  <button
                    className={`switch ${settings.autoLaunch ? 'on' : ''}`}
                    onClick={() =>
                      void window.meetingPulse.updateSettings({
                        autoLaunch: !settings.autoLaunch
                      })
                    }
                  />
                </div>
              </div>

              <div className="card" style={{ gridColumn: '1 / -1' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 16,
                    flexWrap: 'wrap'
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <h3 style={{ fontSize: 15, fontWeight: 700 }}>App Updates</h3>
                      <span className="badge badge-normal">v{updateState.currentVersion}</span>
                      {updateState.status === 'downloaded' && (
                        <span className="badge badge-risk-low">
                          v{updateState.availableVersion} Ready
                        </span>
                      )}
                    </div>
                    <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      {updateState.message ||
                        'Checks GitHub Releases automatically on launch and every 4 hours.'}
                    </p>
                  </div>

                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {updateState.status === 'downloaded' ? (
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => void window.meetingPulse.installUpdate()}
                      >
                        <Download size={13} />
                        Restart &amp; Install v{updateState.availableVersion}
                      </button>
                    ) : (
                      <button
                        className="btn btn-secondary btn-sm"
                        disabled={
                          updateState.status === 'checking' ||
                          updateState.status === 'downloading'
                        }
                        onClick={() => void window.meetingPulse.checkForUpdates()}
                      >
                        <RefreshCw size={13} />
                        {updateState.status === 'checking'
                          ? 'Checking...'
                          : updateState.status === 'downloading'
                            ? `Downloading ${updateState.downloadPercent ?? 0}%`
                            : 'Check for Updates'}
                      </button>
                    )}
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => void window.meetingPulse.openReleasesPage()}
                    >
                      GitHub Releases
                      <ExternalLink size={12} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function MeetingRow({
  meeting,
  nowMs,
  expanded,
  onToggleExpand,
  onTogglePin
}: {
  meeting: EnrichedMeeting;
  nowMs: number;
  expanded: boolean;
  onToggleExpand: () => void;
  onTogglePin: (pin: 'vip' | 'muted') => void;
}) {
  const countdown = formatCountdown(meeting.startIso, nowMs);
  const isMuted = meeting.importance.pinned === 'muted';
  const isDone = meeting.status === 'ended' || meeting.userAction === 'joined' || meeting.userAction === 'already-in';

  return (
    <div className={`meeting-row ${meeting.userAction === 'skipped' || isMuted ? 'is-skipped' : ''}`}>
      <div className="meeting-row-top">
        <div style={{ minWidth: 0, flex: 1, cursor: 'pointer' }} onClick={onToggleExpand}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: '#93c5fd' }}>
              {formatTimeRange(meeting.startIso, meeting.endIso)}
            </span>
            {isMuted ? (
              <span className="badge badge-low">
                <VolumeX size={10} />
                Muted
              </span>
            ) : (
              <>
                <span className={`badge badge-${meeting.importance.tier}`}>
                  {meeting.importance.tier === 'vip' && <Star size={10} />}
                  Imp {meeting.importance.score}
                </span>
                <span className={`badge badge-risk-${meeting.missRisk.level}`}>
                  Risk {meeting.missRisk.score}
                </span>
              </>
            )}
            {meeting.calendarName && (
              <span
                className="badge badge-normal"
                style={{ fontSize: 10.5 }}
                title={meeting.accountEmail}
              >
                {meeting.calendarColor && (
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: meeting.calendarColor
                    }}
                  />
                )}
                {meeting.calendarName}
              </span>
            )}
            {meeting.userAction && (
              <span className="badge badge-risk-low">
                <CheckCircle2 size={10} />
                {meeting.userAction}
              </span>
            )}
          </div>
          <div style={{ fontSize: 14.5, fontWeight: 600 }}>{meeting.title}</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
            {meeting.status === 'ended'
              ? 'Ended'
              : meeting.status === 'live'
                ? `Live (${countdown.label})`
                : `Starts ${countdown.label}`}
            {meeting.attendees.length > 0 ? ` · ${meeting.attendees.length} participants` : ''}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            className={`btn btn-sm ${meeting.importance.pinned === 'vip' ? 'btn-primary' : 'btn-ghost'}`}
            title={meeting.importance.pinned === 'vip' ? 'Remove VIP pin' : 'Pin series as VIP'}
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin('vip');
            }}
          >
            <Star size={13} />
          </button>
          <button
            className={`btn btn-sm ${meeting.importance.pinned === 'muted' ? 'btn-danger' : 'btn-ghost'}`}
            title={meeting.importance.pinned === 'muted' ? 'Unmute series' : 'Mute series (suppress all alerts)'}
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin('muted');
            }}
          >
            <VolumeX size={13} />
          </button>
          {!isDone && meeting.userAction !== 'skipped' && (
            <button
              className="btn btn-ghost btn-sm"
              title="Skip meeting"
              onClick={(e) => {
                e.stopPropagation();
                void window.meetingPulse.skipMeeting(meeting.id);
              }}
            >
              <SkipForward size={13} />
            </button>
          )}
          {meeting.meetingLink && (
            <button
              className="btn btn-secondary btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                void window.meetingPulse.joinMeeting(meeting.id);
              }}
            >
              Join
              <ExternalLink size={12} />
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div
          style={{
            paddingTop: 8,
            borderTop: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6
          }}
        >
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Clock size={12} />
            Alerts scheduled at {meeting.missRisk.effectiveHeadsUpMin}m heads-up /{' '}
            {meeting.missRisk.effectiveTakeoverMin}m takeover
          </div>
          <div className="reason-chips">
            {[...meeting.importance.reasons, ...meeting.missRisk.reasons].map((r) => (
              <span key={r} className="reason-chip">
                {r}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
