#!/bin/sh
# Downloads the detectors (about 65 MB, not kept in git) into lib/.
# Then: python3 -m http.server, and open http://localhost:8000
set -eu
cd "$(dirname "$0")"
mkdir -p lib samples
tmp=$(mktemp -d)
models=https://storage.googleapis.com/mediapipe-models
photos=https://storage.googleapis.com/mediapipe-assets
curl -sfLo lib/segmenter.bin "$models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite"
curl -sfLo lib/pose.bin "$models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task"
curl -sfLo lib/hands.bin "$models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task"
curl -sfLo samples/office.jpg "$photos/man-woman-okay.jpg"
curl -sfLo samples/suit.png "$photos/business-person.png"
curl -sfLo samples/beach.jpg "$photos/pose.jpg"
curl -sfLo samples/standing.jpg "$photos/male_full_height_hands.jpg"
curl -sfL https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.21.tgz | tar xz -C "$tmp"
cp "$tmp"/package/vision_bundle.mjs "$tmp"/package/wasm/vision_wasm_internal.* lib/
rm -r "$tmp/package"
curl -sfL https://registry.npmjs.org/@vladmandic/face-api/-/face-api-1.7.15.tgz | tar xz -C "$tmp"
cp "$tmp"/package/dist/face-api.js "$tmp"/package/model/age_gender_model* lib/
rm -r "$tmp/package"
curl -sfL https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.20.1.tgz | tar xz -C "$tmp"
cp "$tmp"/package/dist/ort.wasm.min.js "$tmp"/package/dist/ort-wasm-simd-threaded.mjs "$tmp"/package/dist/ort-wasm-simd-threaded.wasm lib/
# NudeNet's package says MIT, but the licence file inside is AGPL-3.0.
# For testing only: settle the licence or train our own before shipping.
python3 -m pip download -q --no-deps -d "$tmp" nudenet==3.4.2
python3 -I -c 'import sys,zipfile; open(sys.argv[2],"wb").write(zipfile.ZipFile(sys.argv[1]).read("nudenet/320n.onnx"))' "$tmp"/nudenet-*.whl lib/shapes.bin
rm -r "$tmp"
