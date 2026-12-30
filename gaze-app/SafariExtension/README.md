# Gaze for Safari

Checks the pictures on every website and blurs what the rules in `../RULES.md` say.
Faces and hands stay clear, arms do not. Everything runs on the device.

- `src/content.js`: runs in each page. Hides a picture until it has been checked, then shows it or its blurred copy. A picture that cannot be checked stays hidden.
- `src/background.js`: loads the picture, runs `../PixelBlur/engine.js` on it and sends the result back.
- `src/popup.html`: on or off, man or woman, Regular or Strict, and whether to hide videos.

## Test (Linux or Mac)

    ./build.sh && node test/run.js

This runs the same code in Chromium, with a small wrapper (`chrome-test/`). It does not prove that it works in Safari.

## Put it on an iPhone (needs a Mac with Xcode)

    ./build.sh
    xcrun safari-web-extension-converter dist/safari --ios-only --app-name Gaze

Run the project from Xcode, then on the iPhone turn the extension on in Settings, Apps, Safari, Extensions, and allow it on all websites.

## Not done yet

- Videos are hidden or shown whole, not checked.
- Backgrounds that change after the page loads, pictures drawn on a canvas, in SVG, or in shadow DOM are not checked.
- Memory on an iPhone: Safari may stop the extension, because the detectors are about 65 MB before they run. If so, run them in the app itself with Core ML.
- NudeNet's licence (AGPL-3.0) must be settled before shipping.
