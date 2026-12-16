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
  MapPin,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  SkipForward,
  Smartphone,
  Sparkles,
  Star,
  VolumeX,
  Zap
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { AppSnapshot, EnrichedMeeting } from '../../shared/types';
import { MobileCompanionTab } from '../components/MobileCompanionTab';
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

function formatTierLabel(tier: EnrichedMeeting['importance']['tier']): string {
  if (tier === 'vip') return 'VIP';
  if (tier === 'high') return 'High';
  if (tier === 'normal') return 'Normal';
  return 'Low';
}

function formatRiskLabel(level: EnrichedMeeting['missRisk']['level']): string {
  if (level === 'high') return 'High late risk';
  if (level === 'medium') return 'Med late risk';
  return 'Low late risk';
}

function formatActivityCategory(cat: AppSnapshot['activity']['category']): string {
  if (cat === 'deep-focus') return 'Deep Focus';
  if (cat === 'active-call') return 'In a Call';
  if (cat === 'browser') return 'Browsing';
  if (cat === 'idle') return 'Away';
  return 'Active';
}

function formatActionLabel(act: string): string {
  if (act === 'joined') return 'Joined';
  if (act === 'already-in') return 'In Call';
  if (act === 'skipped') return 'Skipped';
  return 'Missed';
}

function formatSlotLabel(slot: string): string {
  if (slot === 'early-morning') return 'Early Morning';
  if (slot === 'late-morning') return 'Late Morning';
  if (slot === 'early-afternoon') return 'Early Afternoon';
  return 'Late Afternoon';
}

function formatAvgLate(sec: number): string {
  if (sec > 0) return `avg +${sec}s late`;
  if (sec < 0) return `avg ${Math.abs(sec)}s early`;
  return 'avg on time';
}

