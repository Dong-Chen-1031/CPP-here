#!/usr/bin/env bash
# Prints "<id> <name>" of the newest matching artifact of our own runs (not a fork's).
set -euo pipefail

main=false
if [ "${1-}" = --main ]; then
    main=true
    shift
fi
want=${1:?usage: find-clangd-artifact.sh [--main] <name> | --newest}

query="repos/$GITHUB_REPOSITORY/actions/artifacts?per_page=100"
if [ "$want" != --newest ]; then query="$query&name=$want"; fi

candidates=$(gh api --paginate "$query" --jq '.artifacts[]' | jq -rs '
    [.[] | select((.expired | not) and (.name | startswith("clangd-wasm-"))
        and .workflow_run.head_repository_id == .workflow_run.repository_id)]
    | sort_by(.created_at) | reverse
    | .[] | "\(.id) \(.workflow_run.id) \(.name)"')

while read -r id run name; do
    [ -n "$id" ] || continue
    if gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run" | jq -e --argjson main "$main" '
        .repository.id == .head_repository.id
        and (.event == "push" or .event == "workflow_dispatch")
        and .path == ".github/workflows/clangd-wasm.yml"
        and .actor.login != "dependabot[bot]"
        and (($main | not) or .head_branch == "main")' >/dev/null; then
        echo "$id $name"
        exit 0
    fi
    echo "Skipped $name ($id): run $run is not clangd-wasm.yml pushed or started by hand in this repository$([ "$main" = true ] && echo ", on main")." >&2
done <<<"$candidates"
