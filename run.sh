#!/usr/bin/env bash
# jobsimple runner — fills a job application form from person-data.
# Asks you in the terminal when it doesn't know what to do.
# NEVER clicks Submit Application — you click it yourself after review.
#
# Usage:
#   ./run.sh <url>                    fill one application
#   ./run.sh --file urls.txt          fill many (one URL per line, # for comments)
#   ./run.sh --urls "url1,url2,..."   fill many (comma-separated)
#   ./run.sh <url> --no-gap           skip the 30-60s wait between URLs (dev only)
#   ./run.sh <url> --headless         run browser headless
#
# Anything else after the URL is passed through to the CLI as-is.

set -e

# Resolve to project root so this works from anywhere.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Sanity: are deps installed?
if [ ! -d node_modules ]; then
  echo "[run.sh] node_modules missing — running npm install + patchright chromium..."
  npm install
  npx patchright install chromium
fi

# Sanity: is .env present? (X8NOTE_API_KEY is needed when the agent calls
# archive_page with notebook="jobdescription".)
if [ ! -f .env ]; then
  echo "[run.sh] warning: .env not found. archive_page may fail when using the jobdescription notebook." >&2
fi

# Print what we're about to do.
if [ $# -eq 0 ]; then
  echo "usage: $0 <url> [more flags]"
  echo "       $0 --file urls.txt"
  echo "       $0 --urls \"url1,url2\""
  exit 2
fi

echo "[run.sh] launching: npm run start -- $*"
exec npm run start -- "$@"
