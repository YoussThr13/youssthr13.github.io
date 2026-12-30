# Gaze app: rules and iPhone design (draft 7)

Working title. Status: draft for discussion. The rules in section 2 are implemented and tested in `GazeCore`.
The religious rules below are product defaults, not a fatwa. **A qualified scholar must review section 2 before launch.** Sources and scholarly differences: [ISLAMIC-RULINGS.md](ISLAMIC-RULINGS.md).

## 1. Principles

1. **Everything stays on the phone.** Images and screen content are never uploaded, saved or logged.
2. **Never blur a face or a hand.** Not at any level, for any viewer, and there is no setting for it. Arms are blurred, hands are not. Both are cut out of every blur, including one belonging to someone standing next to them.
3. **When unsure, blur everything else.** Gender unclear: apply both rules, so the stricter wins. Body not outlined: blur the whole picture except faces and hands.
4. **Check first, then show.** A picture is an empty placeholder until it is judged, so nothing flashes and no face is blurred while waiting.
5. **Honest claims.** Never tell users "blurs everything on your iPhone"; iOS does not allow it (section 4).
6. **No shaming.** No counters of "sins", no reports to others unless the user turns on a companion.

## 2. What gets blurred

### Always, for every user, at every level (cannot be revealed)
- Nudity and sexual acts, real, drawn, animated or AI-generated
- Exposed or emphasised genitals or buttocks; exposed female breasts
- Sexual pictures are removed completely, and known adult sites are blocked. Nothing is shown, so there is no blur and no face to keep clear

### By who is looking and who is shown

| User | Shown | Regular (default) | Strict |
|---|---|---|---|
| Man | Woman | What clothes do not cover, except face and hands: hair, neck, cleavage, arms, legs, any bare skin. Also the **chest and hips in tight clothes**. Other clothes stay clear | **Only the face and hands are visible**, whatever the clothing |
| Man | Man | Navel to knee, if bare | Same, also if skin-tight, and counting navel and knee |
| Woman | Man | Navel to knee, if bare | Only the face and hands are visible (mirrors the rule for men; to confirm) |
| Woman | Woman | Navel to knee and chest, if bare | Also chest, belly and back, if bare or skin-tight |

- Tight clothes at Regular: only a woman's chest and hips are blurred, and only for a man. The detector for this can miss some, so a clear picture is not proof the clothes are loose.
- A woman in loose clothing and hijab is **not** blurred at Regular. At Strict, only her face and hands show.
- Children who are clearly young: only nudity, underwear and swimwear are blurred. Unsure of age: adult rules.
- Realistic or AI-made characters: same rules as people. Simple cartoons and anime: nudity and sexual content only at Regular, full rules at Strict.
- A picture left clear is not a statement that looking is halal: the app cannot judge desire, and must say so.

### Points where scholars differ (for the reviewer)
- Whether the navel and the knee themselves are part of a man's awrah, and how the thigh is treated (matters for football and other sport)
- Whether a woman may look at a man outside his awrah when there is no desire: some permit it, others forbid it
- Whether a man may look at a woman's face. **Decided: the app never blurs faces**; the scholar review should know this
- What a Muslim woman may see of another woman, including a non-Muslim woman
- Whether images carry the same ruling as looking in person

These differences are part of why there are two levels rather than one fixed rule.

## 3. How blur behaves

- Blur the **person or region**, not the whole image, when the detector is confident. Otherwise blur the whole image except faces and hands.
- Strong pixelation plus blur, so the shape cannot be made out.
- Video: check frames continuously. Once blurred, stay blurred for about 2 seconds after the last detection, to stop flicker.
- **Reveal:** hold for 3 seconds, then visible for 10 seconds. Meant for mistakes and for family or medical images. Can be disabled. Never offered for the "always" list.
- **Report a mistake:** records only the type of mistake, never the image.
- **Lowering protection** (weaker level, turning off): 24-hour delay or a companion's passcode. Raising it is instant.

## 4. What iPhone allows

An iPhone app **cannot draw a blur on top of another app**. Apple provides no overlay for this, unlike Android. No permission unlocks it. So "blur everything" becomes three layers:

| Layer | Where | What the user sees | Limits |
|---|---|---|---|
| **A. Precise blur** | Safari (through our extension), plus a browser in our app for YouTube, Instagram, X etc. on the web | Only the person or region is blurred | Not in native apps |
| **B. Screen guard** | Any app, while the guard is on | Our app watches the screen. On a detection, Apple's Screen Time shield covers the **whole app** for a short time | Covers, does not blur. The content is visible for a moment first. User must start it |
| **C. Blocking** | Whole phone | Adult sites blocked; chosen apps (TikTok, Instagram...) blocked, with a message to use their websites in layer A | All or nothing per app |

### Which iPhones
Minimum: iOS 16, the first version where a person can approve Screen Time controls for their own phone.

| | iOS 27 and later | iOS 16 to 26 |
|---|---|---|
| Layer A, precise blur | Yes | Yes, the same |
| Layer B, screen guard | ScreenCaptureKit, inside the app | ReplayKit screen broadcast, in a separate extension with about 50 MB of memory. Needs a much smaller detector and fewer checks |
| Layer C, blocking | Yes | Yes, the same |
| Suggested default | Guard on | Block the risky apps and use their websites in layer A; guard optional |

If the older guard proves too weak in testing, older phones still get A and C in full.

### Layer B is the risky part: prove it first
iOS 27 brought ScreenCaptureKit to iPhone. Apple's sample captures the full display and keeps running in the background, replacing the older broadcast extension. Not yet known, to be tested on a real iPhone:
- Is approval needed every time it starts?
- How long from detection to shield? Target: under 1 second
- Battery cost per hour, and heat. Target: 2 checks per second or fewer
- Does iOS stop it after a while, on lock, or during calls?
- Will App Review accept screen capture for this purpose?
- Which app is on screen is not given to us, so the shield may have to cover all guarded apps at once
- After the cover lifts, the same content is still on screen. The user needs a few seconds to scroll past before it covers again; the prototype uses 3
- On older phones: can the broadcast extension detect and trigger the shield within its memory limit?
- Copy-protected video (Netflix etc.) is expected to appear black to us, so it cannot be checked

### Apple requirements
- **Family Controls entitlement**: needed for the shield and blocking; must be requested from Apple before App Store submission. Request early.
- Screen recording permission, with a clear explanation.
- Apple's own nudity detector (SensitiveContentAnalysis) depends on a system setting and only detects nudity, so it can help but cannot implement section 2.

## 5. Detection

1. Find people in the image
2. Estimate man, woman or unsure, and adult or child
3. Outline body parts (head, hair, chest, waist to knee, arms, legs)
4. Judge each part: bare, tight or covered
5. Apply the section 2 table

Finding people can use Apple's Vision framework. Steps 2 to 4 need a trained Core ML model, the hardest engineering in the project. Test it across skin tones, clothing styles and hijab styles. Training data must be licensed, contain adults only for any nudity, and be sourced from existing vetted datasets.

**Targets before release:** misses under 1% on the "always" list, under 5% on the rest; wrong blurs under 10%; under 100 ms per image. These are initial goals, not measurements.

## 6. Build order

0. **Pixel blur test** (`PixelBlur`): blurs real photos in the browser, using separate hair, face, skin and clothes masks. Working; run `setup.sh` first. Its tight-clothes detector (NudeNet) has an unclear licence: the package says MIT but contains AGPL-3.0. Settle this or train our own before release.
   **Safari extension** (`SafariExtension`): checks pictures on websites. Passes its test in Chromium; not yet run in Safari.
   **Browser prototype** (`prototype.html`): shows the rules and flow, with no real detection. Done.
   **Rules engine** (`GazeCore`): Swift package shared by the app and its extensions. Done; run `swift test` in that folder.
1. **Prototype of layer B** on a real iPhone, using a simple detector. Apple's Simulator cannot answer this. Decides whether the app can cover native apps at all.
2. **Layer C**: adult-site and app blocking, plus onboarding (man or woman, level).
3. **Layer A**: Safari extension, then the in-app browser.
4. **Custom model** for the full section 2 table.
5. Scholar review, TestFlight, App Store.

If step 1 fails, the app is still useful as layers A and C.

## 7. Out of scope for version 1
Android (real overlays are possible there, so it is a strong second version), live video calls, sound and music, text filtering.
