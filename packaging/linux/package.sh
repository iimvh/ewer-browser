#!/usr/bin/env bash
# Build the Linux release archive and its SHA-256 file in target/dist. The archive holds the
# program, which installs itself with `./ewer-browser install`.
set -euo pipefail
source_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root_dir=$(cd "$source_dir/../.." && pwd)
cd "$root_dir"
version=$(sed -n 's/^version = "\([0-9][0-9.]*\)".*/\1/p' Cargo.toml | head -n 1)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo 'Cargo.toml has no workspace version.' >&2; exit 1; }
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
name="ewer-browser-linux-x64-$version"
payload="$stage/$name"
mkdir -p "$payload"
cp -- "$target_dir/release/ewer-browser" README.md "$payload/"
for license in LICENSE LICENSE.txt; do [ -f "$license" ] && cp -- "$license" "$payload/"; done
chmod 644 "$payload"/*
chmod 755 "$payload/ewer-browser"
(cd "$payload" && find . -type f ! -name SHA256SUMS.txt | sed 's|^\./||' | LC_ALL=C sort | tr '\n' '\0' | xargs -0 sha256sum > SHA256SUMS.txt)
archive="$dist/$name.tar.gz"
# Fixed order, owners and times, so the same files give the same archive.
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 -C "$stage" -cf - "$name" | gzip -n -9 > "$stage/archive"
mv -- "$stage/archive" "$archive"
(cd "$dist" && sha256sum "$name.tar.gz" > "$name.tar.gz.sha256")
printf '%s\n' "$archive"
