# Public Launch Guide — MeetingPulse

This checklist covers everything needed to move **MeetingPulse** from private testing (`100` test-user cap) to a general public release.

---

## 1. Google OAuth App Verification (Required for Public Users)

Right now, your Google OAuth consent screen is in **Testing** mode, so anyone outside your approved tester list sees `Error 403: access_denied`. Moving to **In Production** allows any Gmail or Google Workspace user to sign in.

### Which domain to use (`https://meeting-pulse-app.web.app`)
You **can** use `https://meeting-pulse-app.web.app` as your official domain — Google accepts `*.web.app` as long as **your Google account verifies ownership in Google Search Console** and uses matching `https://meeting-pulse-app.web.app/...` URLs everywhere below.

> **Important 2-project note:** Your Windows Desktop OAuth Client (`257780019984-...`) lives in Google Cloud Project `257780019984`, while Hosting/Auth/Firestore live in Firebase project `meeting-pulse-app` (`824090423590`). You can either verify `https://meeting-pulse-app.web.app` under your account in Search Console and submit project `257780019984` for OAuth verification, **or** create a Desktop OAuth Client inside `meeting-pulse-app` so everything lives in one project.

### URLs already live for your OAuth submission
- **Application homepage:** `https://meeting-pulse-app.web.app/support`
- **Privacy Policy URL:** `https://meeting-pulse-app.web.app/privacy`
- **Terms of Service URL:** `https://meeting-pulse-app.web.app/terms`
- **Authorized domain:** `meeting-pulse-app.web.app`
- **Scopes requested:** `openid`, `email`, `https://www.googleapis.com/auth/calendar.readonly`

### Steps in Google Cloud & Search Console
1. Verify `https://meeting-pulse-app.web.app/` in [Google Search Console](https://search.google.com/search-console) (if asked for a meta tag or file, let me know and I'll add it to `public-mobile/support.html` and redeploy).
2. Open **Google Auth Platform → Branding / Audience** in [Google Cloud Console](https://console.cloud.google.com/apis/credentials/consent):
   - Set **Homepage link**, **Privacy policy link**, and **Terms of service link** to the URLs above.
   - Click **Publish App** (switches from Testing to Production and opens **Verification Center**).
3. Record a short unlisted **YouTube demo video** (~60s) showing:
   - Clicking **Sign in with Google** inside MeetingPulse Desktop.
   - The Google OAuth consent screen clearly showing the `client_id` in the browser URL bar and `See and download any calendar you can access using your Google Calendar` permission.
   - Selecting calendars and seeing upcoming meetings appear read-only in the app.
4. Scope justification text you can paste into Google's form:
   > *"MeetingPulse is a personal meeting-punctuality assistant for Windows with a companion mobile push viewer. It requests read-only Google Calendar access (`calendar.readonly`) solely to display the user's upcoming meetings, detect start countdowns and video join links, and send timely reminders. Event data is never modified, sold, shared, or used for advertising."*
5. Reply to any Google Trust & Safety review emails (and complete CASA Tier 2 verification if Google classifies `calendar.readonly` for your app under restricted/sensitive audit).

---

## 2. Windows Code Signing (Eliminate SmartScreen Warnings)

Public Windows downloads currently show Microsoft Defender SmartScreen's *"Windows protected your PC"* prompt because builds are unsigned.

### Recommended option: **Microsoft Azure Trusted Signing** (~$9.99/mo, fast individual/company validation)
- Once you have a `.pfx` or Azure Trusted Signing profile:
  - Set `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` (or configure `build.win.azureSignOptions` in `package.json`), then run `npm run release`.

---

## 3. Optional Custom Domain

If you want a branded URL (e.g., `meetingpulse.app`) instead of `meeting-pulse-app.web.app`:
1. Open [Firebase Hosting](https://console.firebase.google.com/project/meeting-pulse-app/hosting/sites) → **Add custom domain**.
2. Point DNS `A`/`TXT` records at Firebase Hosting.
3. Update `FIREBASE_HOSTING_URL` in `src/shared/firebaseConfig.ts` and `MOBILE_APP_URL` in `functions/src/pushLogic.ts`, rebuild, and redeploy.

---

## 4. Future macOS Release Checklist

Shipping a `.dmg` on macOS requires more than packaging:
1. **Apple Developer Program ($99/year)** + **Developer ID Application** certificate + Apple **Notarization** (otherwise Gatekeeper blocks the app as *"damaged or from an unidentified developer"*).
2. **macOS build machine** (either a Mac or a GitHub Actions `macos-latest` workflow, since Electron code signing & notarization cannot run on Windows).
3. **Window-Focus Sensing (`src/main/activity.ts`):** Querying active window titles on macOS triggers the scary **Screen Recording** privacy permission dialog, and Accessibility APIs trigger another OS prompt. Replace PowerShell window inspection with bundle-ID-only checks (`NSWorkspace` frontmost app bundle ID + `CGEventSourceSecondsSinceLastEventType` idle time) so zero intrusive privacy prompts appear.
4. **Full-Screen Alerts & Tray Icon:** Set `visibleOnAllWorkspaces` cleanly so takeover alerts appear over macOS full-screen Spaces, and provide a `Template` monochrome PNG icon for the macOS Menu Bar.
