#!/usr/bin/env bash
# Isolated offline source build, uses snapshots of the current local sources and registry.
# All generated files are placed under the output directory, not inside the project.
set -euo pipefail
umask 077
repo=$(cd "$1" && pwd -P)
out=$(cd "$2" && pwd -P)
build=$(mktemp -d "$out/build-XXXXXX")
echo "$build" > "$out/built-at"
mkdir -p "$build/desktop/scripts" "$build/cargo/registry" "$build/tmp"
cd "$repo/desktop"
cp -a Cargo.lock Cargo.toml crates "$build/desktop/"
cp -a scripts/{cargo,environment}.mjs "$build/desktop/scripts/"
find Cargo.lock Cargo.toml crates/{app-core,desktop-daemon} -type f -print0 | sort -z | xargs -0 sha256sum > "$out/source.sha256"
cache="${AUDIT_CARGO_SOURCE:-$HOME/.cache/videohub-matrix/cargo}"
if [[ ! -d "$cache/registry" ]]; then cache="${CARGO_HOME:-$HOME/.cargo}"; fi
cp -a "$cache/registry/"{cache,index} "$build/cargo/registry/"
rust="$HOME/.cache/vbyt-qa-rust/toolchains/toolchains/1.100.1-x86_64-unknown-linux-gnu/bin"
if [[ -x "$rust/cargo" ]]; then export PATH="$rust:$PATH"; fi
export TMPDIR="$build/tmp" CARGO_HOME="$build/cargo" CARGO_BUILD_JOBS=3 CARGO_NET_OFFLINE=true
cd "$build/desktop"
sha256sum --check --quiet "$out/source.sha256"
rustc --version
node scripts/cargo.mjs build --locked --offline -p videohub-matrix-daemon
sha256sum target/debug/videohub-matrix-daemon
