# Shared by the Linux release builder, installer and uninstaller. Source it; do not run it.
native_host=dev.hackid.ewer_browser
owner_stamp='Ewer Browser Linux installer v1'

die() { printf '%s\n' "$*" >&2; exit 1; }

# The same folder the program reads its token from.
data_home() {
    case "${XDG_DATA_HOME:-}" in
        /*) printf '%s' "$XDG_DATA_HOME" ;;
        *) printf '%s' "${HOME:?HOME is not set}/.local/share" ;;
    esac
}

# The scripts run either from an extracted release, where everything they copy sits beside
# them, or from packaging/linux in the source tree. Takes the script folder; sets in_source,
# root_dir (README, Cargo.toml) and extension_dir.
find_layout() {
    local root
    root=$(cd "$1/../.." && pwd)
    if [ ! -f "$1/ewer-browser" ] && [ -f "$root/Cargo.toml" ] && [ -f "$root/apps/extension/src/manifest.json" ]; then
        in_source=true root_dir=$root extension_dir="$root/apps/extension/src"
    else
        in_source=false root_dir=$1 extension_dir="$1/extension"
    fi
}

# The folders where Chrome and Chromium look up native hosts.
browser_folders() {
    local config="${CHROME_CONFIG_HOME:-${XDG_CONFIG_HOME:-${HOME:?HOME is not set}/.config}}"
    printf '%s\n' "$config/google-chrome" "$config/chromium"
}

extension_origin() {
    local key id
    key=$(sed -n 's/.*"key": *"\([^"]*\)".*/\1/p' "$1")
    [ -n "$key" ] || die 'The extension manifest needs its release public key.'
    id=$(printf '%s' "$key" | base64 -d | sha256sum | cut -c1-32 | tr '0-9a-f' 'a-p')
    printf 'chrome-extension://%s/' "$id"
}

# A string as it appears between the quotes of a JSON string.
json_text() {
    case "$1" in *[[:cntrl:]]*) die 'A path contains a control character.' ;; esac
    printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

# A word as the shell reads it literally.
shell_word() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

plain_path() { [ ! -L "$1" ] || die "Refusing to manage a linked path: $1"; }

assert_owner() {
    plain_path "$1"
    plain_path "$1/.ewer-browser-install"
    [ "$(cat "$1/.ewer-browser-install" 2>/dev/null)" = "$owner_stamp" ] || die "The installer does not own $1."
}

# Refuses an app folder holding anything its installer did not put there.
assert_owned_app() {
    local app=$1 file
    plain_path "$app"
    [ -f "$app/.installed-files" ] || die "The list of installed files is missing from $app."
    while IFS= read -r -d '' file; do
        file=${file#"$app/"}
        [ "$file" = .installed-files ] || grep -qxF -- "$file" "$app/.installed-files" ||
            die "Move this extra file before updating or uninstalling: $app/$file"
    done < <(find "$app" ! -type d -print0)
}

# Whether a native host manifest points into this installation.
registration_is_ours() {
    grep -qF -- "\"path\": \"$(json_text "$2/app/ewer-browser-host")\"" "$1"
}
