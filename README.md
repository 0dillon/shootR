# Shootr

A browser shooter controlled entirely by webcam hand tracking. Point your hand at the screen to aim, flick it up to fire, pinch floating ammo to reload. Finger pose doesn't matter: finger gun, fist or open hand all work. Includes a solo practice range, a precision drill for measuring aim error, and online 1v1 duels where each player shoots at the other's live webcam.

Hand-control accuracy and responsiveness come first; the visuals are a plain neutral arcade style.

## Quick start

```bash
npm install
npm run dev      # http://localhost:5173 (camera works on localhost without HTTPS)
npm test         # unit tests (gesture pipeline, calibration, duel flow, …)
npm run build    # type-check + production build into dist/
```

On first launch: allow the camera, then go through the hand tutorial → aim calibration → fire calibration → menu. Each step is saved in `localStorage`. You can redo any of them from the menu.

There is also a **mouse mode** (no camera) for development: click to fire, click a pickup to reload. Press `M` to switch between mouse and hands at any time.

## Controls

| Action | Gesture |
|---|---|
| **Aim** | Hold your hand up toward the screen and move it: the crosshair follows **where your hand is in the camera image** (the knuckles), like a mouse. **Any finger pose works** (finger gun, fist, open hand), and changing your fingers doesn't move it. Aim calibration fits the part of the camera image you use to the screen. |
| **Fire** | A quick upward flick: tip your hand sharply up at the wrist, then come back down. Moving the whole hand up doesn't fire; tipping it does. Flicking just the index finger can be turned on in Settings → Fire (`fingerFlick`, off by default because relaxing the finger looks like a flick). |
| **Reload** | The magazine holds 6. When you're not full, ammo pickups float on screen. Put the crosshair on one, pinch thumb + index tips together and hold ~150 ms. A hand that is pinching, or has its thumb near an outstretched index, can't fire, and shots stay blocked for 0.3 s after letting go. |

Keyboard: `D` debug overlay · `S` settings · `R` save the last 15 s of hand data · `M` mouse/hand toggle · `Esc` back to menu / close settings.

### Gesture tips

- **Keep your whole hand in frame, wrist included.** If your hand is very close to the camera or cut off at the bottom edge, the palm detector loses it ("Hand not visible").
- **Flicks not firing, or firing on their own?** Press `D`: the graph shows hand lift (blue) and its velocity (green) against the fire threshold (red), and "last shot" names the detector that fired. Rerun fire calibration if flicks don't cross the red line. **Right after anything goes wrong, press `R`**: hand data is buffered continuously, so this saves the last 15 s (with every shot and pinch logged and your current settings) as a JSON file you can share for tuning.
- **Hand never detected?** Press `D`: if "MediaPipe raw hands" stays at 0 with your hand clearly in view, switch Settings → Tracking → Inference backend to `CPU` (some graphics drivers make the GPU path silently return nothing), avoid a bright window behind you, and press "Reset all to defaults" if you saved settings from an older version.
- Light your hand from the front and keep it fully in frame, 40–80 cm from the camera. Plain backgrounds help.
- **Hand keeps disappearing when pointed straight at the lens?** From that direction the palm detector sees very little of your hand (the `D` overlay shows "MediaPipe raw hands: 0"). Tilt the hand a little so the camera sees some palm or back of the hand.
- Fire by tipping the hand up at the wrist from roughly pointing at the screen. Flicks are measured in the 2D camera image, as the knuckles rising above the wrist, so they're not seen once the hand is already held straight up.
- One hand is tracked by default, because it's much faster. Turn on Settings → Tracking → Track two hands to play with either hand.
- During aim calibration, hold your hand the way you'll actually play. Calibration fits *your* posture, so if you change grip or distance a lot, recalibrate.
- Flick sharply and return. Slow upward aim movements are deliberately ignored. If flicks are missed, rerun fire calibration. If you get false shots, raise `flickVelDegS` or `flickMinAngleDeg`.
- Validate calibration in the **Precision drill**: average error should be ≤ 40 px at 1080p.

## Game modes

