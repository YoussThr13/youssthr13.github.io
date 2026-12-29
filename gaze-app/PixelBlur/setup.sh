#!/bin/sh
# Downloads the detectors (about 40 MB, not kept in git) into lib/.
# Then: python3 -m http.server, and open http://localhost:8000
set -eu
cd "$(dirname "$0")"
mkdir -p lib samples
tmp=$(mktemp -d)
models=https://storage.googleapis.com/mediapipe-models
photos=https://storage.googleapis.com/mediapipe-assets
curl -sfLo lib/segmenter.bin "$models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite"
curl -sfLo lib/pose.bin "$models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task"
curl -sfLo samples/office.jpg "$photos/man-woman-okay.jpg"
curl -sfLo samples/suit.png "$photos/business-person.png"
curl -sfLo samples/beach.jpg "$photos/pose.jpg"
curl -sfLo samples/standing.jpg "$photos/male_full_height_hands.jpg"
curl -sfL https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.21.tgz | tar xz -C "$tmp"
cp "$tmp"/package/vision_bundle.mjs "$tmp"/package/wasm/vision_wasm_internal.* lib/
rm -r "$tmp/package"
curl -sfL https://registry.npmjs.org/@vladmandic/face-api/-/face-api-1.7.15.tgz | tar xz -C "$tmp"
cp "$tmp"/package/dist/face-api.js "$tmp"/package/model/ssd_mobilenetv1_model* "$tmp"/package/model/age_gender_model* lib/
rm -r "$tmp"
