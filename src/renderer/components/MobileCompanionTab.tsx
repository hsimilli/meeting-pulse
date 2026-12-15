import { Bell, Check, Cloud, Copy, Lock, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { AppSnapshot, MobilePushMode } from '../../shared/types';

interface Props {
  snapshot: AppSnapshot;
}

export function MobileCompanionTab({ snapshot }: Props) {
  const { settings, mobileAppUrl, cloudSync, googleAccounts } = snapshot;
  const mobilePush = settings.mobilePush;

  const [mobileAppQr, setMobileAppQr] = useState<string>('');
  const [mobilePushMsg, setMobilePushMsg] = useState<string | null>(null);
  const [sendingTestPush, setSendingTestPush] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [confirmDeleteCloud, setConfirmDeleteCloud] = useState(false);
  const [deletingCloud, setDeletingCloud] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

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

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(mobileAppUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard fallback ignored if denied
    }
  };

  return (
    <div className="grid-2">
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <Smartphone size={17} color="#93c5fd" />
          <h3 style={{ fontSize: 15, fontWeight: 700 }}>Phone Companion</h3>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 14 }}>
          Scan this code with your phone to get smart meeting notifications, 1-tap Join, and
          automatic sync with your laptop.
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
              alt="Phone Companion QR Code"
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
              <button className="btn btn-secondary btn-sm" onClick={() => void handleCopyLink()}>
                {copiedLink ? <Check size={12} /> : <Copy size={12} />}
                {copiedLink ? 'Copied!' : 'Copy Link'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={17} color="#6ee7b7" />
            <h3 style={{ fontSize: 15, fontWeight: 700 }}>Phone Alerts &amp; Sync</h3>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={mobilePush.enabled}
            aria-label="Toggle Phone Alerts"
            className={`switch ${mobilePush.enabled ? 'on' : ''}`}
            onClick={() =>
              void window.meetingPulse.updateSettings({
                mobilePush: { ...mobilePush, enabled: !mobilePush.enabled }
              })
            }
          />
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
          Keeps your VIP meetings and alert settings synced so your phone alerts you on time, even
          when you step away from your desk.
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
                {cloudSync.signedIn ? `Paired: ${cloudSync.email}` : 'Phone not linked yet'}
              </div>
              <div style={{ fontSize: 11.5, color: cloudSync.error ? '#fda4af' : 'var(--text-secondary)' }}>
                {cloudSync.error
                  ? cloudSync.error
                  : cloudSync.signedIn
                    ? `${cloudSync.registeredDevices} registered phone${cloudSync.registeredDevices === 1 ? '' : 's'}${cloudSync.lastSyncedAt ? ` · Last synced ${new Date(cloudSync.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`
                    : 'Sign in with the same Google account on your laptop and phone to link them.'}
              </div>
              {googleAccounts.length > 1 && (
                <div style={{ fontSize: 11, color: '#6ee7b7', marginTop: 2 }}>
                  Syncing meetings from all {googleAccounts.length} connected Google accounts.
                </div>
              )}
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
            {syncingCloud ? 'Syncing...' : 'Sync Now'}
          </button>
        </div>

        {googleAccounts.length > 1 && (
          <div className="field-group">
            <label className="field-label">Phone Pairing Account (receives all connected calendars)</label>
            <select
              className="input"
              value={cloudSync.email || googleAccounts[0]?.email || ''}
              disabled={switchingAccount}
              onChange={async (e) => {
                const target = e.target.value;
                setSwitchingAccount(true);
                setMobilePushMsg(`Switching phone sync to ${target}...`);
                const res = await window.meetingPulse.setCloudSyncAccount(target);
                setSwitchingAccount(false);
                setMobilePushMsg(
                  res.ok
                    ? `Paired to ${target}. Sign in with ${target} on your phone.`
                    : `Could not switch account: ${res.error}`
                );
              }}
            >
              {googleAccounts.map((acc) => (
                <option key={acc.email} value={acc.email}>
                  {acc.email}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="field-group">
          <label className="field-label">When to Alert Your Phone</label>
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
              Smart: when away, for VIP/important meetings, or right before start (Recommended)
            </option>
            <option value="always">Every reminder and final alert</option>
            <option value="takeover-only">Only right before a meeting starts</option>
          </select>
        </div>

        <div className="toggle-row">
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Send Daily Briefings to Phone</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Morning &amp; afternoon schedule summary notifications
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={mobilePush.sendBriefings}
            aria-label="Toggle Daily Briefings to Phone"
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
              Privacy Mode (Hide Titles &amp; Links)
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Shows &ldquo;Upcoming meeting&rdquo; on your lock screen without exposing titles or links
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={mobilePush.privacyMode}
            aria-label="Toggle Privacy Mode"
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
              setMobilePushMsg('Sending test notification to your phone...');
              const res = await window.meetingPulse.sendTestMobilePush();
              setSendingTestPush(false);
              setMobilePushMsg(
                res.ok
                  ? 'Test sent! Check your phone.'
                  : `Could not send: ${res.error}`
              );
            }}
          >
            <Bell size={13} />
            {sendingTestPush ? 'Sending...' : 'Send Test Notification'}
          </button>
          {mobilePushMsg && (
            <span style={{ fontSize: 12, color: '#93c5fd' }}>{mobilePushMsg}</span>
          )}
        </div>

        <div
          style={{
            marginTop: 14,
            paddingTop: 12,
            borderTop: '1px solid var(--border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap'
          }}
        >
          <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
            Need to wipe your synced phone data?
          </span>
          {!confirmDeleteCloud ? (
            <button
              className="btn btn-ghost btn-sm"
              style={{ color: '#fda4af' }}
              disabled={deletingCloud}
              onClick={() => setConfirmDeleteCloud(true)}
            >
              <Trash2 size={12} />
              Delete Cloud Data
            </button>
          ) : (
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className="btn btn-danger btn-sm"
                disabled={deletingCloud}
                onClick={async () => {
                  setDeletingCloud(true);
                  const res = await window.meetingPulse.deleteCloudData();
                  setDeletingCloud(false);
                  setConfirmDeleteCloud(false);
                  setMobilePushMsg(
                    res.ok
                      ? 'All synced cloud data permanently deleted.'
                      : `Could not delete cloud data: ${res.error}`
                  );
                }}
              >
                {deletingCloud ? 'Deleting...' : 'Confirm Delete'}
              </button>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => setConfirmDeleteCloud(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
