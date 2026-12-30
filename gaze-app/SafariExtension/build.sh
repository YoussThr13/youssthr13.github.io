#!/bin/sh
# Builds dist/safari (for Xcode) and dist/chrome-test (for the automatic test on Linux).
set -eu
cd "$(dirname "$0")"
[ -f ../PixelBlur/lib/shapes.bin ] || ../PixelBlur/setup.sh
for kind in safari chrome-test; do
  out=dist/$kind
  mkdir -p "$out/lib"
  cp src/* ../PixelBlur/engine.js "$out/"
  cp ../PixelBlur/lib/* "$out/lib/"
done
cp chrome-test/sw.js dist/chrome-test/
python3 - <<'PY'
import json
p = 'dist/chrome-test/manifest.json'
m = json.load(open(p))
m['background'] = {'service_worker': 'sw.js'}
m['permissions'].append('offscreen')
json.dump(m, open(p, 'w'), indent=2)
PY
