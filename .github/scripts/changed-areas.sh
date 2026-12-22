#!/usr/bin/env bash
# Prints "<area>=true|false" for each part of the repository that ci.yml checks.
set -euo pipefail

# main is compared with its last green run, so the next run makes up for a
# failed or cancelled one. Everything else is compared with main.
case "$GITHUB_EVENT_NAME $GITHUB_REF" in
    "push refs/heads/main")
        base=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1" \
            --jq '.workflow_runs[0].head_sha // empty')
        ;;
    workflow_dispatch*) base= ;;
    *) base=$(git merge-base origin/main HEAD || true) ;;
esac

all=false
if [ -z "$base" ] || ! git merge-base --is-ancestor "$base" HEAD || ! git diff --quiet "$base" HEAD -- .github; then
    all=true
fi
echo "Compared with ${base:-nothing}, everything: $all" >&2

area() {
    local name=$1
    shift
    if [ "$all" = true ] || ! git diff --quiet "$base" HEAD -- "$@"; then
        echo "$name=true"
    else
        echo "$name=false"
    fi
}

js=(package.json bun.lock bunfig.toml .prettierrc .prettierignore .editorconfig)

area backend backend docker .dockerignore
area builder builder backend/assets/worker.js backend/utils/stdcxx.py frontend/src/config/runLimits.ts
area extension extensions "${js[@]}"
area frontend frontend i18n docker .dockerignore clangd-wasm builder/docker/inner/bits "${js[@]}"
# What test/browser runs: the compiler, and the build and run flow around it.
area compiler frontend/src/compiler frontend/src/service frontend/src/store frontend/src/config/runLimits.ts \
    frontend/scripts frontend/test/browser builder/docker/inner/bits builder/docker/cpp-here-build \
    builder/test/regression package.json bun.lock
