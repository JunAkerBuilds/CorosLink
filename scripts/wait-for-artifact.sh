#!/usr/bin/env bash
# Waits until GitHub lists artifact $ARTIFACT_ID for this workflow run, so SignPath can find it.
# SignPath's connector asks for it straight after actions/upload-artifact, and GitHub's listing can lag
# ("There is no published artifact with id …"). Needs GH_TOKEN with actions: read.
set -euo pipefail
for _ in $(seq 1 60); do
  if gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/artifacts?per_page=100" --jq '.artifacts[].id' | grep -qx "$ARTIFACT_ID"; then
    sleep 5 # listed for us; give the other replicas a moment too
    exit 0
  fi
  sleep 2
done
echo "GitHub never listed artifact $ARTIFACT_ID for run $GITHUB_RUN_ID" >&2
exit 1