- **Practice range**: 60 s of moving targets. Shows score, shots, accuracy, and average reaction time (target spawn → hit).
- **Precision drill**: 12 small static targets, unlimited ammo. Reports the mean, median and worst distance from shot to target centre in px, scaled to 1080p, plus a scatter plot of your offsets. Use it to check calibration.
- **1v1 Duel (online)**: the host creates a room and gets a 5-character code (or an invite link `?room=CODE`); the guest joins. Each player sees the opponent's webcam full-screen and their own camera as a mirrored picture-in-picture.
  - Shots are converted into normalized coordinates of the opponent's video frame, accounting for `object-fit: cover` cropping, and sent as `{shotId, u, v, t}`.
  - **The victim decides hits**: after ~300 ms of bullet travel (minus half the ping, so you can dodge), the victim checks the shot against their own face box (head zone) and an estimated body zone below it, then replies hit/miss + new HP.
  - Head 34 dmg, body 15, 100 HP, best of 5 rounds, 3 s countdown between rounds.
  - If your face isn't detected for > 1.5 s, every incoming shot counts as a body hit (anti-hiding). You get a warning, and your opponent is told you're hiding.
  - Your aim is streamed at ~15 Hz, so your opponent sees a red laser dot on their own picture-in-picture where you're aiming.
  - Connection status and ping are shown in the HUD. If the guest drops, it auto-reconnects for 60 s; the host keeps the score and restarts the interrupted round.

## Hosting for friends

Camera access and WebRTC require a **secure context**: HTTPS, or `localhost`. Build and deploy the static `dist/` folder to any static host:

- **Netlify**: drag-and-drop `dist/` at app.netlify.com/drop, or connect the repo with build command `npm run build` and publish directory `dist`.
- **Vercel**: import the repo. Framework preset "Vite" sets `npm run build` / `dist` automatically.
- **GitHub Pages**: build, then publish `dist/` (e.g. with the `actions/deploy-pages` workflow). The build uses a relative base (`./`), so it works from a sub-path like `/<repo>/`.

Both players open the same URL. One hosts and shares the code or invite link; the other joins.

**Networking notes.** Peers find each other through the free public PeerJS signaling server; video and game data then flow directly peer-to-peer over WebRTC, using Google's public STUN servers. Most home networks connect fine. Strict corporate or mobile networks (symmetric NAT) can block direct connections; then add a TURN relay in Settings → Network (`turnUrl`, `turnUser`, `turnCred`), for example from a managed TURN provider or your own coturn server. The network layer sits behind the `NetTransport` interface (`src/net/types.ts`), so a WebSocket relay server for 3–4 players can replace or augment PeerJS without touching game logic.

## How the tracking pipeline works

`src/tracking` → `src/gestures` → `src/aim` → game. Everything per-frame works on flat `Float32Array`s and fixed ring buffers to avoid allocation in the hot path.

1. **Detection** (`tracking/landmarker.ts`): MediaPipe `HandLandmarker` (VIDEO mode, 2 hands, GPU delegate with CPU fallback) runs only when the video has a **new frame** (`requestVideoFrameCallback`, falling back to polling `video.currentTime`). Velocities use **frame timestamps**, not render time. The camera is requested at 1280×720 @ 30–60 fps. The MediaPipe WASM runtime is copied from `node_modules` into `public/` at dev/build time, so it always matches the pinned version (`@mediapipe/tasks-vision@1.2.2`).
2. **Hand identity** (`tracking/handTracker.ts`): detections are matched to tracks by nearest wrist + handedness, so two hands never swap state. A hand missing for > `lostResetMs` has its buffers and filters reset.
3. **No finger pose, 2D signals.** Finger positions are deliberately ignored: any visible hand aims, and the rigid palm (wrist and knuckles) drives aim and fire. Aim and the main flick signal use MediaPipe's **2D image** landmarks, which are much steadier than its depth estimate; depth is worst exactly when the hand points at the camera.
4. **Aim** (`aim/features.ts`, `aim/calibration.ts`): the aim point is the knuckle centre (index/middle/ring MCPs) in the mirrored camera image. A per-user calibration fits image position → screen with ridge least squares: separable affine for 5 points, full affine for 9. The fit is scored by **leave-one-out** error in pixels, which is an honest estimate of real aim error, and you're offered a redo of the worst point. Output is smoothed with a **One Euro filter**. (3D palm yaw/pitch are still computed for the debug overlay but not used for aim.)
5. **Fire** (`gestures/flick.ts`): the signal is **hand lift**: how far the knuckle centre sits above the wrist in the image, ÷ palm width, expressed as a wrist angle. Moving the whole hand leaves it unchanged; tipping the hand up raises it. An opt-in second detector (`fingerFlick`) watches the index finger's own lift, only while the index has been extended for 200 ms. Each keeps a ~2 s ring buffer of its signal, velocity and smoothed aim. It fires when upward velocity > `flickVelDegS` **and** the rise inside `flickWindowMs` > `flickMinAngleDeg`. The shot uses the smoothed aim at the motion-start sample, found by walking back while velocity > `flickStartVelDegS`. A refractory state follows until the signal returns near its pre-flick value or `refractoryMs` passes, and only once velocity is below `rearmVelDegS`. When one detector fires the other stands down, so one flick is never counted twice. No shots for 250 ms after a hand appears, while pinching (or with the thumb near an outstretched index), or for 300 ms after.
6. **Fire calibration** (`aim/fireCalibration.ts`): 3 s of steady aim measures the noise floor (99th percentile |velocity|), then 3 practice flicks. Threshold = 60 % of the median flick peak, but never below 3× the noise floor.
7. **Pinch** (`gestures/pinch.ts`): thumb-tip↔index-tip world distance ÷ **palm width** (index→pinky knuckle), enter < 0.4 / exit > 0.6. Palm width runs across the image, so MediaPipe's depth under-estimate doesn't shrink it when you point at the camera (the wrist→knuckle length runs straight at the camera and does). A pinch also needs the index tip out from the palm (`pinchMinReach`), so a fist with the thumb over the fingers isn't a pinch. A pinch grabs at the hand's crosshair, with 60 px of slack. Grabbing is checked on every tracking frame, so it doesn't depend on render rate.

