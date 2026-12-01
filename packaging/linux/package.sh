#!/usr/bin/env bash
# Build the Linux release archive and its SHA-256 file in target/dist.
set -euo pipefail
source_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$source_dir/deployment.sh"
find_layout "$source_dir"
$in_source || die 'Run package.sh from the source tree.'
cd "$root_dir"
extension_origin "$extension_dir/manifest.json" >/dev/null
version=$(sed -n 's/^ *"version": *"\([0-9.]*\)".*/\1/p' "$extension_dir/manifest.json")
[[ $version =~ ^[0-9]+(\.[0-9]+){1,3}$ ]] || die 'Invalid extension version.'
# Panic messages carry source paths. Replace this computer's folders in them, so the release
# does not name the account or the project folder. The last matching rule wins.
cargo_home=${CARGO_HOME:-$HOME/.cargo}
rustup_home=${RUSTUP_HOME:-$HOME/.rustup}
target_dir=${CARGO_TARGET_DIR:-$root_dir/target}
flags=()
if [ -n "${CARGO_ENCODED_RUSTFLAGS:-}" ]; then IFS=$'\x1f' read -r -a flags <<< "$CARGO_ENCODED_RUSTFLAGS"
elif [ -n "${RUSTFLAGS:-}" ]; then read -r -a flags <<< "$RUSTFLAGS"; fi
for remap in "$HOME=home" "$cargo_home=cargo" "$rustup_home=rustup" "$root_dir=ewer-browser" "$target_dir=target"; do
    flags+=("--remap-path-prefix=$remap")
done
# Cargo separates encoded flags with U+001F, which allows spaces in the paths.
CARGO_ENCODED_RUSTFLAGS=$(IFS=$'\x1f'; printf '%s' "${flags[*]}") cargo build --release --locked

dist="$target_dir/dist"
mkdir -p "$dist"
stage="$dist/.package-$$"
trap 'rm -rf -- "$stage"' EXIT
rm -rf -- "$stage"
mkdir -p "$stage/payload"
payload="$stage/payload"
cp -- "$target_dir/release/ewer-browser" README.md "$source_dir/deployment.sh" "$source_dir/install.sh" \
    "$source_dir/uninstall.sh" "$payload/"
cp -R -- "$extension_dir" "$payload/extension"
chmod -R u=rwX,go=rX "$payload"
chmod 755 "$payload/ewer-browser" "$payload/install.sh" "$payload/uninstall.sh"
(cd "$payload" && find . -type f | sed 's|^\./||' | LC_ALL=C sort | tr '\n' '\0' | xargs -0 sha256sum > ../SHA256SUMS.txt)
mv -- "$stage/SHA256SUMS.txt" "$payload/"
id=$(sha256sum "$payload/SHA256SUMS.txt" | cut -c1-12)
name="ewer-browser-linux-x64-$version-$id"
mv -- "$payload" "$stage/$name"
archive="$dist/$name.tar.gz"
# Fixed order, owners and times, so the same files give the same archive.
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 -C "$stage" -cf - "$name" | gzip -n -9 > "$stage/archive"
mv -- "$stage/archive" "$archive"
(cd "$dist" && sha256sum "$name.tar.gz" > "$name.tar.gz.sha256")
printf '%s\n' "$archive"
