import { Bell, Check, Cloud, Copy, Lock, RefreshCw, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';
import { buildMobileSyncPayload, buildMobileSyncUrl } from '../../shared/mobileSync';
import { AppSnapshot, MobilePushMode } from '../../shared/types';

interface Props {
  snapshot: AppSnapshot;
}

export function MobileCompanionTab({ snapshot }: Props) {
  const { settings, learning, mobileAppUrl, cloudSync } = snapshot;
  const mobilePush = settings.mobilePush;

  const [mobileAppQr, setMobileAppQr] = useState<string>('');
  const [mobilePushMsg, setMobilePushMsg] = useState<string | null>(null);
  const [sendingTestPush, setSendingTestPush] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);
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

  const handleCopySyncLink = async () => {
    try {
      await navigator.clipboard.writeText(displayedMobileUrl);
      setCopiedSync(true);
      setTimeout(() => setCopiedSync(false), 2000);
    } catch {
      // Clipboard fallback ignored if denied
    }
  };

  return (
    <div className="grid-2">
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <Smartphone size={17} color="#93c5fd" />
          <h3 style={{ fontSize: 15, fontWeight: 700 }}>Firebase Mobile Web App</h3>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 14 }}>
          Open this Firebase-hosted URL on your phone and install it to your Home Screen for
          real-time cloud sync, 1-tap Join, and background push alerts anywhere.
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
              Transfers {syncPayload.vipSeries.length} VIP, {syncPayload.mutedSeries.length} muted &amp;{' '}
              {settings.headsUpMinutes}m alert settings locally (no OAuth secrets)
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
            <h3 style={{ fontSize: 15, fontWeight: 700 }}>Firebase Cloud Sync &amp; Push (FCM)</h3>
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
          Syncs settings, VIP/mute pins, and upcoming alerts via Cloud Firestore and delivers native
          background push notifications directly to your phone through Firebase Cloud Messaging.
        </p>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: 12,
            borderRadius: 12,
            background: 'var(--bg-base)',
            border: '1px solid var(--border)',
            marginBottom: 14,
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <Cloud size={18} color={cloudSync.signedIn ? '#6ee7b7' : '#94a3b8'} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                {cloudSync.signedIn ? `Paired: ${cloudSync.email}` : 'Not synced to Firebase yet'}
              </div>
              <div style={{ fontSize: 11.5, color: cloudSync.error ? '#fda4af' : 'var(--text-secondary)' }}>
                {cloudSync.error
                  ? cloudSync.error
                  : cloudSync.signedIn
                    ? `${cloudSync.registeredDevices} registered phone${cloudSync.registeredDevices === 1 ? '' : 's'}${cloudSync.lastSyncedAt ? ` · Last sync ${new Date(cloudSync.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`
                    : 'Sign in with Google on Desktop & Phone with the same account to link them.'}
              </div>
            </div>
          </div>

          <button
            className="btn btn-secondary btn-sm"
            disabled={syncingCloud}
            onClick={async () => {
              setSyncingCloud(true);
              await window.meetingPulse.syncCloudNow();
              setSyncingCloud(false);
            }}
          >
            <RefreshCw size={12} />
            {syncingCloud ? 'Syncing...' : 'Sync Cloud'}
          </button>
        </div>

        <div className="field-group">
          <label className="field-label">When to Push to Your Phone</label>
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
              When away from laptop, high miss-risk, VIP, or takeover (Recommended)
            </option>
            <option value="always">Always on every heads-up &amp; takeover</option>
            <option value="takeover-only">Only at takeover popup</option>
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
              Privacy Mode (Hide Titles &amp; Links in Pushes)
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Sends generic &ldquo;Upcoming meeting&rdquo; pushes without exposing titles or join URLs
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

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
          <button
            className="btn btn-primary btn-sm"
            disabled={sendingTestPush}
            onClick={async () => {
              setSendingTestPush(true);
              setMobilePushMsg('Sending push via Firebase Cloud Messaging...');
              const res = await window.meetingPulse.sendTestMobilePush();
              setSendingTestPush(false);
              setMobilePushMsg(
                res.ok
                  ? 'Push queued! Check your phone notification.'
                  : `Push error: ${res.error}`
              );
            }}
          >
            <Bell size={13} />
            {sendingTestPush ? 'Sending...' : 'Send Test Phone Push'}
          </button>
          {mobilePushMsg && (
            <span style={{ fontSize: 12, color: '#93c5fd' }}>{mobilePushMsg}</span>
          )}
        </div>
      </div>
    </div>
  );
}
