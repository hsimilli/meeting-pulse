import { useEffect, useState } from 'react';
import { AppSnapshot } from '../shared/types';
import { AlertView } from './views/AlertView';
import { BriefingView } from './views/BriefingView';
import { DashboardView } from './views/DashboardView';
import { MiniBarView } from './views/MiniBarView';

function getRouteFromHash(): string {
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (raw === 'minibar' || raw === 'alert' || raw === 'briefing') return raw;
  return 'dashboard';
}

export function App() {
  const [route, setRoute] = useState<string>(getRouteFromHash);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);

  useEffect(() => {
    const onHash = () => setRoute(getRouteFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    let active = true;
    void window.meetingPulse.getSnapshot().then((snap) => {
      if (active) setSnapshot(snap);
    });
    const unsub = window.meetingPulse.onSnapshot((snap) => {
      if (active) setSnapshot(snap);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    document.body.className = `route-${route}`;
  }, [route]);

  if (!snapshot) {
    if (route === 'minibar' || route === 'alert') return null;
    return (
      <div className="loading-screen">
        <div className="pulse-dot" />
        <span>Loading MeetingPulse...</span>
      </div>
    );
  }

  switch (route) {
    case 'minibar':
      return <MiniBarView snapshot={snapshot} />;
    case 'alert':
      return <AlertView snapshot={snapshot} />;
    case 'briefing':
      return <BriefingView snapshot={snapshot} />;
    default:
      return <DashboardView snapshot={snapshot} />;
  }
}
