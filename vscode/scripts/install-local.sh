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

base=$(node -p 'require("./package.json").version.split(".").slice(0, 2).join(".")')
version="$base.$(git rev-list --count HEAD)"
vsix="${TMPDIR:-/tmp}/agentide-tutor-$version.vsix"
code=$(command -v code || echo "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code")

echo "Building AgentIDE Tutor $version with Node $(node --version)"
node esbuild.mjs --production
npx vsce package "$version" --no-update-package-json --target darwin-arm64 --skip-license --allow-missing-repository --out "$vsix"
"$code" --install-extension "$vsix" --force
rm -f "$vsix"
# Keep Claude Code and OpenCode connected to the Plan view: the launcher they start, their MCP registration
# and the agentide-plans skill (it changes only what is out of date; see src/agent-link/setup.ts)
node dist/agentide-mcp.js --setup || echo "Could not connect Claude Code / OpenCode (see above)"
echo "Installed AgentIDE Tutor $version. In VS Code, choose Restart Extensions (or reload the window) to use it."
