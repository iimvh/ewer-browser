#!/usr/bin/env bash
# Remove Ewer Browser's native host registrations, program, MCP config and token.
set -euo pipefail
source_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$source_dir/deployment.sh"

root="$(data_home)/ewer-browser"
[ -e "$root" ] || exit 0
# This script may run from the folder it removes.
cd /
plain_path "$root"

remove_registrations() {
    local folder registration
    while IFS= read -r folder; do
        registration="$folder/NativeMessagingHosts/$native_host.json"
        if [ -f "$registration" ] && [ ! -L "$registration" ] && registration_is_ours "$registration" "$root"; then
            rm -- "$registration"
        fi
    done < <(browser_folders)
}

if [ -d "$root" ] && [ -z "$(ls -A "$root")" ]; then
    remove_registrations
    rmdir -- "$root"
    exit 0
fi
assert_owner "$root"
exec 9>"$root/.install-lock"
command -v flock >/dev/null && { flock -n 9 || die 'Another install or uninstall is running.'; }

# Everything is checked before anything is removed.
shopt -s nullglob dotglob
for entry in "$root"/*; do
    plain_path "$entry"
    case "${entry#"$root/"}" in
        .ewer-browser-install | .install-lock | agent.token | mcp-config.json) [ -f "$entry" ] || die "Expected a file: $entry" ;;
        app) assert_owned_app "$entry" ;;
        # The chat host creates 'chat'. An unfinished install or update leaves the others.
        chat | .stage-* | .previous-* | .uninstall-*) [ -d "$entry" ] || die "The installation contains an extra file or directory. Move it before uninstalling: $entry" ;;
        *) die "The installation contains an extra file or directory. Move it before uninstalling: $entry" ;;
    esac
done
remove_registrations
# Links inside these folders are removed, never followed.
rm -rf -- "$root"
printf 'Removed the native host, MCP config, and local token. Remove Ewer Browser in chrome://extensions for each profile where you loaded it.\n' >&2
