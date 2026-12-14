import { Calendar, Coffee, ExternalLink, ShieldAlert, Star, X } from 'lucide-react';
import { useEffect } from 'react';
import { AppSnapshot } from '../../shared/types';
import { formatTimeRange } from '../utils';

interface Props {
  snapshot: AppSnapshot;
}

export function BriefingView({ snapshot }: Props) {
  const briefing = snapshot.briefing;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        void window.meetingPulse.dismissBriefing();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!briefing) return null;

  const isMorning = briefing.period === 'morning';

  return (
    <div className="briefing-card">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="brand-icon" style={{ width: 32, height: 32 }}>
            <Calendar size={17} />
          </div>
          <div>
            <h2 style={{ fontSize: 17, fontWeight: 700 }}>
              {isMorning ? 'Morning Calendar Briefing' : 'Afternoon Calendar Check-In'}
            </h2>
            <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Sorted by start time · importance &amp; lateness risk learned locally
            </p>
          </div>
        </div>
        <button
          className="btn-ghost"
          style={{ padding: 6, borderRadius: 8 }}
          onClick={() => void window.meetingPulse.dismissBriefing()}
        >
          <X size={18} />
        </button>
      </div>

      <div className="grid-3">
        <div className="card" style={{ padding: '12px 14px' }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Remaining Today</div>
          <div className="kpi-value">{briefing.stats.total}</div>
        </div>
        <div className="card" style={{ padding: '12px 14px' }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>High Priority / VIP</div>
          <div className="kpi-value" style={{ color: '#c084fc' }}>
            {briefing.stats.highImportance}
          </div>
        </div>
        <div className="card" style={{ padding: '12px 14px' }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>High Late-Risk</div>
          <div className="kpi-value" style={{ color: '#fda4af' }}>
            {briefing.stats.highRisk}
          </div>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '10px 14px',
          borderRadius: 10,
          background: 'rgba(16, 185, 129, 0.1)',
          border: '1px solid rgba(16, 185, 129, 0.28)',
          fontSize: 12.5
        }}
      >
        <Coffee size={15} color="#6ee7b7" />
        <span>
          <strong>Next focus window:</strong> {briefing.stats.nextFreeWindowLabel}
        </span>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {briefing.meetings.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', padding: 28, color: 'var(--text-secondary)' }}>
            No more meetings left on your schedule today.
          </div>
        ) : (
          briefing.meetings.map((m) => (
            <div
              key={m.id}
              className={`meeting-row ${m.userAction === 'skipped' ? 'is-skipped' : ''}`}
              style={{ padding: '10px 12px', gap: 6 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>{m.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {formatTimeRange(m.startIso, m.endIso)}
                    {m.calendarName ? ` · ${m.calendarName}` : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <span className={`badge badge-${m.importance.tier}`}>
                    {m.importance.tier === 'vip' && <Star size={10} />}
                    {m.importance.score}
                  </span>
                  {m.missRisk.level === 'high' && (
                    <span className="badge badge-risk-high">
                      <ShieldAlert size={10} />
                      Risk {m.missRisk.score}
                    </span>
                  )}
                  {(m.meetingLink || m.htmlLink) && (
                    <button
                      className="btn btn-secondary btn-sm"
                      title={m.meetingLink ? 'Join video call' : 'Open calendar event'}
                      onClick={() => void window.meetingPulse.joinMeeting(m.id)}
                    >
                      <ExternalLink size={12} />
                    </button>
                  )}
                </div>
              </div>
              {m.missRisk.reasons.length > 0 && (
                <div className="reason-chips">
                  {m.missRisk.reasons.slice(0, 2).map((r) => (
                    <span key={r} className="reason-chip">
                      {r}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4 }}>
        <button
          className="btn btn-secondary"
          onClick={() => {
            void window.meetingPulse.openDashboard();
            void window.meetingPulse.dismissBriefing();
          }}
        >
          Open Full Schedule
        </button>
        <button
          className="btn btn-primary"
          onClick={() => void window.meetingPulse.dismissBriefing()}
        >
          Got it — Start Day
        </button>
      </div>
    </div>
  );
}