export function DashboardView({ snapshot }: Props) {
  const [tab, setTab] = useState<Tab>('today');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [clientIdDraft, setClientIdDraft] = useState(snapshot.settings.googleClientId);
  const [clientSecretDraft, setClientSecretDraft] = useState(snapshot.settings.googleClientSecret);
  const [googleStatusMsg, setGoogleStatusMsg] = useState<string | null>(null);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [posResetMsg, setPosResetMsg] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setClientIdDraft(snapshot.settings.googleClientId);
    setClientSecretDraft(snapshot.settings.googleClientSecret);
  }, [snapshot.settings.googleClientId, snapshot.settings.googleClientSecret]);

  useEffect(() => {
    return window.meetingPulse.onNavigateTab((nextTab) => {
      if (
        nextTab === 'today' ||
        nextTab === 'learning' ||
        nextTab === 'google' ||
        nextTab === 'mobile' ||
        nextTab === 'settings'
      ) {
        setTab(nextTab);
      }
    });
  }, []);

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
    updateState
  } = snapshot;

  const isPaused = Boolean(settings.pausedUntil && settings.pausedUntil > nowMs);
  const nextMeeting = getNextActionableMeeting(meetings);
  const todayMeetings = meetings.filter((m) => isToday(m.startIso, nowMs));
  const activeTodayMeetings = todayMeetings.filter((m) => m.status !== 'ended');
  const endedTodayMeetings = todayMeetings.filter((m) => m.status === 'ended');
  const upcomingLater = meetings.filter((m) => !isToday(m.startIso, nowMs));
  const heroLocation =
    nextMeeting?.location?.trim() && !/^https?:\/\//i.test(nextMeeting.location.trim())
      ? nextMeeting.location.trim()
      : undefined;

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

  const handleConnectGoogle = async (loginHint?: string) => {
    setConnectingGoogle(true);
    setGoogleStatusMsg('Opening your browser to sign in with Google...');
    if (clientIdDraft.trim() || clientSecretDraft.trim()) {
      await window.meetingPulse.updateSettings({
        googleClientId: clientIdDraft.trim(),
        googleClientSecret: clientSecretDraft.trim()
      });
    }
    const res = await window.meetingPulse.connectGoogle(loginHint);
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
            <span>Smart Meeting Alerts</span>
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
            My Patterns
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
            <span style={{ flex: 1 }}>Phone Alerts</span>
            {settings.mobilePush.enabled && (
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
                Status: <strong>{formatActivityCategory(activity.category)}</strong>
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
              {tab === 'today' && "Today's Schedule"}
              {tab === 'learning' && 'Your Punctuality & Patterns'}
              {tab === 'google' && 'Google Calendars'}
              {tab === 'mobile' && 'Phone Alerts (iPhone & Android)'}
              {tab === 'settings' && 'Alert & App Settings'}
            </h2>
            {tab === 'today' && settings.mode === 'demo' && (
              <span className="badge badge-high" title="Sample schedule shown until you connect Google Calendar">
                Sample Data (Demo)
              </span>
            )}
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
              Preview Reminder
            </button>
            <button
              className="btn btn-danger btn-sm"
              onClick={() => void window.meetingPulse.triggerTestAlert('takeover')}
            >
              <ShieldAlert size={13} />
              Preview Full Alert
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
          {isPaused && settings.pausedUntil && (
            <div
              className="card"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 14,
                background: 'rgba(245, 158, 11, 0.12)',
                borderColor: 'rgba(245, 158, 11, 0.4)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <BellOff size={17} color="#fcd34d" />
                <span style={{ fontSize: 13 }}>
                  <strong>Alerts paused</strong> until{' '}
                  {new Date(settings.pausedUntil).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit'
                  })}
                </span>
              </div>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => void window.meetingPulse.pauseAlerts(null)}
              >
                Resume Now
              </button>
            </div>
          )}

          {syncStatus.error && (
            <div
              className="card"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 14,
                background: 'rgba(244, 63, 94, 0.12)',
                borderColor: 'rgba(244, 63, 94, 0.42)'
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: '#fda4af' }}>
                  Calendar Sync Issue
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', wordBreak: 'break-word' }}>
                  {syncStatus.error}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                <button
                  className="btn btn-secondary btn-sm"
                  disabled={syncStatus.syncing}
                  onClick={() => void window.meetingPulse.syncNow()}
                >
                  Retry Sync
                </button>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => setTab('google')}
                >
                  Google Accounts
                </button>
              </div>
            </div>
          )}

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
                        : 'Explore in Demo Mode'}
                    </h3>
                    <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      {hasBundledGoogleAuth
                        ? 'Sign in with your Google account in one click so MeetingPulse can learn your schedule and alert you before meetings.'
                        : 'Test alerts right now with sample meetings, or connect your Google account in the Google Accounts tab.'}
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
                        {formatTierLabel(nextMeeting.importance.tier)} · {nextMeeting.importance.score}
                      </span>
                      <span className={`badge badge-risk-${nextMeeting.missRisk.level}`}>
                        {formatRiskLabel(nextMeeting.missRisk.level)}
                      </span>
                    </div>
                    <h3 style={{ fontSize: 21, fontWeight: 700 }}>{nextMeeting.title}</h3>
                    <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                      {formatTimeRange(nextMeeting.startIso, nextMeeting.endIso)}
                      {nextMeeting.calendarName ? ` · ${nextMeeting.calendarName}` : ''}
                      {nextMeeting.accountEmail && googleAccounts.length > 1
                        ? ` (${nextMeeting.accountEmail})`
                        : ''}
                      {heroLocation ? ` · ${heroLocation}` : ''}
                      {' · '}Reminder{' '}
                      <strong>{nextMeeting.missRisk.effectiveHeadsUpMin}m</strong> before · Full alert{' '}
                      <strong>{nextMeeting.missRisk.effectiveTakeoverMin}m</strong> before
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
                      {(nextMeeting.meetingLink || nextMeeting.htmlLink) && (
                        <button
                          className="btn btn-primary"
                          onClick={() => void window.meetingPulse.joinMeeting(nextMeeting.id)}
                        >
                          {nextMeeting.meetingLink
                            ? `Join ${formatProviderName(nextMeeting.meetingLink.provider)}`
                            : 'Open Event'}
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
                  Remaining Today ({activeTodayMeetings.length})
                </h3>
                <div className="meeting-list">
                  {activeTodayMeetings.length === 0 ? (
                    <div className="card" style={{ padding: 18, fontSize: 13, color: 'var(--text-secondary)' }}>
                      All of today&apos;s meetings have ended.
                    </div>
                  ) : (
                    activeTodayMeetings.map((m) => (
                      <MeetingRow
                        key={m.id}
                        meeting={m}
                        nowMs={nowMs}
                        expanded={expandedId === m.id}
                        onToggleExpand={() => setExpandedId(expandedId === m.id ? null : m.id)}
                        onTogglePin={(pin) => handleTogglePin(m, pin)}
                      />
                    ))
                  )}
                </div>

                {endedTodayMeetings.length > 0 && (
                  <details style={{ marginTop: 12 }}>
                    <summary
                      style={{
                        cursor: 'pointer',
                        fontSize: 13,
                        fontWeight: 600,
                        color: 'var(--text-muted)',
                        marginBottom: 8
                      }}
                    >
                      Earlier Today ({endedTodayMeetings.length} ended)
                    </summary>
                    <div className="meeting-list">
                      {endedTodayMeetings.map((m) => (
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
                  </details>
                )}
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
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Average Arrival</div>
                  <div className="kpi-value">
                    {avgOffset > 0 ? `+${avgOffset}s late` : `${Math.abs(avgOffset)}s early`}
                  </div>
                </div>
                <div className="card">
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Meetings Tracked</div>
                  <div className="kpi-value">{learning.history.length}</div>
                </div>
              </div>

              <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                  <div>
                    <h3 style={{ fontSize: 15, fontWeight: 700 }}>When You Tend to Run Late</h3>
                    <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      MeetingPulse shifts reminders earlier during times of day when you&apos;re usually busy or running late.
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
                            <strong style={{ fontSize: 13 }}>{formatSlotLabel(slot)}</strong>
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
                            {stats.totalEvents} meetings · {formatAvgLate(stats.emaLateSeconds)}
                          </div>
                        </div>
                      );
                    }
                  )}
                </div>
              </div>

              <div className="card">
                <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>
                  VIP &amp; Muted Meetings
                </h3>
                {Object.values(learning.series).length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    Join, skip, or star meetings to customize your alert priorities.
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
                <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>Recent Activity</h3>
                {learning.history.slice(0, 10).map((h) => (
                  <div key={h.id} className="toggle-row" style={{ padding: '8px 0' }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{h.title}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {new Date(h.actionAtIso).toLocaleString()}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="badge badge-normal">{formatActionLabel(h.action)}</span>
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
                        ? 'Connect your work and personal Google accounts (read-only access — we never edit your calendar).'
                        : oauthCredentialSource === 'none'
                          ? 'Sign-in credentials need a one-time setup below before connecting Google Calendar.'
                          : 'Click Sign in with Google for read-only access to one or more Google accounts.'}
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
                          onClick={() => void handleConnectGoogle(account.email)}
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
                              type="button"
                              role="switch"
                              aria-checked={checked}
                              aria-label={`Monitor ${cal.summary}`}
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
                    Developer / Custom Google API Setup (Optional)
                    {hasBundledGoogleAuth && ' (Built-in sign-in active)'}
                  </summary>

                  <div style={{ marginTop: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                      <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        Only needed if you are self-hosting or using your own Google Cloud project. Sign-in tokens stay encrypted on your PC.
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

          {tab === 'mobile' && <MobileCompanionTab snapshot={snapshot} />}

          {tab === 'settings' && (
            <div className="grid-2">
              <div className="card">
                <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>Alert Timing</h3>

                <div className="field-group">
                  <label className="field-label">
                    Early Reminder Banner ({settings.headsUpMinutes} min before)
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    value={settings.headsUpMinutes}
                    onChange={(e) => {
                      const nextHeadsUp = Number(e.target.value);
                      void window.meetingPulse.updateSettings({
                        headsUpMinutes: nextHeadsUp,
                        ...(settings.takeoverMinutes >= nextHeadsUp
                          ? { takeoverMinutes: Math.max(0, nextHeadsUp - 1) }
                          : {})
                      });
                    }}
                  />
                </div>

                <div className="field-group">
                  <label className="field-label">
                    Full-Screen Alert ({settings.takeoverMinutes} min before)
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, Math.min(5, settings.headsUpMinutes - 1))}
                    value={Math.min(settings.takeoverMinutes, Math.max(0, settings.headsUpMinutes - 1))}
                    onChange={(e) =>
                      void window.meetingPulse.updateSettings({
                        takeoverMinutes: Number(e.target.value)
                      })
                    }
                  />
                </div>

                {settings.showMiniBar && (
                  <div className="field-group">
                    <label className="field-label">
                      Top-Edge Mini-Bar Window ({settings.miniBarWindowMinutes} min before start)
                    </label>
                    <input
                      type="range"
                      min={5}
                      max={30}
                      value={settings.miniBarWindowMinutes}
                      onChange={(e) =>
                        void window.meetingPulse.updateSettings({
                          miniBarWindowMinutes: Number(e.target.value)
                        })
                      }
                    />
                  </div>
                )}

                <div className="toggle-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Smart Early Reminders</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Alert 2–3 minutes earlier when you&apos;re likely to run late
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.adaptiveEscalation}
                    aria-label="Toggle Smart Early Reminders"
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
                    type="button"
                    role="switch"
                    aria-checked={settings.showMiniBar}
                    aria-label="Toggle Countdown Mini-Bar"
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
                      Play soft chime on reminders and alerts
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.soundEnabled}
                    aria-label="Toggle Alert Sound Chime"
                    className={`switch ${settings.soundEnabled ? 'on' : ''}`}
                    onClick={() =>
                      void window.meetingPulse.updateSettings({
                        soundEnabled: !settings.soundEnabled
                      })
                    }
                  />
                </div>

                <div className="toggle-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Floating Alert Positions</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Return the countdown pill &amp; reminder card to their default corners
                    </div>
                  </div>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={async () => {
                      await window.meetingPulse.resetWindowPositions();
                      setPosResetMsg(true);
                      setTimeout(() => setPosResetMsg(false), 2500);
                    }}
                  >
                    {posResetMsg ? 'Positions Reset!' : 'Reset Positions'}
                  </button>
                </div>
              </div>

              <div className="card">
                <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>
                  Daily Overviews &amp; Smart Sensing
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
                      type="button"
                      role="switch"
                      aria-checked={settings.morningBriefingEnabled}
                      aria-label="Toggle Morning Briefing"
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
                      type="button"
                      role="switch"
                      aria-checked={settings.afternoonBriefingEnabled}
                      aria-label="Toggle Afternoon Check-In"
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
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Smart Focus &amp; Call Detection</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      Notices when you&apos;re in focus work or already on a call (checked locally, never saved)
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.activitySensingEnabled}
                    aria-label="Toggle Smart Focus and Call Detection"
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
                      {updateState.isStoreManaged
                        ? 'Managed in Windows Settings → Apps → Startup'
                        : 'Start minimized in system tray'}
                    </div>
                  </div>
                  {updateState.isStoreManaged ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void window.meetingPulse.openWindowsStartupSettings()}
                    >
                      Open Startup Settings
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.autoLaunch}
                      aria-label="Toggle Launch on Windows Startup"
                      className={`switch ${settings.autoLaunch ? 'on' : ''}`}
                      onClick={() =>
                        void window.meetingPulse.updateSettings({
                          autoLaunch: !settings.autoLaunch
                        })
                      }
                    />
                  )}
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
                      {updateState.isStoreManaged && (
                        <span className="badge badge-normal">Microsoft Store</span>
                      )}
                      {!updateState.isStoreManaged && updateState.status === 'downloaded' && (
                        <span className="badge badge-risk-low">
                          v{updateState.availableVersion} Ready
                        </span>
                      )}
                    </div>
                    <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      {updateState.message ||
                        'Automatically checks for new versions on startup and every 4 hours.'}
                    </p>
                  </div>

                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {!updateState.isStoreManaged && (
                      updateState.status === 'downloaded' ? (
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
                      )
                    )}
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => void window.meetingPulse.openReleasesPage()}
                    >
                      Release Notes
                      <ExternalLink size={12} />
                    </button>
                  </div>
                </div>
                <div
                  style={{
                    marginTop: 12,
                    paddingTop: 10,
                    borderTop: '1px solid var(--border)',
                    display: 'flex',
                    gap: 14,
                    flexWrap: 'wrap',
                    fontSize: 12
                  }}
                >
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '2px 6px', fontSize: 12 }}
                    onClick={() => void window.meetingPulse.openExternalUrl('https://meeting-pulse-app.web.app/privacy')}
                  >
                    Privacy Policy
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '2px 6px', fontSize: 12 }}
                    onClick={() => void window.meetingPulse.openExternalUrl('https://meeting-pulse-app.web.app/terms')}
                  >
                    Terms of Service
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '2px 6px', fontSize: 12 }}
                    onClick={() => void window.meetingPulse.openExternalUrl('https://meeting-pulse-app.web.app/support')}
                  >
                    Support &amp; FAQ
                  </button>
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
  const displayLocation =
    meeting.location?.trim() && !/^https?:\/\//i.test(meeting.location.trim())
      ? meeting.location.trim()
      : undefined;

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
                  {formatTierLabel(meeting.importance.tier)} · {meeting.importance.score}
                </span>
                <span className={`badge badge-risk-${meeting.missRisk.level}`}>
                  {formatRiskLabel(meeting.missRisk.level)}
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
                {formatActionLabel(meeting.userAction)}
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
            {displayLocation && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 8 }}>
                <MapPin size={11} />
                {displayLocation}
              </span>
            )}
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
          {meeting.userAction && (
            <button
              className="btn btn-ghost btn-sm"
              title={`Undo ${meeting.userAction} (restore alerts)`}
              onClick={(e) => {
                e.stopPropagation();
                void window.meetingPulse.clearMeetingAction(meeting.id);
              }}
            >
              <RotateCcw size={13} />
            </button>
          )}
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
          {(meeting.meetingLink || meeting.htmlLink) && (
            <button
              className="btn btn-secondary btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                void window.meetingPulse.joinMeeting(meeting.id);
              }}
            >
              {meeting.meetingLink ? 'Join' : 'Open'}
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
            Alerts scheduled {meeting.missRisk.effectiveHeadsUpMin}m before (reminder) &amp;{' '}
            {meeting.missRisk.effectiveTakeoverMin}m before (full alert)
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
