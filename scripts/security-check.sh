#!/usr/bin/env bash
# Look for leaked API keys and vulnerable packages. Prints rule names and file paths, never key values.
# Needs gitleaks (brew install gitleaks). Run: npm run security
set -uo pipefail
cd "$(dirname "$0")/.."
status=0
echo "== Leaked keys in git history (all branches)"
gitleaks git --redact=100 --no-banner --log-opts="--all" . || status=1
echo "== Leaked keys in files git would commit (.env and build output are ignored)"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
git ls-files -co --exclude-standard -z | rsync -a --from0 --files-from=- . "$tmp/"
gitleaks dir --redact=100 --no-banner "$tmp" || status=1
echo "== Vulnerable production packages"
npm audit --omit=dev || status=1
exit $status
