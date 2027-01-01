# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- Web: `robots.txt` keeps crawlers out of the demo's filtered URLs. The calendar's month, day and compare links form an endless URL space that a crawler could follow without end, using up function CPU time.

## [1.10.0] - 2026-12-19

### Added

- Release: the signed Android App Bundle (`.aab`) and the R8 mapping file are built with the APK, checksummed, attested and attached to the GitHub release. A crash trace from a released build can be deobfuscated with `retrace` and the mapping file.
- CI: `actionlint` and `zizmor` check the workflow files; `CODEOWNERS` requests the maintainer's review.

### Changed

- CI: a `changes` job skips the jobs a change does not touch. Pushes to `main` and workflow edits run every job.
- CI: the schema package builds and its tests run on Node 20, the lowest version its `engines` field allows. `.node-version` is 22.19.0.
- Dependabot: dev tooling updates split into minor/patch and major groups, with a cooldown and five open pull requests per ecosystem.
- Security: secrets are scanned weekly on `main` as well as on each push and pull request.

## [1.9.1] - 2026-12-13

### Fixed

- TV app: the launcher icon is now an adaptive icon whose mark stays inside the safe zone, so round TV launchers (Google TV) no longer crop it. Fixes the Google Play Android TV quality rejection.
- TV app: the home screen banner shows the app name next to the icon.
- TV app, Google Play build only: Remote capture is left out (`-PplayStore=true`). The accessibility service asks for key events only, and the setting, setup hint, disclosure and privacy texts do not mention capture. The GitHub APK keeps Remote capture.

## [1.9.0] - 2026-12-07

### Added

- Remote capture: after the owner turns it on in the TV's Settings (behind the PIN), the dashboard can ask the TV for one screenshot and a short status. A notice shows on the TV, images are private, shown through short signed links and deleted after 24 hours. Needs Android 11 or newer for the picture; older TVs send the status only. The server can switch it off with `CAPTURE_ENABLED=false`.
- Security log entries for capture turned on or off on the TV, and for capture requested, done or refused on the server.
- `streamtrack-tv` package: capture schemas, limits and event types.

### Changed

- TV app: **after updating, turn the remote counter off and on again in the accessibility settings** so Android grants the screenshot capability. Setup shows a notice until you do. Without it, Remote capture sends the status without a picture.

## [1.8.3] - 2026-12-03

### Fixed

- TV app: the language chosen in the app now survives a restart below Android 13.
- TV app: limit and bedtime reminders use the language chosen in the app.
- TV app: Remove, weekend value and Back are visible and reachable on the limit and bedtime entry screens.
- TV app: the reminders setting shows "80%" instead of "80%%".

## [1.8.2] - 2026-12-03

### Fixed

- TV: the consent screen for the Remote counter also shows on TVs without a direct link to the accessibility settings, such as Shield. Agree opens the TV's main settings; the adb command appears only after Agree.

## [1.8.1] - 2026-12-02

### Fixed

- TV: the Remote counter asks for consent before the accessibility settings open. The consent screen has two buttons, Agree and Decline. Back or any other way out is a decline, and nothing is turned on without Agree.

## [1.8.0] - 2026-11-30

### Added

- TV: the app language can be chosen in Settings, from 33 languages, or left to follow the system. The choice works on all supported Android versions.
- TV: the interface is translated into the 33 languages in the list.

### Changed

- TV: dates and numbers follow the app language when the device's first language is not one of the 33, shown as US English then.

## [1.7.0] - 2026-12-01

### Added

- TV: the first start asks whether to keep data on this TV only or to send it to a server. Without a server nothing leaves the TV, and unsent data older than 365 days is deleted. Settings offers Connect to a server later.

## [1.6.1] - 2026-12-01

### Changed

- Dashboard: the calendar's compare panel reads the per-day rollup for a side longer than 31 days, so its totals and apps no longer read every hourly row. Its hour-of-day chart is shown only when both sides are 31 days or shorter, as on the overview.

## [1.6.0] - 2026-11-30

### Added

- Dashboard: alerts by email or to a webhook for a goal reached, the screen on after bedtime, a wrong PIN, and a TV that has not synced for a day. Nothing is sent until a kind is turned on. Quiet hours hold alerts until they end. App names are left out unless turned on.
- Dashboard: webhook alerts must use https, are signed with HMAC-SHA256 in `X-StreamTrack-Signature`, and the signing secret is shown once and can be replaced.
- Dashboard: personal access tokens, up to 10 active. A token is shown once, can be revoked at any time, and the security page lists names and dates without values.
- API: `GET /api/v1/totals` returns daily totals per device to a personal token, with keyset pagination and 120 requests per token per hour.
- API: `GET /api/v1/export` also accepts a personal token, with the same query and output.
- API: every response carries an `X-Request-Id` header, and error bodies repeat it as `requestId`.
- Dashboard: ranges longer than 31 days read a per-day rollup from the database. Totals, app shares, per-day screen time and key counts equal the sums of the hourly rows, and a database test checks this with and without a device filter.
- TV: key presses are written out when the screen turns off and when the time zone or clock changes, so presses before standby are no longer lost.
- TV: after a gap, the next collection backfills the days since the last one, up to 7 days back.
- TV: rows the server has accepted are removed from the TV after 90 days. Unsent rows are kept.
- Dashboard: the weekly digest runs a catch-up job half an hour after the main run on Mondays.

### Changed

