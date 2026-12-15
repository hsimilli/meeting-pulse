# MeetingPulse

Windows adaptive Google Calendar overview, top-edge countdown mini-bar, unmissable meeting takeover alerts, multi-account support, and automatic in-app updates via GitHub Releases.

## Features

- **System Tray + Top-Edge Countdown Mini-Bar**: Always visible above Chrome/IDEs without stealing keyboard focus when a meeting is approaching.
- **Adaptive Escalation (3m Heads-Up -> 1m Screen Takeover)**:
  - Floating corner heads-up banner at 3 minutes before start (shifted earlier when miss-risk is high).
  - Unmissable full-screen translucent takeover modal with 1-click **Join** (Google Meet, Zoom, Teams, Webex), **Already in**, **Snooze 1m**, or **Skip**.
- **Multi-Account Google Calendar**: Connect both work Google Workspace and personal `@gmail.com` accounts simultaneously, pick calendars per account, and deduplicate cross-account invites.
- **Twice-Daily Calendar Briefing**: Morning & afternoon summary cards showing your priority meetings, high miss-risk warnings, and next focus window.
- **100% Local Learning Engine**: Learns meeting importance and personal miss-risk locally from your join timing, back-to-back calls, and foreground focus context.
- **In-App Auto-Updates**: Installed builds (`MeetingPulse-Setup-*.exe`) check GitHub Releases automatically and update with one click (**Restart & Update**).

## Sharing & Releasing Updates

See [SHARE_GUIDE.md](./SHARE_GUIDE.md). To ship an update to all installed users:

```powershell
npm version patch
npm run release
```

## Local Development

```powershell
npm install
npm test
npm run build
npm start
```

## Code Signing Policy

Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

- **Committers & Reviewers / Approvers:** Repository maintainer (`hsimilli`)
- **Privacy Policy:** https://meeting-pulse-app.web.app/privacy
