#!/bin/bash
# Checks a packaged .vsix before the release workflow publishes it: it has the version asked for, the files
# the extension needs and a licence, and the agent SDKs' claude and codex binaries are left out
# (scripts/release.vscodeignore). Usage: scripts/check-vsix.sh <file.vsix> <expected version>
set -euo pipefail
vsix=$1
expected=$2
max_mb=40 # the published build is about 8 MB; much bigger means binaries got back in

fail() {
  echo "check-vsix: $1" >&2
  exit 1
}

files=$(unzip -Z1 "$vsix")

version=$(unzip -p "$vsix" extension/package.json | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version')
[[ $version == "$expected" ]] || fail "version is $version, expected $expected"

for needed in \
  extension/LICENSE.txt \
  extension/dist/extension.js \
  extension/dist/agentide-mcp.js \
  extension/dist/webview.js \
  extension/dist/connections.js \
  extension/node_modules/@anthropic-ai/claude-agent-sdk/package.json \
  extension/node_modules/@openai/codex-sdk/package.json; do
  grep -qxF "$needed" <<<"$files" || fail "$needed is missing"
done

binaries=$(grep -E '^extension/node_modules/(@anthropic-ai/claude-agent-sdk-|@openai/codex-(darwin|linux|win32)-)' <<<"$files" || true)
[[ -z $binaries ]] || fail "the agent binaries got in, starting with $(head -1 <<<"$binaries")"

size_mb=$(($(wc -c <"$vsix") / 1048576))
((size_mb <= max_mb)) || fail "it is ${size_mb} MB (more than ${max_mb} MB)"

echo "check-vsix: $vsix is version $version, ${size_mb} MB, with no agent binaries"
