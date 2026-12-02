# Ollee Media Controller (WatchFace)

A low-power watchface for Ollee Watch to control your phone's active Android media session, using [Tasker](https://tasker.joaoapps.com/) and [OlleeTasker](https://github.com/cbnathanael/OlleeTasker).

Play/pause, skip tracks, and adjust volume of your smartphone from your 80s Casio watch!

![WatchFaceDemo](media/watchface_demo.gif)

## Usage

| Watch button   | Action         |
| -------------- | -------------- |
| Double press L | Volume down    |
| Double press A | Volume up      |
| Hold L         | Previous track |
| Hold A         | Next track     |
| Single press A | Play/pause     |
| Single press L | Play/pause     |

Hold actions fire after 750 ms, while still held. Single presses wait briefly to distinguish a double press.

## Installation

1. In the official Ollee app, open **Settings → Forge Apps → Load from file**. Upload [`mediaControllerFace.js`](mediaControllerFace.js) from this folder to any slot: A, B, or C.
   - This instruction may change once the Ollee Forge App Store is live.
2. Install Ollee Watch for Tasker using its [upstream setup instructions](https://github.com/cbnathanael/OlleeTasker/blob/main/android/README.md). Select your watch, grant permissions, allow background operation, and enable auto-reconnect. **Request low power** is optional: leave it off for lower latency, or enable it if battery savings matter more than response time.
3. Pause the OlleeTasker link whenever using the official Ollee app; resume it afterward. The upstream instructions explain automatic handover.
4. Import `tasker_profile.xml` from Tasker's **Profiles** tab. Grant Tasker's requested permissions, including **Notification Access**, and allow it to run in the background.
5. Start playback in your phone's player once, then open the watchface and wait for `play` or `stop` before using the buttons.

## Development / Contribution

Developed with the [Forge Emulator](https://github.com/olleewatch/forge_emulator). See [the development guide](docs/development.md) for environment setup, testing, and the edit–test–upload workflow.
