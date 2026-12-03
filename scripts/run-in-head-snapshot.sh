#!/usr/bin/env bash
# Run a command from an exported snapshot of one exact commit instead of the
# live working tree, so edits made while a long release gate runs cannot change
# what the gate tests. The result is about the commit, and nothing else.
#
#   scripts/run-in-head-snapshot.sh -- <command> [args...]
#
# The commit is BCOFFENSE_GATE_COMMIT (a full 40-hex SHA, used by the deploy
# script so the gate tests exactly the commit it will ship) or else HEAD. The
# snapshot is `git archive` output: tracked files at that commit only, no .git
# directory and none of the working tree's untracked or modified files.
# Gitignored dependencies (node_modules, tests/node_modules) are symlinked in
# from the main checkout; they are never part of the commit.
#
# Gate artifacts and the flake log are written back to the main checkout's
# .gate-artifacts through BCOFFENSE_GATE_ARTIFACT_ROOT. The snapshot is removed
# on every exit path, including failure and SIGINT/SIGTERM. The command's exit
# status is returned unchanged; any setup problem is a non-zero exit (fail
# closed).
set -euo pipefail

if [[ "${1:-}" != "--" || $# -lt 2 ]]; then
  printf 'usage: %s -- <command> [args...]\n' "${0##*/}" >&2
  exit 2
fi
shift

repo_root="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$repo_root"

# The launchers' test-only seams must never reach a real gate run.
unset BCOFFENSE_TEST_ONLY_PLAYWRIGHT_CLI BCOFFENSE_TEST_ONLY_SETTLE_MS

requested="${BCOFFENSE_GATE_COMMIT:-HEAD}"
if [[ "$requested" != HEAD && ! "$requested" =~ ^[0-9a-f]{40}$ ]]; then
  printf 'Release gate snapshot refused: BCOFFENSE_GATE_COMMIT must be a full 40-character SHA (got "%s").\n' "$requested" >&2
  exit 1
fi
if ! commit="$(git rev-parse --verify --quiet "${requested}^{commit}")"; then
  printf 'Release gate snapshot refused: cannot resolve %s to a commit.\n' "$requested" >&2
  exit 1
fi
if [[ "$requested" != HEAD && "$commit" != "$requested" ]]; then
  printf 'Release gate snapshot refused: %s resolved to %s.\n' "$requested" "$commit" >&2
  exit 1
fi

artifact_root="${BCOFFENSE_GATE_ARTIFACT_ROOT:-$repo_root/.gate-artifacts}"
mkdir -p "$artifact_root"
flake_log="$artifact_root/flakes.log"
flakes_before=0
if [[ -f "$flake_log" ]]; then
  flakes_before="$(wc -l < "$flake_log" | tr -d '[:space:]')"
fi

snapshot="$(mktemp -d "${BCOFFENSE_GATE_SNAPSHOT_PARENT:-${TMPDIR:-/tmp}}/bcoffense-gate-XXXXXX")"
child_pid=""
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ -n "$child_pid" ]] && kill -0 "$child_pid" 2>/dev/null; then
    kill -TERM "$child_pid" 2>/dev/null || true
    wait "$child_pid" 2>/dev/null || true
  fi
  # Symlinked dependencies are unlinked by rm, never followed.
  [[ -n "$snapshot" && -d "$snapshot" ]] && rm -rf "$snapshot"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

git archive --format=tar "$commit" | tar -x -C "$snapshot"
# Provenance marker; release-quality-gate.sh refuses to run without it.
printf '%s\n' "$commit" > "$snapshot/.gate-snapshot-commit"

for dependency_dir in node_modules tests/node_modules; do
  if [[ -d "$repo_root/$dependency_dir" && ! -e "$snapshot/$dependency_dir" ]]; then
    mkdir -p "$(dirname "$snapshot/$dependency_dir")"
    ln -s "$repo_root/$dependency_dir" "$snapshot/$dependency_dir"
  fi
done

printf '[gate-snapshot] commit %s\n[gate-snapshot] snapshot %s (working-tree edits cannot affect this run)\n' "$commit" "$snapshot"

export BCOFFENSE_GATE_COMMIT="$commit"
export BCOFFENSE_GATE_ARTIFACT_ROOT="$artifact_root"
export BCOFFENSE_FLAKE_LOG="$flake_log"

set +e
( cd "$snapshot" && exec "$@" ) &
child_pid=$!
wait "$child_pid"
status=$?
set -e
child_pid=""

head_after="$(git rev-parse HEAD 2>/dev/null || true)"
if [[ "$commit" != "$head_after" ]]; then
  printf '[gate-snapshot] note: HEAD moved to %s during the run; this result is for %s only.\n' "${head_after:-unknown}" "$commit" >&2
fi

if [[ -f "$flake_log" ]]; then
  new_flakes="$(tail -n +"$((flakes_before + 1))" "$flake_log" || true)"
  if [[ -n "$new_flakes" ]]; then
    {
      printf '\n######## FLAKES RECORDED DURING THIS GATE RUN (%s) ########\n' "$flake_log"
      printf '%s\n' "$new_flakes"
      printf '######## the gate passed only because each failing test passed in isolation ########\n\n'
    } >&2
  fi
fi

printf '%s commit=%s exit=%s command=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$commit" "$status" "$*" >> "$artifact_root/gate-runs.log"
printf '[gate-snapshot] %s for commit %s\n' "$([[ $status -eq 0 ]] && echo PASS || echo "FAIL (exit $status)")" "$commit"
exit "$status"
