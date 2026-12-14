import { Check, ExternalLink, LayoutDashboard } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AppSnapshot } from '../../shared/types';
import { formatCountdown, getNextActionableMeeting } from '../utils';

interface Props {
  snapshot: AppSnapshot;
}

export function MiniBarView({ snapshot }: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const meeting = getNextActionableMeeting(snapshot.meetings);
  if (!meeting) return null;

  const countdown = formatCountdown(meeting.startIso, nowMs);
  const urgent = countdown.secondsUntil <= 180 || meeting.missRisk.level === 'high';

  return (
    <div className={`minibar-pill ${urgent ? 'urgent' : ''}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
        <span
          className="pulse-dot"
          style={{
            background: urgent ? 'var(--danger)' : 'var(--accent)',
            boxShadow: urgent ? '0 0 10px var(--danger)' : '0 0 10px var(--accent)',
            flexShrink: 0
          }}
        />
        <span className="minibar-title" title={meeting.title}>
          {meeting.title}
        </span>
      </div>

      <div className="no-drag" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span className="minibar-timer">{countdown.mmss}</span>
        {(meeting.meetingLink || meeting.htmlLink) && (
          <button
            className={`btn btn-sm ${urgent ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => void window.meetingPulse.joinMeeting(meeting.id)}
          >
            {meeting.meetingLink ? 'Join' : 'Open'}
            <ExternalLink size={12} />
          </button>
        )}
        <button
          className="btn-ghost"
          style={{ padding: 5, borderRadius: 7 }}
          title="I'm already in (dismiss mini-bar)"
          onClick={() => void window.meetingPulse.markAlreadyIn(meeting.id)}
        >
          <Check size={14} />
        </button>
        <button
          className="btn-ghost"
          style={{ padding: 5, borderRadius: 7 }}
          title="Open Dashboard"
          onClick={() => void window.meetingPulse.openDashboard()}
        >
          <LayoutDashboard size={14} />
        </button>
      </div>
    </div>
  );
}
