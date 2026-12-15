# Security Policy

## Reporting a Vulnerability

If you discover a security issue in MeetingPulse, please email **hanssimi@gmail.com** or open a private security advisory on GitHub (`hsimilli/meeting-pulse`) with reproduction steps. Do not open public issues with exploit details.

## Supported Versions

Only the latest published release on [GitHub Releases](https://github.com/hsimilli/meeting-pulse/releases/latest) receives security updates via automatic in-app updates.

## Security Architecture & Build Integrity

- Google Calendar OAuth tokens on Windows are encrypted at rest with Windows DPAPI (`safeStorage`).
- All external meeting join URLs are strictly validated to `https:` before opening (`src/shared/urlSafety.ts`).
- Cloud sync documents in Firebase Firestore are owner-scoped (`request.auth.uid == uid`) and schema-validated in `firestore.rules`.
- Signed release artifacts are built cleanly on GitHub-hosted `windows-latest` runners.
