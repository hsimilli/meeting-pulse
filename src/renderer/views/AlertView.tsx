import {
  AlertTriangle,
  Check,
  Clock,
  ExternalLink,
  SkipForward,
  Sparkles,
  Users
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AppSnapshot } from '../../shared/types';
import { playAlertChime } from '../sound';
import { formatCountdown, formatProviderName, formatTimeRange } from '../utils';

interface Props {
  snapshot: AppSnapshot;
}

export function AlertView({ snapshot }: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [keyboardArmed, setKeyboardArmed] = useState(true);
  const lastSoundKey = useRef<string>('');
  const alert = snapshot.activeAlert;

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!alert || alert.stage !== 'takeover') {
      setKeyboardArmed(true);
      return;
    }
    setKeyboardArmed(false);
    const armTimer = setTimeout(() => setKeyboardArmed(true), 1500);
    return () => clearTimeout(armTimer);
  }, [alert?.meeting.id, alert?.stage, alert?.triggeredAt]);

  useEffect(() => {
    if (!alert) return;
    const key = `${alert.meeting.id}:${alert.stage}:${alert.triggeredAt}`;
    if (key !== lastSoundKey.current && snapshot.settings.soundEnabled) {
      lastSoundKey.current = key;
      playAlertChime(alert.stage);
    }
  }, [alert, snapshot.settings.soundEnabled]);

  useEffect(() => {
    if (!alert) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (alert.stage === 'takeover' && !keyboardArmed) {
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        void window.meetingPulse.joinMeeting(alert.meeting.id);
      } else if (e.key.toLowerCase() === 's' || e.key === 'Escape') {
        e.preventDefault();
        void window.meetingPulse.snoozeMeeting(alert.meeting.id, 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [alert, keyboardArmed]);

  if (!alert) return null;

  const { meeting, stage, isTest } = alert;
  const countdown = formatCountdown(meeting.startIso, nowMs);
  const attendeePreview = meeting.attendees
    .filter((a) => !a.self)
    .slice(0, 4)
    .map((a) => a.displayName || a.email.split('@')[0])
    .join(', ');
  const displayLocation =
    meeting.location?.trim() && !/^https?:\/\//i.test(meeting.location.trim())
      ? meeting.location.trim()
      : undefined;
  const hasJoinLink = Boolean(meeting.meetingLink?.url);
  const hasAnyLink = Boolean(meeting.meetingLink?.url || meeting.htmlLink);

  if (stage === 'heads-up') {
    return (
      <div className="heads-up-card">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="badge badge-risk-medium">
                <Clock size={11} />
                {isTest ? 'Preview Reminder' : 'Starting Soon'}
              </span>
              <span className={`badge badge-${meeting.importance.tier}`}>
                {meeting.importance.tier.toUpperCase()} · {meeting.importance.score}
              </span>
            </div>
            <span style={{ fontSize: 15, fontWeight: 800, color: '#fcd34d', fontVariantNumeric: 'tabular-nums' }}>
              {countdown.label}
            </span>
          </div>

          <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, lineHeight: 1.25 }}>
            {meeting.title}
          </h3>
          <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
            {formatTimeRange(meeting.startIso, meeting.endIso)}
            {displayLocation ? ` · ${displayLocation}` : ''}
            {attendeePreview ? ` · with ${attendeePreview}` : ''}
          </p>

          <div className="reason-chips">
            {meeting.missRisk.reasons.slice(0, 2).map((r) => (
              <span key={r} className="reason-chip">
                {r}
              </span>
            ))}
          </div>
        </div>

        <div className="no-drag" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <button
            className="btn btn-primary btn-sm"
            style={{ flex: 1 }}
            onClick={() =>
              void (hasAnyLink
                ? window.meetingPulse.joinMeeting(meeting.id)
                : window.meetingPulse.markAlreadyIn(meeting.id))
            }
          >
            {hasJoinLink
              ? `Join ${formatProviderName(meeting.meetingLink?.provider)}`
              : hasAnyLink
                ? 'Open Event'
                : 'On My Way'}
            <ExternalLink size={13} />
          </button>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => void window.meetingPulse.snoozeMeeting(meeting.id, 1)}
          >
            1m
          </button>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => void window.meetingPulse.snoozeMeeting(meeting.id, 2)}
            title="Snooze 2 minutes"
          >
            2m
          </button>
          <button
            className="btn btn-ghost btn-sm"
            title="Skip this meeting"
            onClick={() => void window.meetingPulse.skipMeeting(meeting.id)}
          >
            Skip
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="takeover-backdrop">
      <div className="takeover-modal">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="badge badge-risk-high">
              <AlertTriangle size={12} />
              {isTest ? 'PREVIEW FULL ALERT' : 'MEETING STARTING'}
            </span>
            <span className={`badge badge-${meeting.importance.tier}`}>
              <Sparkles size={11} />
              Priority {meeting.importance.score}
            </span>
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {keyboardArmed ? 'Enter: Join · Esc: Snooze 1m' : 'Shortcuts ready in a moment…'}
          </span>
        </div>

        <div>
          <div
            style={{
              fontSize: 40,
              fontWeight: 800,
              lineHeight: 1.05,
              fontVariantNumeric: 'tabular-nums',
              color: countdown.isLate ? '#fda4af' : '#f8fafc',
              marginBottom: 8
            }}
          >
            {countdown.isLate ? countdown.label.toUpperCase() : `Starts ${countdown.label}`}
          </div>
          <h1 style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.25, marginBottom: 6 }}>
            {meeting.title}
          </h1>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, color: 'var(--text-secondary)', fontSize: 13.5, flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Clock size={14} />
              {formatTimeRange(meeting.startIso, meeting.endIso)}
              {meeting.calendarName ? ` · ${meeting.calendarName}` : ''}
              {displayLocation ? ` · ${displayLocation}` : ''}
            </span>
            {attendeePreview && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Users size={14} />
                {attendeePreview}
                {meeting.attendees.length > 5 ? ` +${meeting.attendees.length - 5}` : ''}
              </span>
            )}
          </div>
        </div>

        <div
          style={{
            background: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid var(--border)',
            borderRadius: 12,
            padding: '10px 14px'
          }}
        >
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
            Why this alert popped up ({meeting.missRisk.level === 'high' ? 'high' : meeting.missRisk.level === 'medium' ? 'moderate' : 'low'} chance of running late):
          </div>
          <div className="reason-chips">
            {[...meeting.importance.reasons, ...meeting.missRisk.reasons].slice(0, 6).map((r) => (
              <span key={r} className="reason-chip">
                {r}
              </span>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <button
            className="btn btn-danger btn-lg"
            style={{ flex: 1 }}
            onClick={() =>
              void (hasAnyLink
                ? window.meetingPulse.joinMeeting(meeting.id)
                : window.meetingPulse.markAlreadyIn(meeting.id))
            }
          >
            {hasJoinLink
              ? `Join ${formatProviderName(meeting.meetingLink?.provider)} Now`
              : hasAnyLink
                ? 'Open Calendar Event'
                : 'Got it — On My Way'}
            <ExternalLink size={17} />
          </button>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
          <button
            className="btn btn-secondary"
            style={{ flex: 1 }}
            onClick={() => void window.meetingPulse.markAlreadyIn(meeting.id)}
          >
            <Check size={15} />
            I&apos;m already in
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => void window.meetingPulse.snoozeMeeting(meeting.id, 1)}
          >
            <Clock size={15} />
            Snooze 1m
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => void window.meetingPulse.snoozeMeeting(meeting.id, 2)}
          >
            2m
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => void window.meetingPulse.skipMeeting(meeting.id)}
          >
            <SkipForward size={15} />
            Skip
          </button>
        </div>
      </div>
    </div>
  );
}
