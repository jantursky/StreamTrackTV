# Contributing

Thanks for helping. Bug reports, docs fixes and pull requests are all welcome.

## Before you start

- For anything bigger than a small fix, open an issue first so we can agree on the approach.
- Don't include real viewing data, device tokens or Supabase keys in issues, screenshots or test fixtures.

## Prerequisites

- [Bun](https://bun.sh) 1.3 or newer, and Node.js 22.19 or newer (the version is in `.node-version`).
- JDK 17.
- The Android SDK, for the TV app. Android Studio installs it.

## Setup

```sh
bun install
bun run dev                  # web dashboard on http://localhost:3000
cd android && ./gradlew test # Android unit tests
```

Install the Playwright browsers once, before the end-to-end tests:

```sh
bunx playwright install chromium
```

## Where things live

| path                  | What it is                                                               |
| --------------------- | ------------------------------------------------------------------------ |
| `android/`            | The Android TV app.                                                      |
| `apps/web`            | The web dashboard and the ingest API.                                    |
| `apps/docs`           | The Blume docs site.                                                     |
| `packages/schema`     | The `streamtrack-tv` npm package: the sync payload and pairing contract. |
| `supabase/migrations` | SQL for the database, with row level security.                           |
| `design/`             | Architecture and design notes.                                           |

## Checks

```sh
bun run check       # format, lint, typecheck and unit tests with coverage
bun run build       # schema package and web app
bun run test:e2e    # Playwright tests of the web app
cd android && ./gradlew test lint koverVerify spotlessCheck
```

CI runs all of them on every pull request.

## CI

- `ci.yml` runs the web, docs and Android checks, plus the version check (`bun run check:versions`) and its script tests (`bun run test:scripts`). The Android job runs detekt. A `changes` job reads which paths a pull request touches and skips the jobs it does not need: an Android-only change skips the web, docs and e2e jobs, and a docs-only change skips the Android job. A push to `main`, or a change to a workflow file or the root `package.json`, `bun.lock` or `.node-version`, runs every job. Skipped jobs count as passing, so the required checks always report.
- `ci.yml` also builds and tests `packages/schema` on Node 20, the lowest version its `engines` field allows.
- `security.yml` scans for committed secrets on every push and pull request, and once a week on `main`. It reviews dependencies on pull requests. A new dependency with a high severity advisory fails the review.
- `lint-workflows.yml` runs `actionlint` and `zizmor` over `.github/workflows/` when a workflow file changes and weekly. Put a `zizmor: ignore` comment next to a step only with a reason in the same comment.
- `codeql.yml` analyses JavaScript and TypeScript, and Kotlin (the Android app is built for it), on pull requests, on pushes to `main` and weekly.
- `.github/CODEOWNERS` requests the maintainer's review for every change, and for changes under `.github/` and `supabase/migrations/`.

Run the same checks locally:

```sh
cd android && ./gradlew detekt         # static analysis
bun run check:versions                  # schema, app and changelog versions agree
bun run test:scripts                    # tests for the version check
gitleaks detect --config .gitleaks.toml # secret scan of the history, needs gitleaks installed
```

Detekt findings that need a refactor are listed in `android/config/detekt/baseline.xml`. A new entry in that file needs a reason in the pull request. Fix anything cheap instead of baselining it.

`.gitleaks.toml` allows the illustrative values in the API reference. Every allowlist entry needs a `description` that says why the value is not a credential.

Permissions and pinning:

- Every workflow declares `permissions:` at the top, with `contents: read`. A job widens its token only where it needs to, such as `security-events: write` for CodeQL.
- Third-party actions are pinned to a full commit SHA with the release tag in a comment, for example `actions/checkout@<sha> # v7`. Dependabot updates the SHA and the comment together.
- Checkouts set `persist-credentials: false`, so a later step cannot reuse the checkout's token by accident.
- Release jobs restore no package or build caches, so a cache written by another run cannot reach a published file.

The gitleaks action is free for repositories on a personal account. If the repository moves to an organization, the action needs a `GITLEAKS_LICENSE` secret, or the job can run the pinned gitleaks binary instead.

## Demo mode

Demo mode shows every dashboard screen with seeded data, so you can look at the UI without a TV or a Supabase project. Start the dev server with `bun run dev` and open `/demo`.

## Conventions

- TypeScript strict. Run `bun run format` before you commit. Prettier handles the formatting.
- Every behavior change comes with a test.
- Add a line under `## [Unreleased]` in `CHANGELOG.md` for anything users will notice.
- Changes to the sync payload or the pairing contract change `packages/schema`. Keep the Android app and the web app in step with them.
- Commit messages are short imperative sentences in sentence case, such as `Add pairing code expiry to the dashboard`. No period at the end.

## Pull requests

- Use the pull request template and tick every box that applies.
- Keep one change per pull request.
- Say what you tested, and how, in the description.

## Releasing

A release is a tag that matches the version in `packages/schema/package.json` and `APP_VERSION_NAME` in `android/gradle.properties`, with a section for that version in `CHANGELOG.md`. The release workflow builds the signed APK and the signed Android App Bundle (`.aab`), creates the GitHub release and publishes the npm package. The GitHub release carries the APK, the App Bundle, the R8 mapping file (`StreamTrackTV-<version>-mapping.txt`, which turns the names in an obfuscated crash trace back into class and method names), a `.sha256` checksum for each of them, a build provenance attestation for the APK, the App Bundle and the mapping file (`gh attestation verify StreamTrackTV-<version>.apk --repo jantursky/StreamTrackTV`, and the same for the other two), and two CycloneDX SBOMs, one for the npm package and one for the Android app's runtime dependencies.

To check the release pipeline before tagging, start the Release workflow by hand on a branch (Actions, Release, Run workflow). It runs the same checks and builds the signed APK, App Bundle and mapping file, which are kept as a workflow artifact for three days. A manual run publishes nothing: no npm package, no GitHub release.

Before the first release, set up these once:

- Repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` (see `android/README.md`).
- A GitHub environment named `npm`.
- The `streamtrack-tv` package on npm. npm only lets you add a trusted publisher to a package that exists, so publish the first version by hand with `npm publish --access public` from `packages/schema`, then add the trusted publisher (this repository, workflow `release.yml`, environment `npm`) in the package settings. Later tags publish through the workflow.

## License

By contributing you agree that your contributions are licensed under the MIT license.
