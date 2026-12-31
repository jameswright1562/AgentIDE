#!/bin/bash
# Builds the tutor and installs it into your everyday VS Code. The git hooks in ../../.githooks run this
# after every commit or pull that changes the extension's code; run it yourself any time (npm run install:local).
#
# Each build gets its own version, <major>.<minor>.<number of commits>, so VS Code sees an update and offers
# "Restart Extensions" (or restarts it by itself when the setting extensions.autoRestart is on).
# package.json is left as it is.
set -euo pipefail
cd "$(dirname "$0")/.." # vscode/

# vsce leaves files out of the package under Node 26 (see README): use Node 22
if [[ "$(node --version 2>/dev/null)" != v22.* ]]; then
  n22=$(ls -d "$HOME"/.nvm/versions/node/v22.* 2>/dev/null | sort -V | tail -1 || true)
  [[ -n $n22 ]] && PATH="$n22/bin:$PATH"
fi

version=$(scripts/version.sh)
vsix="${TMPDIR:-/tmp}/agentide-tutor-$version.vsix"
code=$(command -v code || echo "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code")

new_id='jameswright.agentide'
old_ids=('agentide.agentide-tutor' 'jameswright.agentide-tutor')

echo "Building AgentIDE Tutor $version with Node $(node --version)"
node esbuild.mjs --production
npx vsce package "$version" --no-update-package-json --target darwin-arm64 --skip-license --allow-missing-repository --out "$vsix"
# Older publisher and package names gave other extension ids; remove those copies.
for old_id in "${old_ids[@]}"; do
  if "$code" --list-extensions 2>/dev/null | grep -qx "$old_id"; then
    "$code" --uninstall-extension "$old_id" >/dev/null 2>&1 || true
  fi
done
"$code" --install-extension "$vsix" --force
# The same build for every other VS Code profile that has the tutor. A new window takes the profile of the
# window last used, and windows opened for Claude Code or OpenCode should run this build too.
profiles=$(node -e 'try { for (const p of require(process.argv[1]).userDataProfiles ?? []) console.log(p.name) } catch {}' \
  "$HOME/Library/Application Support/Code/User/globalStorage/storage.json")
while IFS= read -r profile; do
  [[ -n $profile ]] || continue
  install=
  extensions=$("$code" --list-extensions --profile "$profile" 2>/dev/null || true)
  for old_id in "${old_ids[@]}"; do
    if grep -qx "$old_id" <<< "$extensions"; then
      "$code" --uninstall-extension "$old_id" --profile "$profile" >/dev/null 2>&1 || true
      install=1
    fi
  done
  if grep -qx "$new_id" <<< "$extensions"; then
    install=1
  fi
  if [[ -n $install ]]; then
    "$code" --install-extension "$vsix" --force --profile "$profile" >/dev/null \
      && echo "Also installed in the \"$profile\" profile" \
      || echo "Could not install in the \"$profile\" profile"
  fi
done <<< "$profiles"
rm -f "$vsix"
# Keep Claude Code and OpenCode connected to the Plan view: the launcher they start, their MCP registration
# and the agentide-plans skill (it changes only what is out of date; see src/agent-link/setup.ts)
node dist/agentide-mcp.js --setup || echo "Could not connect Claude Code / OpenCode (see above)"
echo "Installed AgentIDE Tutor $version. In VS Code, choose Restart Extensions (or reload the window) to use it."