## Debug and tuning tools

- **Debug overlay (`D`)**: camera preview with landmarks; state per hand (AIM / PINCH); pinch distance and index reach; hand lift, 3D palm yaw/pitch/elevation and velocity; a 2 s graph of hand lift and its velocity with the fire-threshold line and shot markers; aim raw (red ring) vs filtered (green dot) on screen; detection FPS, detection ms, delegate, and an estimated capture→landmarks latency.
- **Settings (`S`)**: a live slider for every threshold, persisted to `localStorage`, with "Reset all to defaults". Values that differ from the default are marked `*`.
- **Recorder (`R`)**: the last `recordSeconds` (default 15) of landmarks, frame timestamps, gesture events (each shot with the detector that fired it, pinches) and the current settings are buffered continuously; `R` downloads them as JSON. **Replay**: Settings → "Replay a recording…" feeds a recording through the live gesture pipeline in real time.
- **Tests** (`tests/`): synthetic 3D hands (`src/debug/synthetic.ts`) are driven through the full pipeline, including tracking noise, 30/60 fps, two hands, dropouts and every finger pose. Recordings use the same format, so real captures can be dropped into tests via `parseRecording()`.

## Tunable thresholds

Generated from `src/config.ts` (`npm run docs:thresholds`). All of these are live sliders in Settings.

