# Sharing MeetingPulse With Others (1-Click Google Sign-In & Auto-Updates)

When you share MeetingPulse with teammates or friends, **they should never have to set up Google Cloud Console**, and once they install `MeetingPulse-Setup-1.0.0.exe`, **future updates install automatically from GitHub Releases**.

---

## Step 1: Google Cloud Desktop OAuth Client (One-Time)

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a project.
2. Enable the **Google Calendar API** under **APIs & Services -> Library**.
3. Configure **APIs & Services -> OAuth consent screen**:
   - **Internal:** Anyone on your Google Workspace domain can sign in immediately.
   - **External:** Add recipients under **Test users** (up to 100 users) while in *Testing*, or **Publish App** for public users.
4. Go to **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID -> Desktop app**, download the JSON, and bundle it once:
   ```powershell
   node scripts/prepare-release.js --client-json "C:\path\to\client_secret.json"
   ```
   *(This saves to gitignored `oauth.config.json` and `build/oauth.config.json` — never committed to git.)*

---

## Step 2: Send the Installer to Recipients

Share **`MeetingPulse-Setup-1.0.0.exe`** (from GitHub Releases or `release\`).

- **Recommended (`MeetingPulse-Setup-1.0.0.exe`):** Installs Start Menu / Desktop shortcuts and **automatically downloads & installs future updates** from `https://github.com/hsimilli/meeting-pulse/releases/latest` (1-click **Restart & Update** inside the app, keeping all Google accounts and learned data intact).
- **Portable (`MeetingPulse-1.0.0-Portable.exe`):** Runs without installing, but does not auto-update.

*(Because the `.exe` is not EV code-signed, Windows SmartScreen may show "More info -> Run anyway" on first launch.)*

---

## Step 3: Shipping Future Updates (2 Commands)

Whenever you make changes and want everyone's app to auto-update:

```powershell
npm version patch
npm run release
```

`npm run release` runs tests, builds the renderer + main process, packages the installer + `latest.yml` + `.blockmap`, and publishes the release to `hsimilli/meeting-pulse`.
