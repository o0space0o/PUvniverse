# PUvniverse for browsers

[Open the observatory](https://o0space0o.app/) · [User guide](../Guide.md) · [Windows downloads](../README.md#get-puvniverse) · [Email support](mailto:o0webspace0o@gmail.com)

The observatory runs in a desktop browser with WebGL 2 and floating-point render targets. Every refresh creates a new environment. **Universe → Save environment** keeps an environment on this device so you can return to it later. **R** takes you back to the starting point in the current environment.

> **Hardware and stability**
> We tested PUvniverse on a Microsoft Windows Dev Kit 2023 with **32 GB of RAM**. We haven’t tested PCs with less memory and can’t guarantee they’ll run it reliably. The app may crash. If the PC stops responding, it may restart unexpectedly. Save your work before testing higher particle quality or 4K exports.

Browsers with Web Locks run one observatory per site and browser profile. A second tab waits until the first closes. Separate browsers, profiles and the Windows app can run independently. The website cannot measure free system RAM. Use one copy at a time to reduce memory use.

## First flight

Each refresh shuffles the songs enabled for autoplay in the GitHub catalog. The opening uses the same pulsing core and twelve orbiting particles as Windows. The core stays in motion while the browser prepares the menus and asteroids. Preparation can extend the 14-second opening. The player requests music once the expansion begins. If your browser blocks autoplay, choose **Play** below the electron.

Auto flight moves at **1.3×** the selected speed (13 u/s at the default 10 u/s setting). The camera turns to reveal formations behind you, then favors directions you haven’t seen recently. Drag to take over. With reduced motion, press **P** to fly straight. The starting palette is **Adaptive** and environment quality is **Low**. Change **Camera → Movement → Overlay opacity** from its 50% default to adjust the haze behind the controls.

Drag through either pole for continuous 360° rotation. With pointer lock enabled you can keep turning past the screen edge. Release the button or press **Esc** to release the pointer. If pointer lock is unavailable, you can continue with another drag.

Use **W A S D** or the arrow keys to travel, **E** and **Q** to move up and down relative to the camera, and **Shift** to boost. **F** toggles auto flight and **P** pauses or resumes motion. **Tab** hides or reveals the panels while the environment has focus. Right-click the environment for quick actions.

The field of view starts at **100%** (100°) and ranges from **80%** to **120%**. **Binary star** and **Black hole** turn smoothly toward a system once while preserving your flight and pause settings. Drag to take over mid-turn. If no target is in range, the app places one outside your view and remembers it until you refresh.

Hold a menu’s grip until arrows appear, then drag to reposition it. Universe and Games share the right-hand position. Chillzone remembers its own position during the session. Minimize hides the panels, maximize toggles browser full screen, and close suspends flight until you resume. The workspace scrolls below 960 × 640. On wider displays, the environment fills the screen and you can move a menu to the outer edge.

## Saving and sharing

- Press **F12** or choose **Generate 4K image** to download a 3840 × 2160 PNG of the environment.
- Choose **Guide** in the title bar for 84 steps covering the menus, music packs and 43 settings. Seven steps highlight the Games icon and explain how to play. They leave the game closed. On any step, **Record 4K** saves a [silent 5.6-second demonstration](../Guide.md#recording-one-step).
- Select **Store** in the title bar to open the [Microsoft Store listing](https://apps.microsoft.com/detail/9MZ6WTZ6CT1P) for Windows.
- Choose **Music** to [manage local tracks and playlists](../Guide.md#music-and-the-electron). The browser streams verified song sections and plays local MP3 or WAV recordings.
- Open **Music → Packs** and select a rotating record or title to browse its tracks. Select a song’s row to add it, or use the separate download arrow above **Pack** for the [whole pack](../Guide.md#adding-a-music-pack). **Search songs** finds pack names and track titles. *24.12.26* requires 18+ confirmation because its lyrics reference marijuana.
- The browser verifies downloads from GitHub through Cloudflare. A plus sign means **Add** from the local cache, a checkmark means **Queued**, and the animated wave marks the playing track. To keep the queue and downloaded tracks in site storage, name the playlist in **Music → Manage** and choose **Save**.
- In **Video → Previews**, [generate five 4K screenshots and two silent 20-second videos](../Guide.md#generating-previews) as a single ZIP.
- In **Video → Movie**, choose **Show menus** or **Run Guide** if you want the controls in your recording. Then [preview or export a 4K music video](../Guide.md#recording-a-music-video). Browser encoding requires OffscreenCanvas and WebCodecs with H.264 and AAC encoding. A full export also requires access to a local file picker or private browser storage.
- Open **Universe** to [transfer space, camera and electron settings](../Guide.md#transferring-settings) between compatible Windows and browser versions.
- Open [Chillzone](../Guide.md#chillzone) for public chat, direct voice, cameras and screen shares. Guest audio starts muted. Press **M** to mute all selected voices or restore the previous mix.

## Games

Choose the gamepad in the title bar. Finish any export or permission request and stop outgoing Chillzone streams first. Opening Games leaves the room. **Games → Library → Launch game** fades the menus, preview and electron out and brings the game controls into the same environment. Music and flight continue. **End game** or **Esc** fades the game library back in. With reduced motion or **Portal motion** at zero, the switch is immediate.

| During a game | Action |
| --- | --- |
| Move and click, or tap | Aim and shoot |
| Arrow keys, **Enter** | Move the sight and fire. Hold **Shift** for smaller steps. |
| Drag | Look around |
| **W A S D**, **E**, **Q**, **Shift** | Continue flying |
| **P** | Pause or resume the game and flight |
| **Tab** with the play area focused | Hide or show the score and controls |
| **F12** | Save the environment alone |

The pulsing edge marker shows the launch side and color of the next star. It returns when you can fire again. A hit briefly turns the sight amber. **Surface hit** or **Breakthrough** tells you whether the star pierced the rock. The whole asteroid disperses in one wave. A follow-up shot can hit material that is still attached. See [Playing Shoot the asteroid](../Guide.md#playing-shoot-the-asteroid).

Open **Games** to see particles assemble into an asteroid in **Library**. Choose **Inspect rock**, then **Previous** or **Next** to pull the rock through that portal. The replacement emerges from the opposite portal. Drag to turn it and scroll to zoom.

Click the rock to fire at a specific spot or select **Test impact** for a diagonal shot. Fine particles scatter in front of and behind the menu. Watch larger pieces tumble through the dust. The timeline marks contact, displays simulation time and changes from **Forward** to **Rewinding** as the burst disperses. Rewind starts automatically within seven seconds of unpaused playback. **Pause** and orbit to examine the impact, **Resume** to continue or **Restore rock** to reset immediately.

In **Games → Settings**, adjust magnification and rotation. **Star power** sets a repeatable strength in the inspector and a baseline for stars of varying energy in play. **Impact speed** sets the playback rate. Both modes briefly slow to one eighth of that rate at contact, then ease back. The camera responds to the strike unless reduced motion is enabled.

**Asteroid quality** defaults to **Low** for both views. Choose **Medium**, **High** or **Ultra** for finer detail. The environment keeps its own quality setting. The impact simulation and menu timing stay the same across levels. Switching between **Library**, **Inspect** and **Settings** preserves the current impact. Press **Esc** in the inspector to return to Universe. The browser keeps prepared asteroid data while memory permits. See the [Games controls](../Guide.md#inspecting-asteroids).

## Rendering

The WebGL 2 renderer follows the [Windows engine](../Engine.md) for stars, gas, dust, meteors, binary stars and black holes. **Low** is the default particle quality. Choose **Medium**, **High** or **Astronomical** for more detail. Settings from the former Browser and Adaptive modes import as Low.

Live rendering uses a device pixel budget. It normally allows up to 1920 × 1080 pixels or the equivalent at your display’s aspect ratio. If the browser reports 2 GB of memory or less, the limit is 1600 × 900. With more than 4 GB reported, it rises to 2560 × 1440. Recovering from a graphics failure can lower the limit. **4K captures** use 3840 × 2160 and the selected particle budget.

The **Adaptive** palette gives each formation a tint that stays with the gas as you fly through it. The particle menus adjust to bright backgrounds. Frame rate and individual pixels can vary by graphics driver and display.

The particle interface uses a local copy of [Oxanium](https://github.com/google/fonts/tree/main/ofl/oxanium) by Severin Meyer, distributed with its [SIL Open Font License](../Resources/Oxanium%20license.txt).

## Preview and deployment

From the `Web` folder, use Node.js and npm to start a local preview.

```powershell
npx wrangler dev --port 8825
```

Open [the local preview](http://127.0.0.1:8825/). Wrangler runs [Prepare.mjs](Prepare.mjs) to generate the site in `Web/Build`. Run `node Prepare.mjs` from the `Web` folder to prepare the files offline.

Edit the application in [Shared/Observatory](../Shared/Observatory/). [Tools/Observatory.mjs](../Tools/Observatory.mjs) assembles the same modules, fonts, shaders, controls, guide and music metadata for the browser and the local Windows Games layer. The website adds the privacy page, preview gallery and Cloudflare rules from [Public](Public/). Windows builds use the shared assets.

To test the same local room on Windows, add `-LocalChillzone` to a [Windows build command](../Engine.md#build-for-windows). The preview executable goes to `Build\Preview\Arm64` or `Build\Preview\X64` and connects to the local Worker on port 8825. Regular Windows builds use the production route.

[Worker.js](Worker.js) serves the observatory and routes `/chillzone` WebSockets to a Durable Object for chat, presence and WebRTC signaling. The Worker forwards session descriptions and ICE candidates only between the participants establishing a connection. Media flows between devices using Cloudflare STUN for address discovery. Direct connections expose peer IP addresses. The app uses no SFU or TURN relay.

[Generate previews](../Guide.md#generating-previews) saves screenshots and videos on the user's device. The [public gallery](https://o0space0o.app/Previews/) uses the two approved screenshots in [Public/Previews](Public/Previews/) and links to the flight recording on GitHub. [The asset ignore file](Public/.assetsignore) limits Cloudflare uploads from that directory to the gallery and its listed images.

After preview approval, an authorized maintainer can deploy the Worker and assets to [o0space0o.app](https://o0space0o.app/) using the route in [wrangler.jsonc](wrangler.jsonc).

```powershell
npx wrangler deploy
```

The [response headers](Public/_headers) request `no-store` for the page, scripts and styles so a refresh loads the current interface and shaders. The [music player](../Shared/Observatory/Music%20stream.js) reads compressed audio in 256 KiB blocks and verifies each block against the [catalog](../Shared/Albums.json) before decoding it. See [Updating the music library](../Tools/Music.md) for the GitHub publishing steps.

The Cloudflare Worker reads track ranges from the music packs on GitHub. It allows browsers to cache versioned responses for up to one day. The catalog and unversioned responses use `no-store`. Browser storage limits and privacy settings can shorten the cache lifetime.
