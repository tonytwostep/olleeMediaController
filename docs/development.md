# Development and contributing

For installation and controls, see the [README](../README.md). This guide covers the implementation, environment, tests, and release checks.

## Files and release status

| File | Purpose |
| --- | --- |
| [`mediaControllerFace.js`](../mediaControllerFace.js) | Complete watchface; plain JavaScript with no imports or build step. |
| [`tasker_profile.xml`](../tasker_profile.xml) | Tasker profile and task, including embedded Java Code. |
| [`tests/media_control.test.cjs`](../tests/media_control.test.cjs) | Deterministic watchface regression tests. |

The final watchface supplied for this project is authoritative, including its ` VOL-+` / ` VOL -` labels. It includes the play/pause stale-cache fix, but **not** the experimental startup prefetch: state fetching starts after the splash and connected screen. Tests and documentation describe that version, not later experiments from the emulator checkout.

## Local environment

- Use a current Node.js with the built-in test runner for watchface tests; no npm dependencies are required.
- Python 3 runs XML publication checks using its standard library; no virtual environment or third-party packages are needed.
- Open a separate [Forge Emulator](https://github.com/olleewatch/forge_emulator) checkout for browser testing. Serve that checkout with `python3 -m http.server 8000`, then open `http://127.0.0.1:8000/` and load this project's watchface file.
- Install [Tasker](https://tasker.joaoapps.com/) and [OlleeTasker](https://github.com/cbnathanael/OlleeTasker) on the phone for real integration testing. Neither upstream repository needs to be a submodule here: the emulator is a development tool and the bridge is installed independently.

The working phone setup was Android 11 with Tasker 6.7.9 and a physical Ollee watch. Other Android versions, players, remote-volume behavior, and battery life require their own validation. Android's highest-priority media session is selected; no player package is hardcoded.

### Building the bridge, only if needed

The watchface itself needs no Java, Gradle, or Android SDK. To build OlleeTasker instead of installing an available APK, use a separate bridge checkout and its [build instructions](https://github.com/cbnathanael/OlleeTasker/blob/main/android/README.md). Review that project and its wrapper before running it.

The tested macOS build used the already-installed SDKMAN Java `21.0.4.0-graal`. In the bridge's `android/` directory, if its existing `.sdkmanrc` selects that candidate:

```bash
source "${SDKMAN_DIR:-$HOME/.sdkman}/bin/sdkman-init.sh"
sdk env
```

Set the Android SDK root to its actual installation, not the `platform-tools` directory. The working SDK included platform 35; use the bridge's current build requirements for build-tools versions. A missing SDK produces `SDK location not found` even when Java and Gradle work.

```bash
export ANDROID_HOME="/absolute/path/to/your/Android/sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
./gradlew assembleDebug
"$ANDROID_HOME/platform-tools/adb" install -r app/build/outputs/apk/debug/OlleeWatchForTasker-debug.apk
```

Run these commands in the separate bridge checkout, not this folder. A Homebrew command-line-tools SDK normally lives under `$(brew --prefix)/share/android-commandlinetools`; a repo-local SDK is also possible, but use `$PWD` only if it actually contains the SDK. Review and accept any required SDK licenses yourself. Debug APKs are signed automatically. Keep the same signing key for updates; `adb install -r` preserves data when package and signature match. Do not uninstall the existing app merely to bypass a signature mismatch.

### Phone permissions and ownership

Grant the bridge its requested Bluetooth/location/notification permissions and background/battery exemption. Android 11 BLE scanning may also require location services enabled. Grant **Tasker Notification Access** separately: permission to display notifications is not permission to inspect media sessions. Keep Tasker enabled and start a player once so Android has a media session.

Keep the bridge connected with auto-reconnect and, if reliable, **Request low power** enabled. This asks for lower-power BLE parameters; actual savings have not been measured. The watch uses RTC events for retries and has no continuously running millisecond polling interval. It cannot initiate a connection or switch Bluetooth on/off through the documented Forge API.

Pause the bridge before using the official Ollee app to upload the face, then close that app and resume the bridge. Optional Tasker handoff: **Application → Ollee**, enter task **Ollee: Connection → Pause link**, exit task **Resume link**. Export that extra profile separately or include it in a Tasker project; do not assume the media profile includes it.

## Protocol and Tasker contract

| Direction | Exact lowercase payload | Meaning |
| --- | --- | --- |
| Watch → phone | `state` | Read current playback; safe to repeat. |
| Watch → phone | `playpause`, `next`, `previous`, `volume_up`, `volume_down` | Execute once; never automatically replay. |
| Phone → watch | `ready` | Phone notification subscription is ready on a normal Forge connection; not playback state. |
| Phone → watch | `play` / `stop` | Observed playing / paused, stopped, or no active session. |
| Phone → watch | `error` | Access, action, session, or state unavailable; not Bluetooth disconnected. |

For every phone reply, use **Ollee: Send message**, format **Text**, saved watch, and **Send the message only** checked. Send `%media_reply` or literal `ready`, without quotes, spaces, newline, JSON, `OW` prefix, tone, or repeat count. `%ollee_state` describes the link, not playback. A successful BLE write does not prove that the face received it while off screen.

Maintain one **Ollee Watch Event → Message received from watch → Matches regex** profile, with this exact expression:

```regex
^(state|playpause|next|previous|volume_up|volume_down)$
```

Do not include surrounding quotes or slashes. The working setup used this simpler expression after a saved backslash-A/backslash-z filter failed to match. Save the plugin configuration and apply Tasker's edits before testing.

The dispatcher sets local `%media_command` from `%ollee_message`, executes its complete **Java Code** action with **Return = `%media_reply`**, then sends that variable raw. Check that the embedded script contains both helper bodies, the active-session query, command dispatch, and its final exception handlers. An action ending at an opening brace is not a usable export, even if a different manually tested task contains the complete code.

The Java implementation uses Tasker's bound notification listener with `MediaSessionManager.getActiveSessions()`, consistently selecting priority index 0. Play/pause uses observed state and supported transport actions; skips require their advertised capabilities. Volume targets that session's output, including remote output when supported. Fixed-volume outputs return `error`. Missing state/access, unsupported actions, and transitional/error playback states do not become an invented `stop`; an empty session list yields `stop` only for a state query.

Commands are asynchronous, so an immediate observed reply can still be the old state. A delayed state-only follow-up is safe; replaying the original command is not. Guard failed Java actions and unexpected reply values, and inspect `%media_error`, `%err`, and `%errmsg` locally. Keep variables lowercase/local and avoid logging player metadata or notification contents. Do not enable duplicate control profiles. For rapid input, follow Tasker's [ordering rules](https://tasker.joaoapps.com/userguide/en/tasks.html); “Run Both Together” alone does not serialize tasks.

An optional **Watch connected** profile can send raw `ready` and a state snapshot. It is not currently included in this single-profile export. An existing BLE connection produces no new connect event on face entry, so the watchface also requests state itself. Physical connection precedes notification readiness; a missed first request is handled by state-only retries. Some bridge revisions can report connected despite a missing Forge TX characteristic; establish an actual watch-originated message before assuming the notification path works.

## Watchface behavior and tuning

The supplied final script shows `nnedia` and `ctrlr` for one second each, then `Bt con` before querying state. It ignores incoming messages during the splash. If startup prefetch is introduced later, treat it as a separate behavior change and add matching tests rather than silently mixing development versions.

| Constant | Default | Meaning |
| --- | --- | --- |
| `SPLASH_MS` | `1000` | Duration of each title. |
| `CONNECTED_MS` | `1000` | Connected-screen delay before the first state query. |
| `STATE_TIMEOUT_MS` | `3000` | Initial retry interval after a state query. |
| `PLAY_PAUSE_MS` | `3000` | Minimum play/pause feedback time before fresh-state reconciliation. |
| `FEEDBACK_MS` | `1000` | Skip/volume feedback and follow-up query delay. |
| `DOUBLE_MS` | `500` | Window for interpreting a second short press as volume. |
| `LONG_MS` | `750` | Next/previous trigger while held, once per hold. |

After play/pause feedback, the face asks for fresh state without first redrawing its cached pre-command state. This prevents the old `stop` → brief `play` → `stop` cache flash; increasing feedback alone only postponed that bug. The requested-action text remains until a valid reply arrives. Skips and volume retain their one-second feedback behavior. No request IDs exist, so arbitrarily late/out-of-order phone replies remain a protocol limitation.

Use only Forge globals and `Ollee` timers. Four slots are shared; one hold timer permits simultaneous buttons alongside feedback and pending taps. RTC retry events allocate no slot. Measure elapsed time with `new Date().getTime()`, not the sleep-paused button tick count. Keep hooks at top level, event subscription bits intact, and display spaces exact, including ` VOL-+` and ` VOL -`. The firmware script limit is 8158 UTF-8 bytes; the regression suite checks source size as well as behavior.

## Edit, test, export, and upload

1. Edit `mediaControllerFace.js` here, not a stale copy in the emulator checkout. Keep working strings and button semantics intact unless deliberately changing them.
2. Run watchface tests from this folder:

   ```bash
   node --test tests/media_control.test.cjs
   ```

3. Load the file into Forge Emulator and click **Run**. Its Bluetooth panel simulates the phone: send raw `play`, `stop`, `ready`, and `error`; toggle **phone connected** and inspect the log. Test M exit/re-entry, holds, and double presses. This is not real phone/BLE/media-session testing.
4. For phone logic changes, edit the task inside Tasker, verify on the phone, then export the profile **with its associated task** back to `tasker_profile.xml`. Do not hand-edit XML, hardcode a watch address, or distribute private variables. Remove temporary debug Flashes. Include any extra ready/handoff profiles if advertised, or document them as optional.
5. Run the separate artifact checks:

   ```bash
   python3 -B -m unittest discover -s tests -p 'test_tasker_export.py'
   ```

   This currently fails on the known truncated Java export. It checks XML structure, included tasks, required Java implementation markers, and raw replies; it does not compile BeanShell or replace a real import test.

6. Import the refreshed export on a clean Tasker setup and exercise all six controls, notification-access errors, no active player, repeated face entry, locked-screen/background operation, and reconnects. A successful manual task run alone does not verify the exported profile.
7. Pause the bridge, upload this folder's JS through **Ollee app → Settings → Forge Apps → Load from file** to A/B/C, close the official app, then resume the bridge. Script-only changes need neither an APK rebuild nor a Tasker re-import.

## Troubleshooting

Test one direction at a time:

1. **Phone → watch:** manually send raw literal `play` or `stop` with the face visible past its splash. The display should change; these messages do not start or stop phone playback.
2. **Media APIs:** in a temporary task, set `%media_command` to literal `state`, then run a copy of the complete working Java action with Return `%media_reply`. Flash `reply:%media_reply error:%media_error err:%err errmsg:%errmsg`. Unset diagnostic variables may appear literally. If this works but the dispatcher does not, compare the dispatcher's saved code and Return field.
3. **Watch → Tasker:** temporarily Flash `Watch received:%ollee_message` at dispatcher entry. Expect `state`; `%ollee_hex` should be `7374617465`. No Flash means inspect the enabled message profile, saved regex, and event delivery before troubleshooting the media code. Remove the Flash afterward.

On an authorized USB-debugging connection, bridge builds with event diagnostics expose:

```bash
adb logcat -s OlleeEvent:D '*:S'
```

Look for `Requesting query: type=MESSAGE, bytes=5` and `Query satisfied: type=MESSAGE, bytes=5`. A filter mismatch explains why that profile did not run. A CONNECTED profile rejecting MESSAGE, or an initialization query missing pass-through data, can be normal. Duplicate query logs alone do not prove duplicate media actions. Do not rebuild the APK to fix a saved regex or truncated Java action. Internal byte-array pass-through was hardened to supported hex strings during development, but was not established as the cause of the observed setup failures.

## Before publishing

- Replace the pending Tasker export, pass both test commands, and verify an actual fresh import on Android.
- Confirm the JS and XML are the same versions tested together; remove the README export warning only after replacement and validation.
- Add the user-provided screenshot/GIF in place of the README placeholder.
- Keep `.idea/`, `.venv/`, local SDKs, keystores, signing passwords, and temporary recovery files out of the repository. No Git initialization, commits, or pushes are part of this preparation.
- Choose a project license before distributing publicly; linked upstream licenses do not automatically license this project's files.

## References

- [Forge Emulator and watch API](https://github.com/olleewatch/forge_emulator)
- [OlleeTasker setup and build instructions](https://github.com/cbnathanael/OlleeTasker/blob/main/android/README.md)
- [Tasker Java Code helpers and Return field](https://tasker.joaoapps.com/userguide/en/help/ah_java_code.html)
- [Android MediaSessionManager](https://developer.android.com/reference/android/media/session/MediaSessionManager)
- [Android MediaController](https://developer.android.com/reference/android/media/session/MediaController)
- [Android debug builds and signing](https://developer.android.com/build/building-cmdline)
