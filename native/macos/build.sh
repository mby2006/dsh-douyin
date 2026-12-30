#!/bin/bash
set -euo pipefail

if [[ $(uname -s) != Darwin ]]; then
  echo 'Build DouyinView on macOS with Xcode or the Command Line Tools.' >&2
  exit 1
fi

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
bundle="$here/DouyinView.app"
arch=${MACOS_ARCH:-$(uname -m)}
case "$arch" in
  arm64|x86_64) ;;
  *) echo 'MACOS_ARCH must be arm64 or x86_64.' >&2; exit 1 ;;
esac

stage=$(mktemp -d "$here/.douyin-build.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
app="$stage/DouyinView.app"
mkdir -p "$app/Contents/MacOS"
cp "$here/Info.plist" "$app/Contents/Info.plist"
/usr/bin/plutil -lint "$app/Contents/Info.plist"
sdk=$(xcrun --sdk macosx --show-sdk-path)
xcrun --sdk macosx swiftc -swift-version 5 -O -parse-as-library \
  -target "$arch-apple-macosx14.0" -sdk "$sdk" \
  -framework AppKit -framework WebKit \
  "$here/WindowMedia.swift" "$here/DouyinView.swift" -o "$app/Contents/MacOS/DouyinView"

identity=${CODESIGN_IDENTITY:--}
if [[ "$identity" == '-' ]]; then
  /usr/bin/codesign --force --sign - "$app"
else
  /usr/bin/codesign --force --sign "$identity" --options runtime --timestamp "$app"
fi
/usr/bin/codesign --verify --strict "$app"

# Only replace the old bundle after compilation and signature verification succeed.
rm -rf -- "$bundle"
mv -- "$app" "$bundle"
printf '%s\n' "$bundle/Contents/MacOS/DouyinView"