| Group | Key | Default | Range | What it does |
|---|---|---|---|---|
| Tracking | `delegate` | auto | auto / GPU / CPU | auto = GPU with CPU fallback. If hands are never detected (debug overlay shows raw hands 0), try CPU: some graphics drivers make the GPU path return nothing. |
| Tracking | `trackTwoHands` | false | bool | Off = 1 hand, much faster: with 2 enabled and only one hand visible, MediaPipe re-runs its expensive palm search every frame. |
| Tracking | `minHandDetectionConfidence` | 0.3 | 0.1–0.95 | MediaPipe palm detector minimum score. Higher = fewer false hands, slower re-acquire. |
| Tracking | `minHandPresenceConfidence` | 0.3 | 0.1–0.95 | Minimum landmark-model presence score before a hand is reported. |
| Tracking | `minTrackingConfidence` | 0.25 | 0.1–0.95 | Below this MediaPipe re-runs palm detection instead of tracking. |
| Tracking | `lostResetMs` | 200 | 50–1000 ms | If a hand is missing for longer than this, its gesture buffers and filters are reset. |
| Tracking | `trackMatchDist` | 0.25 | 0.05–0.6 | Max wrist movement (fraction of image) between frames to keep the same hand identity. |
| Aim | `euroMinCutoff` | 0.55 | 0.05–5 Hz | Lower = steadier crosshair when still, more lag. |
| Aim | `euroBeta` | 3 | 0–20 | Higher = less lag during fast motion (speed-dependent cutoff). |
| Aim | `euroDCutoff` | 0.6 | 0.1–5 Hz | Cutoff for the speed estimate used by beta. |
| Fire | `flickVelDegS` | 175 | 50–1500 °/s | How fast the hand must tip up to fire (knuckles rising above the wrist in the camera image, as a wrist angle). Set by fire calibration. |
| Fire | `flickMinAngleDeg` | 11 | 3–60 ° | Minimum hand tip-up inside the window, so jitter spikes cannot fire. |
| Fire | `flickWindowMs` | 250 | 100–500 ms | Ring-buffer window used to measure the pitch rise and find motion start. |
| Fire | `flickStartVelDegS` | 50 | 10–300 °/s | Walking back from the trigger, the flick is considered started at the last sample slower than this; the shot uses the aim from that moment. |
| Fire | `refractoryMs` | 300 | 100–1000 ms | After a shot, re-arm when this has passed OR pitch is back near pre-flick (and motion has slowed). |
| Fire | `returnTolDeg` | 12 | 2–40 ° | How close to the pre-flick pitch counts as "returned". |
| Fire | `rearmVelDegS` | 80 | 10–400 °/s | Detector only re-arms once upward speed is below this, preventing double fires. |
| Fire | `minShotIntervalMs` | 150 | 50–600 ms | Hard per-hand limit between shots. |
| Fire | `fingerFlick` | false | bool | Off by default: fingertips are the noisiest landmarks, and relaxing or straightening the index (e.g. after a pinch) looks like a finger flick. When on, a flick of just the extended index finger also fires. |
| Reload | `pinchEnter` | 0.4 | 0.05–0.6 | Thumb-tip to index-tip distance ÷ palm width (index-to-pinky knuckle) to start a pinch. Palm width is used because it stays reliable when the hand points at the camera. |
| Reload | `pinchExit` | 0.6 | 0.1–0.9 | Distance above which an active pinch is released (hysteresis). |
| Reload | `pinchEnterFrames` | 2 | 1–8 | Consecutive frames under the enter threshold to start a pinch. |
| Reload | `pinchMinReach` | 1.15 | 0.8–1.8 | Index tip must reach at least this far out (tip-to-wrist ÷ knuckle-to-wrist distance) for a pinch, so a fist with the thumb over the fingers is not a pinch. Fist ≈ 0.8, pinch ≈ 1.5. |
| Reload | `pinchHoldMs` | 150 | 0–800 ms | How long a pinch must be held with the crosshair over a pickup to grab it. |
| Debug | `recordSeconds` | 15 | 2–60 s | Hand data is buffered continuously; R saves this many seconds back from the moment you press it. |
| Display | `showCameraBackground` | true | bool | Dim mirrored camera feed behind the practice range. |
| Display | `sound` | true | bool | Synthesized WebAudio effects. |
| Network | `turnUrl` | (empty) | text | Optional, e.g. turn:turn.example.com:3478. Needed on strict NATs. |
| Network | `turnUser` | (empty) | text | — |
| Network | `turnCred` | (empty) | text | — |

## Acceptance criteria and how they're covered

| Criterion | Automated coverage | Manual check |
|---|---|---|
| 10 s steady aim → zero false shots | `pipeline.test.ts`: 10 s at 30 and 60 fps with 0 / 1.5 / 2.5 mm landmark noise, slow aim sweeps, and finger-pose changes without moving the hand. A sanity test shows an over-sensitive config *does* misfire on the same noise. | Hold aim in practice mode with the debug graph open: velocity stays well under the red line. |
| 20 deliberate flicks → ≥ 19 shots, no doubles | `pipeline.test.ts`: 20 varied flicks at 30 and 60 fps with noise → exactly 20 shots, none closer than 70 % of the flick period; one flick fires with gun, index-only, open and fist poses | Fire calibration, then count in practice mode. |
| Precision drill avg error ≤ 40 px at 1080p | Calibration fit and LOO error tested on synthetic data | **Precision drill** reports it directly. |
| Pinch reload ≥ 95 % | `pipeline.test.ts`: 20 noisy pinch attempts all grab; a fist or relaxed thumb is never a pinch; a pinching hand doesn't fire; too-short pinches don't grab | Practice mode. |
| Two browsers on different networks complete a duel | `game.test.ts`: full best-of-5 over a loopback transport; bullet-travel window; host-death edge case | Host + join from two networks over HTTPS. Add TURN if they can't connect. |

## Project layout

```
src/
  config.ts          tunable thresholds + schema + persistence
  tracking/          camera, MediaPipe wrapper, One Euro filter, ring buffer, hand identity
  gestures/          geometry, flick, pinch, pipeline
  aim/               aim features, calibration fit (ridge LS + LOO), fire calibration
  game/              ammo/pickups, hit zones & cover mapping, duel controller (rules, rounds, HP)
  net/               NetTransport interface, PeerJS WebRTC transport, loopback transport
  ui/                app shell, screens, input merge, settings panel, effects, WebAudio sfx
  debug/             overlay, landmark recorder/replay, synthetic hand generator
tests/               Vitest suites
```
