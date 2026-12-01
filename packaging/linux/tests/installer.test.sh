#!/usr/bin/env bash
# Runs install.sh and uninstall.sh against disposable home folders. Needs a built binary.
# Usage: packaging/linux/tests/installer.test.sh [path to ewer-browser]
set -uo pipefail
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
scripts="$repo/packaging/linux"
binary=${1:-$repo/target/debug/ewer-browser}
[ -x "$binary" ] || { echo "Build the program first: $binary" >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
failed=0
check() { if eval "$2"; then echo "PASS $1"; else echo "FAIL $1"; failed=$((failed + 1)); fi; }

# A release folder, as the archive extracts.
release="$work/release"
mkdir -p "$release"
cp -- "$binary" "$release/ewer-browser"
cp -- "$repo/README.md" "$scripts/deployment.sh" "$scripts/install.sh" "$scripts/uninstall.sh" "$release/"
cp -R -- "$repo/apps/extension/src" "$release/extension"

new_home() {
    home="$work/$1/Dự án 'có' dấu"
    mkdir -p "$home/.config/google-chrome" "$home/.config/chromium"
    root="$home/.local/share/ewer-browser"
    chrome="$home/.config/google-chrome/NativeMessagingHosts/dev.hackid.ewer_browser.json"
    chromium="$home/.config/chromium/NativeMessagingHosts/dev.hackid.ewer_browser.json"
}
run() {
    env -u XDG_DATA_HOME -u XDG_CONFIG_HOME -u CHROME_CONFIG_HOME HOME="$home" bash "$release/$1" >"$work/log" 2>&1
}

new_home fresh
check 'installs' 'run install.sh'
check 'registers both browsers' '[ -f "$chrome" ] && [ -f "$chromium" ]'
check 'allows only the extension' 'grep -q "\"allowed_origins\": \[\"chrome-extension://[a-p]\{32\}/\"\]" "$chrome"'
check 'keeps the token private' '[ "$(stat -c %a "$root/agent.token")" = 600 ] && [ "$(stat -c %a "$root")" = 700 ]'
check 'the launcher runs the program' '"$root/app/ewer-browser-host" --version | grep -q "Ewer Browser"'
check 'the MCP config is valid JSON' 'node -e "JSON.parse(require(\"fs\").readFileSync(process.argv[1]))" "$root/mcp-config.json"'
token=$(cat "$root/agent.token")
mkdir -p "$root/chat" "$root/.previous-1"
check 'updates' 'run install.sh'
check 'an update keeps the token and drops leftovers' '[ "$(cat "$root/agent.token")" = "$token" ] && [ ! -e "$root/.previous-1" ]'
echo x > "$root/app/extra"
check 'refuses to update over an extra file' '! run install.sh && [ -f "$root/app/extra" ]'
check 'refuses to uninstall with an extra file in app' '! run uninstall.sh && [ -f "$chrome" ]'
rm "$root/app/extra"
echo x > "$root/notes.txt"
check 'refuses to uninstall with an extra file' '! run uninstall.sh && [ -f "$root/notes.txt" ] && [ -d "$root/app" ]'
rm "$root/notes.txt"
mkdir -p "$work/outside" && echo keep > "$work/outside/keep"
ln -s "$work/outside" "$root/chat/link"
check 'uninstalls' 'run uninstall.sh'
check 'removes the installation and registrations' '[ ! -e "$root" ] && [ ! -e "$chrome" ] && [ ! -e "$chromium" ]'
check 'never follows a link out of chat' '[ -f "$work/outside/keep" ]'

new_home foreign
mkdir -p "$(dirname "$chrome")" && echo '{"path": "/somewhere/else"}' > "$chrome"
check 'refuses another registration' '! run install.sh && [ ! -e "$root" ]'

new_home occupied
mkdir -p "$root" && echo x > "$root/file"
check 'refuses a folder it does not own' '! run install.sh && [ -f "$root/file" ]'
check 'does not uninstall a folder it does not own' '! run uninstall.sh && [ -f "$root/file" ]'

new_home linked
mkdir -p "$home/.local/share" "$work/elsewhere" && ln -s "$work/elsewhere" "$root"
check 'refuses a linked installation folder' '! run install.sh && [ -z "$(ls -A "$work/elsewhere")" ]'

# A release folder that lost its program is not taken for the source tree.
new_home broken
mv "$release/ewer-browser" "$work/program"
check 'a release without the program asks for the whole archive' '! run install.sh && grep -q "Extract the complete release archive" "$work/log"'
mv "$work/program" "$release/ewer-browser"

# The source tree builds in its root and installs a flat app folder. A stand-in cargo copies
# the built program.
source="$work/source"
mkdir -p "$source/packaging/linux" "$source/apps/extension" "$work/tools"
cp -- "$scripts/deployment.sh" "$scripts/install.sh" "$scripts/uninstall.sh" "$source/packaging/linux/"
cp -R -- "$repo/apps/extension/src" "$source/apps/extension/src"
cp -- "$repo/README.md" "$source/"
: > "$source/Cargo.toml"
printf '#!/bin/sh
mkdir -p target/release && cp "%s" target/release/ewer-browser
' "$(readlink -f "$binary")" > "$work/tools/cargo"
chmod 755 "$work/tools/cargo"
run_source() {
    env -u XDG_DATA_HOME -u XDG_CONFIG_HOME -u CHROME_CONFIG_HOME -u CARGO_TARGET_DIR HOME="$home" PATH="$work/tools:$PATH"         bash "$source/packaging/linux/$1" >"$work/log" 2>&1
}
new_home source
check 'the source tree builds and installs' 'run_source install.sh && [ -x "$root/app/ewer-browser" ] && [ -f "$root/app/README.md" ] && [ -f "$root/app/extension/manifest.json" ] && [ -f "$root/app/extension/background/worker.js" ]'
check 'the source tree uninstalls' 'run_source uninstall.sh && [ ! -e "$root" ]'

[ "$failed" -eq 0 ] || { echo "$failed failed"; cat "$work/log"; exit 1; }
