# Changelog

All notable changes to MeetingPulse are documented here in plain, human-readable language.

## [1.6.0]

- **Unified Google Sign-In:** Consolidated Desktop OAuth into the single `meeting-pulse-app` cloud project for simpler, consistent sign-in across Windows and Phone.
- **Draggable Countdown Pill & Reminder Card:** Moving either the floating countdown pill or the early reminder card (with Snooze buttons) now remembers your chosen screen position across ticks, restarts, and multiple monitors.
- **Cleaner Screen Focus:** The floating countdown pill now hides automatically whenever the main MeetingPulse window, reminder card, full-screen alert, or daily briefing is open.
- **Friendlier Everyday Copy & Cloud Controls:** Simplified UI labels into plain English, added a **Phone Pairing Account** selector for multi-account setups, added **Privacy Policy**, **Terms**, and **Support** links, and added 1-click **Delete Cloud Data** on both Desktop and Mobile.

## [1.5.0]

- Replaced third-party push relays with built-in Cloud Sync and native background phone notifications.
- Streamlined the phone companion into a fast single-screen view focused on 1-tap Join, Snooze 2m, and Skip.
- Joining, snoozing, or skipping a meeting on either your phone or laptop now silences alerts on both devices automatically.

## [1.3.0]

- Improved back-to-back meeting alerts so an urgent meeting starting soon isn't hidden behind an earlier heads-up.
- Fixed snoozed alerts so they re-trigger reliably even if you're a few minutes past start time.
- Added instant wake-from-sleep calendar refresh and 1-click **Undo** if you accidentally marked a meeting Joined or Skipped.
- Polished notification icons and fixed mobile navigation alignment.

## [1.2.0]

- Added **Privacy Mode** to hide meeting titles and join links on your phone's lock screen.
- Added one-step settings sync from Desktop to Phone (VIP meetings, muted series, and alert timing).
- Strengthened security for saved sign-in tokens and calendar meeting links, and improved background focus & call detection.

## [1.0.1]

- Fixed the **Mute** button so muted recurring meetings stay silenced across alerts.
- Introduced the first Phone Companion web app with background push notifications.
- Added multi-account Google Calendar support (connect both work and personal calendars) and in-app auto-updates.

## [1.0.0]

- Initial release of MeetingPulse for Windows.
- Live Google Calendar sync with personalized importance and late-risk timing learned privately on your PC.
- Twice-daily schedule briefings, a floating countdown mini-bar, early reminder banners, and full-screen meeting alerts.
