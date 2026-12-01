#!/usr/bin/env bash
# Install Ewer Browser for this Linux user and register it with Chrome and Chromium.
set -euo pipefail
source_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$source_dir/deployment.sh"
find_layout "$source_dir"

binary="$source_dir/ewer-browser"
if [ ! -f "$binary" ]; then
    $in_source || die 'Extract the complete release archive first.'
    command -v cargo >/dev/null || die 'This folder is the source code. Download the release archive, or install Rust and run install.sh again.'
    (cd "$root_dir" && cargo build --release --locked)
    binary="${CARGO_TARGET_DIR:-$root_dir/target}/release/ewer-browser"
fi
origin=$(extension_origin "$extension_dir/manifest.json")

root="$(data_home)/ewer-browser"
app="$root/app"
host="$app/ewer-browser-host"

# Check every registration before changing anything.
folders=()
while IFS= read -r folder; do [ -d "$folder" ] && folders+=("$folder"); done < <(browser_folders)
[ ${#folders[@]} -gt 0 ] || folders=("$(browser_folders | head -n 1)")
for folder in "${folders[@]}"; do
    registration="$folder/NativeMessagingHosts/$native_host.json"
    if [ -e "$registration" ] || [ -L "$registration" ]; then
        plain_path "$registration"
        registration_is_ours "$registration" "$root" || die "Another registration owns $registration."
    fi
done

umask 077
plain_path "$root"
if [ -d "$root" ] && [ -n "$(ls -A "$root")" ]; then
    assert_owner "$root"
else
    mkdir -p "$root"
    chmod 700 "$root"
    printf '%s' "$owner_stamp" > "$root/.ewer-browser-install"
fi
exec 9>"$root/.install-lock"
command -v flock >/dev/null && { flock -n 9 || die 'Another install or uninstall is running.'; }

token="$root/agent.token"
plain_path "$token"
plain_path "$root/mcp-config.json"
if [ -e "$token" ]; then
    grep -qxE '[0-9a-f]{64}' "$token" || die 'Invalid agent.token in installation. Restore the original token or uninstall and reinstall.'
else
    secret=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
    printf '%s' "$secret" > "$token"
fi
chmod 600 "$token"
[ ! -e "$app" ] || assert_owned_app "$app"

stage="$root/.stage-$$"
previous="$root/.previous-$$"
trap 'rm -rf -- "$stage"' EXIT
rm -rf -- "$stage"
mkdir "$stage"
cp -- "$binary" "$stage/ewer-browser"
chmod 700 "$stage/ewer-browser"
cp -- "$root_dir/README.md" "$stage/README.md"
for file in deployment.sh install.sh uninstall.sh; do cp -- "$source_dir/$file" "$stage/$file"; done
cp -R -- "$extension_dir" "$stage/extension"
# Chrome started from the desktop does not read the shell profile, so the host keeps the PATH
# of this install to find the agent CLIs and what they run, such as Node.
{
    printf '#!/bin/sh\n'
    printf 'PATH=%s${PATH:+:$PATH}\nexport PATH\n' "$(shell_word "$PATH")"
    case "${XDG_DATA_HOME:-}" in /*) printf 'XDG_DATA_HOME=%s\nexport XDG_DATA_HOME\n' "$(shell_word "$XDG_DATA_HOME")" ;; esac
    printf 'exec %s "$@"\n' "$(shell_word "$app/ewer-browser")"
} > "$stage/ewer-browser-host"
chmod 700 "$stage/ewer-browser-host"
(cd "$stage" && { find . ! -type d | sed 's|^\./||'; printf '.installed-files\n'; } > .installed-files)

[ ! -e "$app" ] || mv -- "$app" "$previous"
if ! mv -- "$stage" "$app"; then
    [ ! -e "$previous" ] || mv -- "$previous" "$app"
    die 'Could not update the installed app.'
fi
printf '{"mcpServers": {"ewer-browser": {"command": "%s", "args": ["mcp"]}}}\n' "$(json_text "$app/ewer-browser")" > "$root/mcp-config.json"
for folder in "${folders[@]}"; do
    mkdir -p "$folder/NativeMessagingHosts"
    printf '{\n  "name": "%s",\n  "description": "Ewer Browser native host",\n  "type": "stdio",\n  "path": "%s",\n  "allowed_origins": ["%s"]\n}\n' \
        "$native_host" "$(json_text "$host")" "$origin" > "$folder/NativeMessagingHosts/$native_host.json"
done
# Copies that an unfinished or earlier update left behind.
for old in "$root"/.previous-* "$root"/.stage-* "$root"/.uninstall-*; do
    [ ! -e "$old" ] || rm -rf -- "$old"
done

printf 'Installed Ewer Browser for this user. MCP config: %s\n' "$root/mcp-config.json" >&2
printf 'Registered with: %s\n' "${folders[*]}" >&2
printf 'In the intended profile, open chrome://extensions, enable Developer mode, and Load unpacked: %s\n' "$app/extension" >&2
printf 'If this extension is already loaded from that folder, click Reload. Open Ewer Browser and click Connect.\n' >&2
printf 'Run install.sh again after you move an agent CLI or change your Node version.\n' >&2
