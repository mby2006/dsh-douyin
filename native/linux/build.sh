#!/bin/sh
# Build on a Linux target (or inside a matching Linux build environment).
# Debian/Ubuntu build dependencies: build-essential pkg-config libgtk-4-dev libwebkitgtk-6.0-dev
# Fedora build dependencies: gcc pkgconf-pkg-config gtk4-devel webkitgtk6.0-devel
set -eu

if [ "$#" -gt 1 ]; then
    printf 'Usage: sh %s [output-path]\n' "$0" >&2
    exit 2
fi

src_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
output=${1:-"$src_dir/DouyinView"}
case "$output" in
    /*) ;;
    *) output=$PWD/$output ;;
esac

if [ "$(uname -s)" != Linux ]; then
    printf '%s\n' 'The GTK4 helper must be built on Linux.' >&2
    exit 1
fi
if ! command -v pkg-config >/dev/null 2>&1 || ! pkg-config --exists gtk4 webkitgtk-6.0; then
    printf '%s\n' 'Install pkg-config and the GTK4 and WebKitGTK 6.0 development packages.' >&2
    exit 1
fi
if [ -d "$output" ]; then
    printf 'Expected an output file, not a directory: %s\n' "$output" >&2
    exit 1
fi

# Publish only after a successful link; keep any previous executable on failure.
tmp=$(mktemp "${output}.tmp.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
# Intentional splitting of compiler/linker and pkg-config argument lists.
${CC:-cc} ${CPPFLAGS:-} ${CFLAGS:--O2} -std=c11 -Wall -Wextra \
    $(pkg-config --cflags gtk4 webkitgtk-6.0) "$src_dir/douyin-view.c" \
    ${LDFLAGS:-} $(pkg-config --libs gtk4 webkitgtk-6.0) -o "$tmp"
chmod 0755 "$tmp"
mv -fT -- "$tmp" "$output"
printf 'Built %s (GTK %s, WebKitGTK %s)\n' "$output" \
    "$(pkg-config --modversion gtk4)" "$(pkg-config --modversion webkitgtk-6.0)"
