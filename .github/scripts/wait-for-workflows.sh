#!/usr/bin/env bash
# Waits for the runs of the given workflows that the push of $GITHUB_SHA to
# this branch started, and fails unless all of them passed. The first one has
# to have started; the others are waited for only if they did, since a path
# filter may have kept them from starting.
set -euo pipefail

required=${1:?usage: wait-for-workflows.sh <workflow.yml> [<workflow.yml>...]}
paths=$(printf '.github/workflows/%s\n' "$@" | jq -R . | jq -sc .)

waited=0
while :; do
    runs=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs?head_sha=$GITHUB_SHA&event=push&per_page=100" | jq \
        --argjson paths "$paths" --arg branch "$GITHUB_REF_NAME" '
        .workflow_runs
        | map(select(.head_branch == $branch and (.path | IN($paths[]))))
        | group_by(.workflow_id) | map(max_by(.run_number))
        | map({name, path, status, conclusion, url: .html_url})')

    if ! jq -e --arg path ".github/workflows/$required" 'any(.[]; .path == $path)' <<<"$runs" >/dev/null; then
        if [ "$waited" -ge 300 ]; then
            echo "::error::$required did not start for $GITHUB_SHA"
            exit 1
        fi
        echo "Waiting for $required to start"
    elif jq -e 'any(.[]; .status != "completed")' <<<"$runs" >/dev/null; then
        echo "Waiting for: $(jq -r '[.[] | select(.status != "completed") | .name] | join(", ")' <<<"$runs")"
    else
        jq -r '.[] | "\(.name): \(.conclusion)"' <<<"$runs"
        failed=$(jq -r '.[] | select(.conclusion | IN("success", "skipped", "neutral") | not) | "\(.name): \(.conclusion) \(.url)"' <<<"$runs")
        if [ -z "$failed" ]; then exit 0; fi
        while IFS= read -r line; do echo "::error::$line"; done <<<"$failed"
        exit 1
    fi
    sleep 15
    waited=$((waited + 15))
done
