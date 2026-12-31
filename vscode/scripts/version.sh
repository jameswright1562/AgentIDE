#!/bin/bash
# The version a build gets: <major>.<minor> from package.json, then the number of commits. install-local.sh
# and the release workflow both use it, so a published release and your local build of the same commit
# have the same version, and VS Code never swaps your newer local build for an older release.
set -euo pipefail
cd "$(dirname "$0")/.." # vscode/
base=$(node -p 'require("./package.json").version.split(".").slice(0, 2).join(".")')
echo "$base.$(git rev-list --count HEAD)"