- Dashboard: failed alert deliveries are kept for 90 days, then removed with the other retention data.
- Dashboard: long ranges fetch their rows in parallel pages. Hour charts and alerts are not shown for ranges longer than 31 days, because they need hourly rows.
- Digest: users are claimed before their digest is built, so overlapping runs send it once. A failed send is given back for the catch-up run. A run stops starting new groups after 45 seconds.
- TV: the dashboard builds its model off the main thread and refreshes on resume at most once a minute.
- TV: the local database moves to schema version 3 with an index on the sent flag. The migration is automatic.

### Fixed

- TV: changing the time zone no longer counts an hour twice. The affected days are re-collected from what Android still reports, so hours Android no longer reports are not restored.

## [1.4.0] - 2026-11-25

### Added

- TV: reminders at 80% and 100% of the daily screen limit and of each app limit, shown as a banner that never takes focus or keys and leaves after 10 seconds. A toast is the fallback.
- TV: a bedtime window that may cross midnight, with a reminder at most every 30 minutes while the screen is on.
- TV: a Reminders switch that turns every reminder off without removing a limit.
- TV: an optional weekend value for the daily screen limit and for each app limit.

### Changed

- TV: limits are typed in minutes (1 to 1440) on the remote's keypad instead of stepping through presets.
- TV: the remote counter's service description says it can show a reminder. No re-enable is needed.

## [1.3.0] - 2026-11-15

### Added

- Dashboard: automated accessibility checks (axe, WCAG 2.2 AA) on every demo page in light and dark, and a keyboard navigation test.
- TV: every card on Today is one TalkBack stop with one sentence, bars announce their progress as a percentage, and the hourly chart reads as a single summary.

### Changed

- TV: Sync now moved to the top of Today, one Right press from the navigation rail.
- TV: the navigation rail, the PIN keypad and the cards grow with the system font size. Hour axis labels line up with the bars, and Insights times follow the device language and 12 or 24 hour clock.
- TV: the light theme focus ring, bars and link text are darker to reach WCAG contrast; the unused faint text colour is removed.
- Dashboard: faint text reaches 4.5 to 1 contrast in both themes, transitions stop when the visitor prefers reduced motion, and the page `lang` follows the language it is rendered in.

## [1.2.1] - 2026-11-11

### Fixed

- History: the six quick period buttons no longer run off the right edge of a TV screen and no longer wrap their text; they flow onto a second line.
- Pressing Left from the first control of a screen, however far down it is scrolled, returns to the navigation rail.

## [1.2.0] - 2026-11-11

### Added

- History: quick periods Today, Yesterday, This week, Last week, This month and Last month next to Day, 7 days and 30 days. Previous and Next move by a whole week or month for a quick period.
- History: a comparison with the period before, a Highlights card (daily average, busiest day, peak hour) and a list of days under the chart; selecting a day opens it.
- Nothing is sent to the server for these. The wire format and the API are unchanged.

## [1.1.1] - 2026-11-09

### Changed

- Documentation catches up with 1.1.0: the `streamtrack-tv` npm README and changelog list the PIN reset and security event schemas, the API reference covers `POST /api/v1/pin-reset/start`, `/poll` and `/events`, and the guides describe the History screen, the PIN reset page and PIN troubleshooting.
- The upgrade guide now says that moving from 1.0.0 to 1.1.0 or later installs a new app: remove the old one, then pair and set a PIN again.
- `test:pack` fails when an export of `streamtrack-tv` is not named in its README.
- The APK has no code change. Only its version differs from 1.1.0.

## [1.1.0] - 2026-11-09

### Added

- PIN lock on the TV: a D-pad keypad, 4 to 8 digits, asked on every start and when the app returns from the background, with a growing wait after wrong tries. Turn it on, change it or turn it off in Settings. The app is hidden from the recent apps list.
- Forgot PIN: the TV shows a code and a QR code, the signed-in owner confirms it at `/pin-reset` on the dashboard and the TV clears the PIN. New endpoints `POST /api/v1/pin-reset/start` and `/poll`.
- Security event log: the TV records when the app is opened and what happens at the lock (wrong PIN, wait, Forgot PIN, reset, PIN changes), uploads it to the new `POST /api/v1/events`, and the dashboard lists it on a new Security page. The PIN is never recorded. The Privacy screen shows the pending events.
- History screen on the TV with day stepping, 7 and 30 day ranges and an app filter.
- `streamtrack-tv` package: schemas for PIN reset and security events.

### Changed

- The Android package is now `com.jantursky.streamtracktv`. It installs as a new app: remove the old one, then pair and set a PIN again.
- Setup screen: the adb command and its QR code sit beside the permission card instead of inside it, so the list no longer jumps while you scroll, and the adb command is shown when the system accessibility settings cannot be opened.

## [1.0.0] - 2026-11-08

### Added

- Android TV app: counts remote key presses by class, reads foreground app time from usage stats, tracks screen-on time, stores hourly buckets in Room and syncs them on a configurable schedule. Pairs with the dashboard through a code and QR, and shows the exact next upload on a privacy screen.
- Web dashboard: overview, calendar with compare, apps and categories, remote usage, heatmap, devices, household members, goals and limits, settings, read-only share links, weekly digest email and a PWA manifest.
- Ingest API under `/api/v1` with device tokens, rate limits and idempotent upserts, plus CSV and JSON export.
- Seeded demo mode at `/demo` that needs no account.
- `streamtrack-tv` package with the sync, pairing and error schemas.
- Documentation site, one-click Vercel and Supabase deployment, CI and signed APK releases.

### Security

- Request schemas reject unknown fields, so a payload with a raw key code or extra data fails validation.
