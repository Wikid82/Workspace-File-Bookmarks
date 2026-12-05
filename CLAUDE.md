# Workspace File Bookmarks

A VS Code extension (single-file `extension.ts`, esbuild-bundled) that lets
users bookmark files across a multi-root/multi-repo workspace.

## Workflow

Feature work happens on `feature/**` branches, one PR per feature. A PR may
be split into multiple commits, but never merge a feature that isn't
complete — don't land it half-done. If a task spans multiple features, split
it into multiple PRs (one per feature) rather than combining them into one.
`development` batches dependency updates so a merge into
`main` doesn't trigger a release per commit. `main` is only touched directly
for CI fixes or hotfixes, which then propagate back down to `development` via
the `propagate-main-to-development` workflow. `promote-dev-to-main` opens a
weekly PR the other direction once `development`'s CI is green. release-please
drives versioning and publishing off Conventional Commit prefixes on `main`.

Commit-prefix conventions (applies to PR titles, and to local commits so a
bundled promotion still parses):

- `deps:` for any dependency bump — Renovate emits this automatically
  (`.github/renovate.json` → `semanticCommitType: deps`). It cuts a patch
  release and lands in the changelog's "Dependencies" section, which is the
  point: a vuln fix in a bundled dependency should ship a new version.
- `chore:` for dependency bumps that don't affect the bundled extension —
  GitHub Actions digest pins, CI-only tooling. Non-releasable by design.
- `ci:` for `.github/workflows/*`, `build:` for build-tooling changes that
  aren't dep bumps, `docs:` for docs-only. All non-releasable.
- `feat:` / `fix:` for actual product changes, as normal.
- Only `feat:`, `fix:`, `perf:`, `deps:`, and breaking changes (`!` /
  `BREAKING CHANGE:`) trigger a release — `release-please-config.json` →
  `changelog-sections` defines the set (a type listed there without
  `"hidden": true` is release-triggering; that's why `deps` bumps a version
  and `chore`/`ci` don't).

## Git and Commit Guidelines

- Do not append boilerplate text, disclaimers, or watermarks such as
  "Claude Code helped produce this change." to commit messages, pull
  request descriptions, or summaries.
- Keep pull request summaries strictly focused on the changes introduced.

## Claude Code Attribution

Commits and PRs may note that Claude Code was used (e.g. `Co-Authored-By:
Claude ...` / "Generated with Claude Code"), but never include a
`claude.ai/code/session_...` link or other session/account-identifying
detail. `.claude/settings.json` sets `attribution.sessionUrl: false` to
enforce this — don't override it locally to re-enable session links.

## Definition of Done

Every change is expected to clear this bar before it's mergeable:

- **CI clean.** `npm run lint` (`npm run lint:types` — `tsc --noEmit` —
  followed by `npm run lint:style` — `eslint .`), `npm run format:check`,
  `npm run test`, `npm run build`, and `npm run test:e2e` all pass — see
  `.github/workflows/ci.yml`. `lefthook` runs the same lint/format checks and
  the unit suite locally on `pre-commit` against staged files (installed
  automatically via the `postinstall` script after `npm install`; see
  `lefthook.yml`), so most of this is caught before it ever reaches CI.
- **Unit coverage ≥85%, both patch and project.** Codecov enforces this on
  every PR (`codecov.yml`: `project` and `patch`, both `target: 85%,
  threshold: 1%`), reported from `npm run test:coverage` (vitest + v8,
  `vitest.config.mts` mirrors the same 85% thresholds so a local run fails
  the same way CI's will). Before pushing, run
  `scripts/local-patch-report.sh` to check the *patch* number locally — it
  diffs your branch against `origin/development`, regenerates a fresh
  coverage profile, and reports the same changed-lines coverage number
  Codecov's patch gate computes, so a real gap shows up before a CI
  round-trip instead of after. Write real tests that close gaps for real —
  no padding, no vacuous assertions just to move a number.
- **New features carry e2e coverage, not just unit tests.** Unit tests
  (vitest, against `test/vscode-mock.ts`) cover logic in isolation;
  `test/e2e/*.test.ts` (mocha, via `@vscode/test-cli` + `@vscode/test-electron`)
  runs the real, built extension inside an actual VS Code Extension
  Development Host — real command registration, real tree view, real
  `workspaceState`. Any new user-facing command or tree behavior needs both:
  a unit test for the logic and an e2e test exercising it end-to-end through
  the real `vscode` API. Run locally with `npm run test:e2e` (builds the
  extension, bundles `test/e2e/**` with esbuild, then launches the test
  host — needs a display or `xvfb-run` on headless Linux).
- **Security scanning clean.** CodeQL (code and workflows) and
  `.github/workflows/security-scan.yml` run on pushes and PRs: Semgrep blocks
  on ERROR, OSV-Scanner on CVSS 7.0+ and malicious packages, Grype and Trivy
  on High/Critical, zizmor on High. `npx audit-ci` in CI and `npm audit
  --audit-level=high` (via `scripts/wfb_dep_update.sh`) gate on High/Critical.
  All of this is CI only, not `lefthook`.
- **Known vulnerabilities are public.** Every known finding is listed in
  `SECURITY.md`, whatever its severity. Suppress only findings with no usable
  fix, in `.grype.yaml` / `.trivyignore.yaml` / `osv-scanner.toml` /
  `audit-ci.json`, with a reason and review date. Indirect dependencies may be
  bumped by minor or patch to pick up a fix; don't force a major bump on them
  (e.g. via `overrides`) — wait for the parent package to move.
