# PUvniverse for browsers

[Open the observatory](https://o0space0o.app/) · [User guide](../Guide.md) · [Windows downloads](../README.md#get-puvniverse) · [Email support](mailto:o0webspace0o@gmail.com)

The observatory runs in a desktop browser with WebGL 2 and floating-point render targets. Every refresh creates a new environment. **Universe → Save environment** keeps an environment on this device so you can return to it later. **R** takes you back to the starting point in the current environment.

> **Hardware and stability**
> We tested PUvniverse on a Microsoft Windows Dev Kit 2023 with **32 GB of RAM**. We haven’t tested PCs with less memory and can’t guarantee they’ll run it reliably. The app may crash. If the PC stops responding, it may restart unexpectedly. Save your work before testing higher particle quality or 4K exports.

Browsers with Web Locks run one observatory per site and browser profile. A second tab waits until the first closes. Separate browsers, profiles and the Windows app can run independently. The website cannot measure free system RAM. Use one copy at a time to reduce memory use.

## First flight

Each refresh shuffles the seven included songs. Streaming begins once the environment appears and playback is allowed. After the 14-second opening, drag to look around. Auto flight starts enabled. If your browser requests reduced motion, press **P** to start moving. If it blocks autoplay, choose **Play** below the electron.

Drag through either pole for continuous 360° rotation. With pointer lock enabled you can keep turning past the screen edge. Release the button or press **Esc** to release the pointer. If pointer lock is unavailable, you can continue with another drag.

Use **W A S D** or the arrow keys to travel, **E** and **Q** to move up and down relative to the camera, and **Shift** to boost. **F** toggles auto flight and **P** pauses or resumes motion. **Tab** hides or reveals the panels while the environment has focus. Right-click the environment for quick actions.

The field of view starts at its minimum of **0%** (80°) and reaches **100%** (120°). **Binary star** and **Black hole** turn smoothly toward a system once while preserving your flight and pause settings. Drag to take over mid-turn. If no target is in range, the app places one outside your view and remembers it until you refresh.

Hold a menu’s grip until arrows appear, then drag to reposition it. Minimize hides the panels, maximize toggles browser full screen, and close suspends flight until you resume. The workspace scrolls below 960 × 640. Above 1536 × 960, the controls stay centered and space fills the screen.

## Saving and sharing

- Press **F12** or choose **Generate 4K image** to download a 3840 × 2160 PNG of the environment.
- Choose **Guide** in the title bar to explore the menus. On any step, **Record 4K** saves a [silent 5.6-second demonstration](../Guide.md#recording-one-step).
- Choose **Music** to [manage local tracks and playlists](../Guide.md#music-and-the-electron). In **Video**, [preview or export a 4K music video](../Guide.md#recording-a-music-video). Browser encoding requires WebCodecs. A full export also requires access to a local file picker or private browser storage.
- Open **Universe** to [transfer space, camera and electron settings](../Guide.md#transferring-settings) between compatible Windows and browser versions.
- Open [Chillzone](../Guide.md#chillzone) for public chat, direct voice, cameras and screen shares. Guest audio starts muted. Press **M** to mute all selected voices or restore the previous mix.

## Games

Select **Games → Inspect → Launch game** to shoot passing asteroids in the current environment. Click or tap to shoot, drag to look around, and press **P** to pause. The pulsing edge marker shows the launch side and color of the next star. A hit briefly turns the sight amber. Every hit disperses the whole asteroid in one particle burst. **End game** or **Esc** returns to the inspector. See [Playing Shoot the asteroid](../Guide.md#playing-shoot-the-asteroid).

Open **Games → Inspect** to see particles assemble into an asteroid as the menu opens. Choose **Previous** or **Next** to pull the rock through that portal. The replacement emerges from the opposite portal. Drag to turn it and scroll to zoom.

Click the rock to fire at a specific spot or select **Test impact** for a diagonal shot. Fine particles scatter in front of and behind the menu. The timeline marks contact, displays simulation time and changes from **Forward** to **Rewinding** as the burst disperses. Rewind starts automatically within seven seconds of unpaused playback. **Pause** and orbit to examine the impact, **Resume** to continue or **Restore rock** to reset immediately.

In **Games → Settings**, adjust magnification and rotation. **Star power** sets a repeatable strength in the inspector. In play it sets the baseline for stars of varying energy. **Impact speed** sets the playback rate. Both modes briefly slow to one eighth of that rate at contact, then ease back. The camera responds to the strike unless reduced motion is enabled. Both views use the current particle quality and preserve the same impact simulation across levels. Changing pages between **Inspect** and **Settings** preserves the current impact. **Esc** returns to the Universe menu and releases the particle buffers. See the [Games controls](../Guide.md#inspecting-asteroids).

## Rendering

The WebGL 2 renderer follows the [Windows engine](../Engine.md) for stars, gas, dust, meteors, binary stars and black holes. **Browser** is the default particle quality. It starts at High, lowers detail when frames repeatedly arrive late and waits for smooth flight before increasing detail. Choose **High**, **Ultra** or **Astronomical** for a fixed level. Settings saved with Browser select **Adaptive** on Windows and vice versa.

Browser mode keeps a steady live pixel budget as detail changes. It normally allows up to 1920 × 1080 pixels or the equivalent at your display’s aspect ratio. If the browser reports 2 GB of memory or less, the limit is 1600 × 900. With more than 4 GB reported, it rises to 2560 × 1440. Recovering from a graphics failure can lower the limit. **4K captures** still use 3840 × 2160 with High particle counts.

The separate **Adaptive** palette follows the colors of each sector. The particle menus adjust to bright backgrounds. Frame rate and individual pixels can vary by graphics driver and display.

The particle interface uses a local copy of [Oxanium](https://github.com/google/fonts/tree/main/ofl/oxanium) by Severin Meyer, distributed with its [SIL Open Font License](Public/Oxanium%20license.txt).

## Preview and deployment

From the `Web` folder, use Node.js and npm to start a local preview.

```powershell
npx wrangler dev --port 8825
```

Open [the local preview](http://127.0.0.1:8825/). Wrangler runs [Prepare.mjs](Prepare.mjs) to copy the browser modules from `Modules` and package the shaders, guide, music and controls in `Public/Shared`. Edit the source files to keep your changes through the next build.

To test the same local room on Windows, add `-LocalChillzone` to a [Windows build command](../Engine.md#build-for-windows). The preview executable goes to `Build\Preview\Arm64` or `Build\Preview\X64` and connects to the local Worker on port 8825. Regular Windows builds use the production route.

[Worker.js](Worker.js) serves the observatory and routes `/chillzone` WebSockets to a Durable Object for chat, presence and WebRTC signaling. The Worker forwards session descriptions and ICE candidates only between the participants establishing a connection. Media flows between devices using Cloudflare STUN for address discovery. Direct connections expose peer IP addresses. The app uses no SFU or TURN relay.

After preview approval, an authorized maintainer can deploy the Worker and assets to [o0space0o.app](https://o0space0o.app/) using the route in [wrangler.jsonc](wrangler.jsonc).

```powershell
npx wrangler deploy
```

The [response headers](Public/_headers) request `no-store` for the page, scripts and styles so a refresh loads the current interface and shaders. [Music preparation](Music%20segments.mjs) copies the original compressed frames into independently playable six-second sections. Live playback schedules one section ahead. The video worker requests sections as it renders, and a three-second preview uses just the first one.

Cloudflare serves the sections as static files. Each URL identifies the compressed bytes, so the browser can reuse sections for up to 30 days and fetch changed recordings under new URLs. Browser storage limits and privacy settings can shorten that time.
