# Security Policy

## Supported Versions

Security fixes are released for the latest minor line only.

| Version         | Supported |
| --------------- | --------- |
| 1.13.x (latest) | Yes       |
| Older           | No        |

## Reporting a Vulnerability

Report vulnerabilities privately through
[GitHub private vulnerability reporting](https://github.com/Wikid82/Workspace-File-Bookmarks/security/advisories/new).
Please do not open a public issue, pull request or discussion for a suspected vulnerability.

Include a description, reproduction steps, an impact assessment and, where possible, a
non-destructive proof of concept.

- We will acknowledge your report within **48 hours**.
- We will provide a remediation timeline within **7 days**.
- Please allow **90 days** from the initial report before public disclosure.
- Reporters are credited in release notes, with their consent.
- We do not pursue legal action against good-faith security researchers.

## Scope

Bookmarks are stored in VS Code's workspace state. Areas of particular interest are importing
bookmark files, and how stored URIs are opened, revealed and copied.

The extension declares no runtime dependencies: the published bundle is built from `extension.ts`,
which imports only the `vscode` API.

## Known vulnerabilities

As of 2026-12-05, from `npm audit`. Nothing is suppressed.

| ID | Package | Version | Severity | Fix status | Ships to users | Suppressed | Reason | Review by |
| -- | ------- | ------- | -------- | ---------- | -------------- | ---------- | ------ | --------- |
| GHSA-3g3m-2fjr-6pw4 (CVE-2026-118773) | glob | 10.5.0 | Moderate | Fixed in 13.0.7; installed through development tools still on older majors | No (development only) | No | Below the blocking threshold | n/a |
| GHSA-c6wh-w8c3-cv3g (CVE-2026-144291) | glob | 10.5.0, 13.0.7 | Moderate | Fixed in 14.0.6; installed through development tools still on older majors | No (development only) | No | Below the blocking threshold | n/a |
| GHSA-qxr8-q827-836c (CVE-2026-137196) | glob | 13.0.7 | Moderate | Fixed in 14.0.6; installed through development tools still on older majors | No (development only) | No | Below the blocking threshold | n/a |
| GHSA-c859-jr93-m5j4 (CVE-2026-140006) | minimatch | 9.0.9, 10.2.6 | Moderate | Fixed in 11.0.8; installed through development tools still on older majors | No (development only) | No | Below the blocking threshold | n/a |
| GHSA-g3hv-75wg-m249 (CVE-2026-118764) | minimatch | 9.0.9, 10.2.6 | Moderate | Fixed in 11.0.1; installed through development tools still on older majors | No (development only) | No | Below the blocking threshold | n/a |

This list is maintained by hand and reflects the date above. Newer results appear in each run of the
[Security Scan workflow](https://github.com/Wikid82/Workspace-File-Bookmarks/actions/workflows/security-scan.yml).

### How findings are listed and suppressed

1. Every known finding gets a row above, at every severity, whether or not it blocks CI.
2. If a usable fix exists, the dependency is upgraded. It is not suppressed.
3. A blocking finding with no available fix may be suppressed in `.grype.yaml`,
   `.trivyignore.yaml`, `osv-scanner.toml` or `audit-ci.json`, with a reason and a review date.
4. CI fails if a suppressed ID has no row in this section, or its review date has passed.
5. Rows and suppressions are removed once a fixed version is in use.

## Security Scanning

| Scanner | What it checks | Fails the build on |
| ------- | -------------- | ------------------ |
| CodeQL | Static analysis of the code and workflows | See the CodeQL workflow |
| Semgrep | Static analysis and committed secrets | ERROR (high) severity |
| OSV-Scanner | Vulnerable and malicious npm packages | CVSS 7.0+, or malicious package |
| Grype | Vulnerable dependencies | High and Critical |
| Trivy (filesystem mode) | Vulnerable dependencies and secrets | High and Critical |
| zizmor | GitHub Actions workflow risks | High |
| `audit-ci` | `npm audit` results | High and Critical |
| Gitleaks | Committed secrets | Any finding |

Scanner results from `security-scan.yml` and CodeQL are uploaded to GitHub code scanning.
Development dependencies are included in the dependency scans.

### Scanner integrity

| Scanner | Check before it runs in `security-scan.yml` |
| ------- | ------------------------------------------- |
| Trivy | `cosign verify` on the digest-pinned image |
| Grype | `cosign verify-blob` on the signed release checksums, then SHA-256 of the tarball |
| OSV-Scanner | `cosign verify-blob-attestation` of its SLSA provenance |
| zizmor | `gh attestation verify` of the release tarball |
| Semgrep | Digest-pinned image; no signature check |
