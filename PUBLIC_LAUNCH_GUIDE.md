# Public Launch Guide — MeetingPulse (Windows + Phone Companion)

This checklist covers everything needed to move **MeetingPulse** from private testing (`100` test-user cap) to a general public release.

---

## 1. Unify Everything Into 1 Google Cloud Project (`meeting-pulse-app`)

Previously your Desktop OAuth Client (`257780019984-...`) lived in a different Google Cloud project from Firebase (`meeting-pulse-app`, `824090423590`). Putting the Desktop OAuth Client inside **`meeting-pulse-app`** keeps Hosting, Auth, Firestore, Functions, and Google Calendar OAuth all in one place:

1. **Enable Google Calendar API on `meeting-pulse-app`:**
   https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=meeting-pulse-app
2. **Verify `https://meeting-pulse-app.web.app/` in Google Search Console:**
   - The verification file (`google77d87a919966424f.html`) is already deployed at https://meeting-pulse-app.web.app/google77d87a919966424f.html — click **VERIFIËREN** in Search Console.
3. **Configure OAuth Consent / Branding & Create the Unified Clients in `meeting-pulse-app`:**
   - **Consent / Branding:** https://console.cloud.google.com/apis/credentials/consent?project=meeting-pulse-app
     - **Application homepage:** `https://meeting-pulse-app.web.app/support`
     - **Privacy Policy URL:** `https://meeting-pulse-app.web.app/privacy`
     - **Terms of Service URL:** `https://meeting-pulse-app.web.app/terms`
     - **Authorized domain:** `meeting-pulse-app.web.app`
     - **Scopes:** `openid`, `userinfo.email`, `https://www.googleapis.com/auth/calendar.events.readonly`, `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
   - **Create Desktop OAuth Client:** https://console.cloud.google.com/apis/credentials/oauthclient?project=meeting-pulse-app
     - Choose **Desktop app** → name it `MeetingPulse Windows` → download the `client_secret_*.json` and run:
       ```powershell
       node scripts/prepare-release.js --client-json "C:\path\to\client_secret.json"
       ```
       *(Only after bundling this new Client ID do we record the YouTube demo video below so Google reviewers see the matching `client_id`!)*

---

## 2. Unlisted YouTube OAuth Demo Video (~45 Seconds)

Record using Windows built-in Snipping Tool video recorder (**`Win + Shift + S`** → switch to the camera/video icon):

1. **(0:00–0:10)** Open **MeetingPulse** on Windows → **Google Accounts** → click **Sign in with Google**.
2. **(0:10–0:25)** Browser opens Google sign-in: briefly highlight the browser address bar showing your **`client_id=`** and the consent screen listing *"See and download any calendar you can access using your Google Calendar"*, then click **Continue / Allow**.
3. **(0:25–0:40)** Return to MeetingPulse Desktop showing your connected account, calendar toggles, and live read-only upcoming meetings on **Today's Schedule**.
4. **(0:40–0:45)** Show **Phone Alerts** QR code / synced countdown briefly, then stop recording, upload to YouTube as **Unlisted**, and paste the link into Google's OAuth Verification Center.

**Scope justification copy for Google's form:**
> *"MeetingPulse is a personal meeting-punctuality assistant for Windows with a phone push companion. It requests narrow read-only Google Calendar access (`calendar.events.readonly` and `calendar.calendarlist.readonly`) solely to display upcoming meetings, detect start countdowns and video join links, and send timely reminders. Event data is never modified, sold, shared, or used for advertising."*

---

## 3. Windows Code Signing (Free vs. Paid Options)

Unsigned `.exe` downloads trigger Microsoft Defender SmartScreen (*"Windows protected your PC"*).

### Free Options
1. **Microsoft Store — Individual Developer ($0 free, recommended for public reach):**
   - Microsoft waived the individual registration fee ($0, no credit card, ID selfie verification only): https://storedeveloper.microsoft.com
   - Apps distributed via Microsoft Store are **signed automatically by Microsoft**, eliminating SmartScreen warnings on Windows 10/11 without buying a certificate.
2. **SignPath Foundation ($0 free for open-source projects):**
   - Free code signing via GitHub Actions if the repository remains open source and meets SignPath's OSS criteria: https://signpath.org

### Paid Option (for standalone `.exe` auto-updater outside Microsoft Store)
- **Microsoft Azure Trusted Signing** (~$9.99/mo): configure `WIN_CSC_LINK` / Azure Trusted Signing in `electron-builder` before running `npm run release`.

---

## 4. Custom Domain (Optional)

`meetingpulse.app` is already registered by someone else, and `https://meeting-pulse-app.web.app` already qualifies for Google OAuth verification at **$0**. If you buy another available domain later (e.g., via Cloudflare/Namecheap), link it in [Firebase Hosting](https://console.firebase.google.com/project/meeting-pulse-app/hosting/sites) → **Add custom domain**.
