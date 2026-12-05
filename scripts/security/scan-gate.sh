#!/usr/bin/env bash
# Findings gate for the scanners in .github/workflows/security-scan.yml.
#
# Usage: scan-gate.sh <semgrep|grype|trivy|osv|zizmor> <report.json>
#
# Reads the scanner's native JSON report and prints every blocking finding:
#   semgrep  severity ERROR (or the newer HIGH / CRITICAL labels)
#   grype    severity High or Critical
#   trivy    severity HIGH or CRITICAL (vulnerabilities and secrets)
#   osv      CVSS 7.0 or higher, and any malicious-package (MAL-) advisory
#   zizmor   severity High
#
# Exit codes: 0 no blocking findings, 1 blocking findings, 2 the report is
# missing or not shaped like that scanner's output (never treated as clean).
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <semgrep|grype|trivy|osv|zizmor> <report.json>" >&2
  exit 2
fi

tool="$1"
report="$2"

# jq programs below are single-quoted on purpose.
# shellcheck disable=SC2016
case "$tool" in
  semgrep)
    shape='(.results | type) == "array"'
    filter='.results[]
      | select(.extra.severity | ascii_upcase | IN("ERROR", "HIGH", "CRITICAL"))
      | "\(.extra.severity) \(.check_id) \(.path):\(.start.line)"'
    ;;
  grype)
    shape='(.matches | type) == "array"'
    filter='.matches[]
      | select(.vulnerability.severity | ascii_upcase | IN("HIGH", "CRITICAL"))
      | "\(.vulnerability.severity) \(.vulnerability.id) \(.artifact.name)@\(.artifact.version) fixed-in=\(.vulnerability.fix.versions // [] | join(","))"'
    ;;
  trivy)
    # Trivy omits .Results entirely when it has nothing to report.
    shape='(.SchemaVersion | type) == "number"'
    filter='.Results[]? as $r
      | (
          ($r.Vulnerabilities[]?
            | select(.Severity | IN("HIGH", "CRITICAL"))
            | "\(.Severity) \(.VulnerabilityID) \(.PkgName)@\(.InstalledVersion) fixed-in=\(.FixedVersion // "") (\($r.Target))"),
          ($r.Secrets[]?
            | select(.Severity | IN("HIGH", "CRITICAL"))
            | "\(.Severity) secret:\(.RuleID) \($r.Target):\(.StartLine)")
        )'
    ;;
  osv)
    # OSV-Scanner writes "results": [] when there is nothing to report.
    shape='(.results | type) == "array"'
    filter='.results[].packages[] | .package as $p | .groups[]
      | select(((.max_severity // "") | if . == "" then 0 else tonumber end) >= 7
          or any(.ids[]; startswith("MAL-")))
      | "cvss=\(.max_severity) \(.ids | join(",")) \($p.name)@\($p.version)"'
    ;;
  zizmor)
    shape='type == "array"'
    filter='.[]
      | select(.determinations.severity == "High")
      | "High \(.ident) \(.locations[0].symbolic.key.Local.given_path // "")"'
    ;;
  *)
    echo "unknown scanner: $tool" >&2
    exit 2
    ;;
esac

if [ ! -s "$report" ] || ! jq -e "$shape" "$report" >/dev/null 2>&1; then
  echo "ERROR: $tool report missing or malformed: $report" >&2
  exit 2
fi

if ! findings="$(jq -r "$filter" "$report")"; then
  echo "ERROR: could not evaluate $tool report: $report" >&2
  exit 2
fi

if [ -n "$findings" ]; then
  echo "$tool: blocking findings:"
  echo "$findings"
  exit 1
fi

echo "$tool: no blocking findings"
