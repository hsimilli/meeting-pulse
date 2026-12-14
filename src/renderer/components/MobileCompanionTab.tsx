import { Bell, Check, Copy, Lock, RefreshCw, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';
import { buildMobileSyncPayload, buildMobileSyncUrl } from '../../shared/mobileSync';
import { AppSnapshot, MobilePushMode } from '../../shared/types';

interface Props {
  snapshot: AppSnapshot;
}

export function MobileCompanionTab({ snapshot }: Props) {
  const { settings, learning, mobileAppUrl } = snapshot;
  const mobilePush = settings.mobilePush;

  const [mobileAppQr, setMobileAppQr] = useState<string>('');
  const [ntfyQr, setNtfyQr] = useState<string>('');
  const [mobilePushMsg, setMobilePushMsg] = useState<string | null>(null);
  const [sendingTestPush, setSendingTestPush] = useState(false);
  const [includeSyncInQr, setIncludeSyncInQr] = useState(true);
  const [copiedSync, setCopiedSync] = useState(false);

  const syncPayload = useMemo(
    () => buildMobileSyncPayload(settings, learning),
    [settings, learning]
  );

  const syncUrl = useMemo(
    () => buildMobileSyncUrl(mobileAppUrl, syncPayload),
    [mobileAppUrl, syncPayload]
  );

  const displayedMobileUrl = includeSyncInQr ? syncUrl : mobileAppUrl;

  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(displayedMobileUrl, {
      width: 170,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' }
    }).then((url) => {
      if (active) setMobileAppQr(url);
    });
    return () => {
      active = false;
    };
  }, [displayedMobileUrl]);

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

  const handleCopySyncLink = async () => {
    try {
      await navigator.clipboard.writeText(displayedMobileUrl);
      setCopiedSync(true);
      setTimeout(() => setCopiedSync(false), 2000);
    } catch {
      // Fallback ignored if clipboard permission unavailable
    }
  };

  return (
    <div className="grid-2">
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <Smartphone size={17} color="#93c5fd" />
          <h3 style={{ fontSize: 15, fontWeight: 700 }}>Mobile Web App (iPhone &amp; Android)</h3>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 14 }}>
          Open this URL on your phone and add it to your Home Screen for a live meeting countdown,
          1-tap Join, and schedule overview anywhere.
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
          <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#93c5fd', wordBreak: 'break-all' }}>
              {mobileAppUrl}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
              <strong>iPhone (Safari):</strong> Tap Share → <em>Add to Home Screen</em>
              <br />
              <strong>Android (Chrome):</strong> Tap Menu → <em>Install app</em>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => void handleCopySyncLink()}
              >
                {copiedSync ? <Check size={12} /> : <Copy size={12} />}
                {copiedSync
                  ? 'Copied!'
                  : includeSyncInQr
                    ? 'Copy Sync Link'
                    : 'Copy App URL'}
              </button>
            </div>
          </div>
        </div>

        <div className="toggle-row">
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              Embed Pins &amp; Rules in QR Link
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Syncs {syncPayload.vipSeries.length} VIP, {syncPayload.mutedSeries.length} muted,{' '}
              {settings.headsUpMinutes}m alert &amp; ntfy topic in URL fragment (no OAuth secrets)
            </div>
          </div>
          <button
            className={`switch ${includeSyncInQr ? 'on' : ''}`}
            onClick={() => setIncludeSyncInQr((v) => !v)}
          />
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
          When your laptop detects you&apos;re away or a critical meeting is starting, it pushes an
          instant notification with a 1-tap <strong>Join Meeting</strong> button to your phone via
          the free open-source <strong>ntfy</strong> app (iOS &amp; Android).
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
                title="Generate a new 128-bit private topic"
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

        <div className="toggle-row">
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Lock size={13} color="#93c5fd" />
              Privacy Mode (Hide Titles &amp; Links in ntfy)
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Sends generic &ldquo;Upcoming meeting&rdquo; pushes without exposing titles or join URLs to ntfy servers
            </div>
          </div>
          <button
            className={`switch ${mobilePush.privacyMode ? 'on' : ''}`}
            onClick={() =>
              void window.meetingPulse.updateSettings({
                mobilePush: { ...mobilePush, privacyMode: !mobilePush.privacyMode }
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
                res.ok ? 'Sent! Check your phone notification.' : `Push error: ${res.error}`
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
              <label className="field-label">ntfy Server URL (HTTPS)</label>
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
  );
}
