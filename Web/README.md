# PUvniverse for browsers

Open **Guide** in the title bar or read the [complete guide](../Guide.md) for menus, flight, local playlists, video export and Chillzone.

The observatory mirrors the Windows app’s generator, palettes, quality profiles, flight controls and universe settings. Refreshing creates a new sky with its own stars, gas, dust, meteors, binary stars and orbiting black holes. **R** replays the current sky from the starting point. Particle quality starts at **High**. The default **Adaptive** palette follows the colors of each sector. The WebGL 2 renderer ports the desktop particle shaders, including their cloud seeding, cloud-current merging, lit volumetric cloud shading, spectral star families with live optical flare motion, dust extinction, highlight-weighted bloom, halation, lens ghosts, chromatic aberration and filmic grading, along with the shared black-hole ray tracer and procedural electron music visualizer. Frame rate and individual pixels can vary by graphics driver and display.

Drag to look around. Use **W**, **A**, **S**, **D** or the arrow keys to travel, **E** and **Q** to rise and descend, and **Shift** to boost. Use **F** for auto flight, **P** to pause motion, and **R** to reset the view. **Tab** hides or reveals the panels while the field has focus. Use **F12** or the **Generate 4K image** button to download the scene as a 3840 × 2160 PNG. Auto flight is on by default. The observatory starts paused when the browser requests reduced motion. The sky appears before the first track starts downloading. If your browser blocks autoplay, click in space, press a flight key or choose Play to load the music.

The field of view starts at its minimum of **0%** (80°) and reaches **100%** (120°). **Binary star** and **Black hole** turn the camera without changing your flight or pause settings. If no target is in range, the app places one outside your view and remembers it until you refresh.

The window controls operate within the page. Minimize hides the panels, maximize toggles browser full screen, and close suspends flight until you resume. The workspace scrolls below 960 × 640. Above 1536 × 960, the controls stay centered and space fills the screen.

In **Music**, open **Queue** or **Saved**. Use **Previous** and **Next** to loop through pages. With either portal focused, press Home or End to jump to the first or last page.

Slider adjustments send a brief pulse of orbiting particles along the track. The pulse follows the browser’s reduced-motion preference.

The [Windows builds](../README.md) and this browser edition are free. The optional Microsoft Store donation purchase is pending. [Email support](mailto:o0webspace0o@gmail.com).

Open **Universe** on the right to [transfer space, camera and electron settings](../Guide.md#transferring-settings-in-the-browser). Use compatible versions of the app.

Choose **Record 4K** from any guide step to download a silent 5.6-second demonstration. [See how recording works](../Guide.md#recording-one-step-in-the-browser).

The particle interface uses a local copy of [Oxanium](https://github.com/google/fonts/tree/main/ofl/oxanium) by Severin Meyer, distributed with its [SIL Open Font License](Public/Oxanium%20license.txt).

## Preview and deployment

Run the following from the `Web` folder with Node.js and npm available.

```powershell
npx wrangler dev --port 8788
```

Wrangler runs `Prepare.mjs` to copy the browser modules from `Modules` and package the shaders, guide, music and controls in `Public/Shared`. The Worker serves the observatory and routes `/chillzone` WebSockets to one public Durable Object. The production route is [o0space0o.app](https://o0space0o.app/).

Chat, presence and WebRTC signaling use WebSockets. The Worker forwards session descriptions and ICE candidates only between the participants establishing a connection. Media flows between devices with Cloudflare's free STUN service for address discovery. The app needs no SFU credentials or TURN configuration.

The Windows preview built with `Build.ps1 -LocalChillzone` writes `PUvniverse.exe` under `Build\Preview\Arm64` or `Build\Preview\X64`. It connects to the local Worker on port 8788. Regular builds use the production route.

On refresh the browser revalidates the page and its assets against Cloudflare’s ETags. Matching content returns `304 Not Modified`, so the browser can reuse the saved copy. Changed content is downloaded with its new ETag.

```powershell
npx wrangler deploy
```

The Worker route overlays the previous origin. Its DNS record still points to that origin. [Cloudflare Workers routes](https://developers.cloudflare.com/workers/configuration/routing/routes/)
