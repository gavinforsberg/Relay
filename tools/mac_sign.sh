#!/bin/sh
# Local development signing on macOS, without a Developer ID or notarization.
set -eu

app=${1:?Usage: sh tools/mac_sign.sh /path/to/Relay.app}
if [ ! -f "$app/Contents/MacOS/Relay" ] || [ ! -f "$app/Contents/Resources/app/package.json" ]; then
  echo "Expected a Relay.app bundle." >&2
  exit 1
fi

# Sign the innermost components first so outer signatures include their final state.
find -d "$app/Contents/Frameworks" \
  \( -type f \( -name '*.dylib' -o -name chrome_crashpad_handler -o -name ShipIt \) \
     -o -type d \( -name '*.app' -o -name '*.framework' -o -name '*.xpc' \) \) \
  -print | while IFS= read -r component; do
  codesign --force --sign - "$component"
done
codesign --force --sign - "$app"
codesign --verify --deep --strict --verbose=2 "$app"
