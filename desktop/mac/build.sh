#!/bin/sh
# Builds the lightweight macOS app: dist/Agent Hub.app, plus a .zip and .dmg.
# Needs only the Xcode command line tools (xcode-select --install). No npm install.
set -eu

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VERSION="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$ROOT/package.json")"
OUT="$ROOT/dist"
APP="$OUT/Agent Hub.app"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/app"

echo "Compiling (arm64 + x86_64)"
for arch in arm64 x86_64; do
  swiftc -O -swift-version 5 -target "$arch-apple-macos13" "$ROOT/desktop/mac/main.swift" -o "$TMP/AgentHub-$arch"
done
lipo -create "$TMP/AgentHub-arm64" "$TMP/AgentHub-x86_64" -output "$APP/Contents/MacOS/AgentHub"

echo "Copying server and UI"
cp -R "$ROOT/server.js" "$ROOT/package.json" "$ROOT/lib" "$ROOT/public" "$APP/Contents/Resources/app/"

echo "Making icon"
mkdir "$TMP/AppIcon.iconset"
for size in 16 32 128 256 512; do
  sips -z $size $size "$ROOT/build/icon.png" --out "$TMP/AppIcon.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) "$ROOT/build/icon.png" --out "$TMP/AppIcon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$TMP/AppIcon.iconset" -o "$APP/Contents/Resources/AppIcon.icns"

cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Agent Hub</string>
  <key>CFBundleDisplayName</key><string>Agent Hub</string>
  <key>CFBundleIdentifier</key><string>local.agent-hub</string>
  <key>CFBundleExecutable</key><string>AgentHub</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
EOF

codesign --force --sign - "$APP"

echo "Packing zip and dmg"
rm -f "$OUT/Agent-Hub-$VERSION-mac.zip" "$OUT/Agent-Hub-$VERSION-mac.dmg"
ditto -c -k --keepParent "$APP" "$OUT/Agent-Hub-$VERSION-mac.zip"
mkdir "$TMP/dmg"
cp -R "$APP" "$TMP/dmg/"
ln -s /Applications "$TMP/dmg/Applications"
hdiutil create -quiet -volname "Agent Hub" -srcfolder "$TMP/dmg" -ov -format UDZO "$OUT/Agent-Hub-$VERSION-mac.dmg"

du -sh "$APP" "$OUT/Agent-Hub-$VERSION-mac.zip" "$OUT/Agent-Hub-$VERSION-mac.dmg"
