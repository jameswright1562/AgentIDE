#!/bin/bash
# Run by the git hooks (.githooks/post-commit and post-merge) with the commit to compare HEAD against.
# When the extension's code changed, it rebuilds and reinstalls the tutor in your everyday VS Code in the
# background, so committing never waits for it. What happened goes to .git/agentide-install.log.
root=$(git rev-parse --show-toplevel)
gitdir=$(git rev-parse --absolute-git-dir)
git diff --name-only "$1" HEAD 2>/dev/null | grep -qE '^(vscode/|src/(core|shared|main)/)' || exit 0

pending="$gitdir/agentide-install.pending"
lock="$gitdir/agentide-install.lock"
touch "$pending"
# Already building (a rebase or several quick commits): that run sees the flag and builds again at the end.
mkdir "$lock" 2>/dev/null || exit 0

(
  while :; do
    while [[ -e $pending ]]; do
      rm -f "$pending"
      echo "=== $(date '+%F %T') $(git -C "$root" log -1 --format='%h %s')"
      # a login shell, so a commit made from an app (VS Code, Claude) still finds node and code
      /bin/zsh -lc '"$0"' "$root/vscode/scripts/install-local.sh" || echo "=== install failed (see above)"
    done
    rmdir "$lock"
    # a commit that arrived while the lock was being released
    [[ -e $pending ]] && mkdir "$lock" 2>/dev/null && continue
    break
  done
) >>"$gitdir/agentide-install.log" 2>&1 </dev/null &
