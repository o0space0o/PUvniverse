# Inside PUvniverse

[Project overview](README.md) · [User guide](Guide.md) · [Browser project](Web/README.md)

## Build for Windows

Install **Visual Studio 2022 Build Tools** with the MSVC C++ tools for your target architecture, **Windows SDK 10.0.26100.0** with C++/WinRT, and **Node.js** with `node.exe` on your path. Keep the `Media`, `Shared`, `Tools` and `Web` folders alongside the native sources. From the project root in Windows PowerShell, run the line for your target.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build.ps1 -Architecture arm64
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build.ps1 -Architecture x64
```

[Build.ps1](Build.ps1) downloads and verifies the WebView2 SDK on the first build. [Bundle games.mjs](Tools/Bundle%20games.mjs) runs [Prepare.mjs](Web/Prepare.mjs) and packages the local Games assets into the executable’s resources. The build compiles the Direct3D shaders and links the executable. The ARM64 build goes to `Build\Arm64\PUvniverse.exe` and the x64 build to `Build\X64\PUvniverse.exe`. Add `-KeepIntermediate` to keep object files and compiled shaders.

The Windows app can run without a web deployment. Games requires the Microsoft Edge WebView2 Runtime with WebGL 2 support. Chillzone uses WebView2 and needs a network connection. The `--cpu` switch selects WARP for the native Direct3D renderer. WebView2 manages its own rendering device.

### App icons

[Electron.png](Resources/Electron.png) is the transparent master. Run [Prepare icons.ps1](Tools/Prepare%20icons.ps1) after changing it. It generates the multi-size Windows icon and browser favicon. Include the three PNGs in [Store assets](Resources/Store/Assets/) at the matching paths inside the MSIX package, with `BackgroundColor="transparent"`. Upload [App tile.png](Resources/Store/App%20tile.png) separately to the 1:1 app tile slot in the Store listing. This image is 300 × 300 pixels. Store surfaces can add their own background.

<details>
<summary>Original icon prompt for the built-in image generator</summary>

Create a single square premium desktop app icon for PUvniverse, a deep space particle observatory. A powerful tiny white-blue four-point stellar singularity at the center of a three-dimensional atom. Three bold, luminous, elegantly interlocking elliptical electron orbits, forming a compact round six-lobed silhouette. One icy turquoise/cyan, one sapphire-to-ultraviolet, one golden amber-to-coral. Strong, saturated sapphire shadows along the edges to read on white and black. Each orbit is a tapering ribbon of densely compressed microscopic stardust with a bright continuous backbone, a bead of concentrated stellar light, a few fine resolved orbiting grains close to the rim and clear over-under crossings. Distinct flow and sculpted depth like a long exposure of light in motion. Sharp optical highlights. Wide clear gaps between orbits, strong graphic silhouette recognizable even at 24px, extraordinary fine detail at full size. Center precisely, visually balanced and as tall as wide, fill 92% of square with small equal margin, no clipping. Transparent negative spaces between all arms. True transparent alpha background, no square, no disk, no backdrop, no scenery or surrounding haze, no lettering or type, no thin wire outlines, no extra symbols, no template. Standalone finished icon, front view.

</details>

## Project map

| Location | Role |
| --- | --- |
| [Source](Source/) | Windows application, camera, environment, rendering, particle controls, music and video export |
| [Shaders](Shaders/) | Direct3D 11 star, gas, interface and image processing passes |
| [Resources](Resources/) | Embedded Windows resources, including the Oxanium typeface |
| [Web](Web/) | Browser application, Games modules, WebGL 2 renderer and Chillzone service |
| [Shared](Shared/) | Control definitions, tour content, track list, Windows Chillzone scripts and shared shader code |
| [Tools](Tools/) | Generating the Windows star color table, bundling Games and [preparing music packs](Tools/Music.md) |

### Guide and settings

[Controls.inc](Shared/Controls.inc) defines the ranges and defaults for 43 settings. [Guide.inc](Shared/Guide.inc) supplies their explanations. [Tour.inc](Shared/Tour.inc) combines these sections with 41 other lessons for 84 steps on Windows and in the browser. Both platforms include the music packs lesson. The seven Games steps highlight the gamepad while leaving the game closed. Recording one lesson captures its 5.6-second presentation with the interface and no sound.

[Settings.js](Web/Public/Settings.js) and [Preferences.cpp](Source/Preferences.cpp) read and write the portable settings. The default level uses file format 5. The three higher levels use format 3. Format 4’s automatic mode maps to the default. The format covers the environment, flight, camera and electron. Session-only Games controls, playlists, Chillzone identity and video options stay outside it.

## Rendering budgets

The renderer draws stars at the output resolution. The preset controls star candidates, gas samples in each of the 125 cells of the 5×5×5 streaming window and the resolution of the live gas layer. A 4K still renders both layers at full resolution with the selected particle budget.

Both platforms start at the lightest budget, called Low on the web and Medium on Windows. Windows monitors system and graphics memory headroom to cap live detail. The web uses a device memory estimate and lowers its ceilings after graphics allocation failures.

| [Browser](Web/Public/Quality.js) | [Windows](Source/Settings.h) | Gas samples per cell | Star candidates | Live gas scale per axis |
| --- | --- | ---: | ---: | ---: |
| Low | Medium | 8³ | 74,000 | 45% |
| Medium | High | 10³ | 102,500 | 60% |
| High | Ultra | 12³ | 228,000 | 75% |
| Astronomical | Astronomical | 14³ | 504,000 | 100% |

### Text and search

Each Windows interface keeps up to 96 DirectWrite layouts for plain labels of up to 96 UTF-16 code units. The key includes the text, font format and exact layout dimensions. Drawing still applies the current position, scale, ink and particle mask. Releasing the render target clears the cache. Trimmed filenames and the spaced repeat labels use their own layouts.

The Windows menu searches refresh their results when the query or music catalogue changes. Enter checks the latest query even if the next frame has yet to render. Both versions scroll long search text within the field to keep the caret visible.

### Changing detail during flight

The four budgets draw from one catalogue. Every world cell keeps the original 10³ grid. The lightest level uses a dispersed subset. The two highest levels add independently jittered samples within those same grid cells. Stars keep their layer-local IDs, including the reserved slots for binary pairs.

During a quality change, the renderer holds the larger catalogue in one buffer. Over 0.8 seconds it blends the light from extra stars and adjusts cloud radii and weights to account for the visible sample count. Changing the mode again starts from the current blend. The transition runs even when flight is paused. Reduced motion and urgent memory limits can apply the new budget immediately.

## From a seed to a flight

[Universe.cpp](Source/Universe.cpp) draws two random seeds for particles and regions. View resets, profile changes and stills keep the seeds. At the default region variation, each 4,096-unit sector in **Adaptive** mode blends one of six palettes with 12–42% of a second palette. Four weights give the cool, pale, warm and accent colors their own local strengths. The palette eases toward its new values as the camera crosses a boundary.

[Camera.cpp](Source/Camera.cpp) integrates thrust acceleration with a response rate of 4.5 per second. With no thrust, velocity is conserved so the camera coasts through space. Thrusting against the motion brakes. Positions use double precision. [Renderer.cpp](Source/Renderer.cpp) calculates offsets relative to the camera before sending them to the shaders.

Mouse movement and auto flight rotate a unit quaternion about the current screen axes. The camera retains its right and up directions through both poles. The relative rotation between frames determines the shutter sweep, including roll. Each meteor also stores the camera’s right axis at launch so its path remains fixed when the view turns through vertical.

**Binary star** and **Black hole** ease the view along the shortest arc toward a selected system while preserving flight and pause settings. A stationary target 90° to the side takes about 5.7 seconds to center, and one directly behind takes about 10 seconds. Tracking a moving target can take longer. The camera limits the turn rate to 0.55 radians per second and releases the target after a single turn. Dragging takes over immediately.

An angle θ from the view center maps to the radius `tan(θ/2) / tan(vertical field of view / 4)` in half-frame heights. This stereographic projection preserves the shape of small circles near the edges, so stars and cloud billboards do not stretch radially at the rim. Stars, clouds, meteors, binary pairs and black holes use the same mapping.

## Stars, binary systems and meteors

[Particles.hlsl](Shaders/Particles.hlsl) wraps three star fields around the observer with side lengths of 8,200, 4,600 and 2,800 world units. Each position has a stable key. Roughly one eighth of distant candidates belong to groups of 64 with a truncated Plummer density profile. The star richness control samples a fixed distribution so a turn of the camera leaves the same stars in place.

[Star colors.mjs](Shared/Star%20colors.mjs) integrates 15 wavelengths at 512 temperatures from 2,550 to 33,000 K. The Windows build embeds these samples. Each browser scene renderer computes them once at startup. The table occupies 8 KiB per renderer and stays fixed across changes in detail. [Starlight.hlsl](Shared/Starlight.hlsl) interpolates linear RGB proportions in inverse temperature and restores the brightest channel to one. This keeps the color continuous where red and blue exchange dominance. Black holes use their own wider temperature range and retain direct spectral integration.

The optional **Colored stars** effect applies to individual stars and binary pairs. The default selection rate is 10%. Each selected star moves around the hue wheel at its own rate. **Color intensity** blends the effect with the thermal color. **Blue balance** shifts the distribution toward blue while retaining every hue. Pausing motion freezes the color phase.

Each star has a Gaussian core, an inner glow and a wider halo. As the distance to an ordinary star or binary increases from 480 to 1,700 world units, the renderer gradually narrows the core and halo and brightens the center. The brightest nearby stars retain their four-vane diffraction patterns. The renderer integrates motion over a simulated 1/120-second shutter interval. A wider field of view reduces the footprint, and higher quality adds progressively fainter stars. **Twinkle** adds a slow shimmer and defaults to 0.60×.

Each binary uses two ordinary stars below the diffraction threshold. They orbit a common center in a fixed plane. Separation ranges from 44 to 78 world units, and Kepler's third law sets the rate from the separation to the power 1.5 and the inverse square root of a per-system total mass. The more massive member orbits closer to the barycenter and is drawn as the hotter, brighter star, while its companion stays cooler and fainter. Time is compressed to make the motion visible.

The **Shooting stars** control defaults to **0.30×** and stops at **0.90×**. Each tenth of a simulated second has one possible individual launch and one slot for a passing stream. The environment seed chooses independent start times within the interval. Short surges share a direction with some angular scatter.

The expected number of individual launches per second is `12.4 × (rate / 3) × (sin(FOV / 4) / sin(20°))²`, before the extra stream. The viewing cone widens with the lens, so a 120° view gets about 2.14 times the individual launches of an 80° view. A setting of zero stops new events. The renderer retains 2.4 simulated seconds of launch conditions for showers and longer black hole encounters.

Each launch uses the camera position, forward direction, aspect ratio and lens recorded for that interval. The inverse stereographic projection maps a point inside the frame to a world ray. Travel starts along its tangent with an independent radial component. Each head and wake is then projected from the current camera, so turning, flying and changing the field of view can move existing streaks out of sight. Camera origins are subtracted in double precision.

Ordinary meteors play at 72% of their original speed. They emit for about 0.31–0.71 simulated seconds, and at the default trail length their wakes last another 64–149 milliseconds. **Flyby boost** defaults to **20%**. Full boost compensates for the change in lens magnification, then increases initial apparent speed, projected trail limit and brightness in proportion to FOV / 80°. The launch rate stays independent of the boost. Close encounters keep their own timing.

Both sliders show a signed adjustment from the center. At **0%**, the engine uses **0.30×** for frequency and **20%** for boost. The upper half of each slider increases sensitivity gradually. Settings files store the physical values.

The meteor shader keeps a narrow, hot core inside a colored trail and limits the brightest flashes before bloom. At the end of the flight the renderer holds the endpoint in space and advances the light along the remaining wake into that point. The camera reprojects the endpoint as it moves. An escaping flyby uses the same treatment along its final orbital arc. Captures drain through the black hole’s shadow.

[Encounters.hlsl](Shared/Encounters.hlsl) gives each resolved black hole an independent schedule tied to its seed and the shooting-star rate. A close approach follows a parabolic capture or a hyperbolic flyby in a world-space orbital plane. Three time samples bend the cooling wake. The renderer compares depth with the lens and clips the rear parts against the projected shadow. Ordinary stars behind the hole pass through the existing lens shader. Nearby foreground transits and close approaches are added after lensing and before bloom. These paths are visual approximations.

## Asteroid inspection

[Asteroid.hlsl](Shared/Asteroid.hlsl) generates the five specimens. The same WebGL 2 implementation runs in the browser and in the embedded Windows Games layer. Each specimen has 396,294 surface particles and 131,066 interior particles, each carrying 48 bytes of position, radius, normal and material data. Mineral color, cavity shading and the fine normal perturbation stay in the local coordinates of the rock as it turns.

[Games.js](Web/Public/Games.js) sends the title button’s position and menu transition progress to the asteroid renderer. Opening Games brings the rock’s particles out of the gamepad with the menu. In **Inspect**, a specimen change sends the rock and any loose grains through the selected portal. The renderer switches specimens at the crossing and assembles the new one from the opposite portal. **Inspect** and **Settings** share the same shot and viewing angle.

Games uses WebGL 2 point draws in both editions. Golden-angle sampling with a small deterministic offset spreads the surface particles over the whole sphere without patch boundaries. Each particle’s radius depends on the local spacing of its neighbors. The fragment shader calculates the front depth of each projected particle. The [collision code](Web/Public/Asteroid.js) reads each preloaded position stream once after the GPU signals completion. The first shot at an uncached body reads that body’s stream once. The roughly 8 MiB buffer holds surface positions and radii, followed by interior positions with a material-weighted sample volume. The surface view is reused across turns. The 131,066 weighted interior samples also give the intact body its center of mass and inertia tensor. A click traces a camera ray against those spheres and selects the nearest hit. The approach angle narrows in a recess to keep the incoming path clear. The impact location sets the origin of the burst and the direction of the resulting spin.

The generator distributes the interior points across direction and enclosed volume using a lightly jittered three-dimensional sequence. Taking the cube root of the volume coordinate places each sample along its ray. A continuous mineral field runs through the whole specimen. Basalt ridge contains pale inclusions. Iron shard has oxide seams, Cinder shelf has porous pockets, Split crown has angular fragments and Frost vein has pale ice veins. The same field sets each grain’s color and resistance and supplies the material on newly exposed faces. Fracture depth and angle determine which part of the field becomes visible. The material stays fixed in the rock through camera turns, recoil and repeat hits.

The first confirmed hit starts a burst through all 527,360 particles. The first contact opens a channel. Each grain takes the earliest pressure arrival from the entry point and samples along the slowing path. The grain’s cohesion and inertia set a short delay before release. Local pressure, mineral structure and the shot direction shape the spray. A broader outward impulse carries even the far side away as individual points. This is a deliberate game effect so even a grazing hit disperses the whole rock.

While the wave crosses the body, interior grains back the exposed cut with several layers. Their draw and collision radii come from their original sample volume and depth below the rind. The shader evaluates smaller facets at the visible intersection and fits the local slope from neighboring depths to soften the outlines of the individual particles. Sharp depth changes exclude the far side of the opening. This shading pass leaves collision geometry unchanged.

[Desktop game.cpp](Source/Desktop%20game.cpp) serves the Games modules and shaders from embedded resources through a local WebView2 origin. A transparent DirectComposition layer draws the Games panel, asteroid, debris, shots and sight over the native environment. The original renderer, camera, player and decoder stay active. Opening Games preserves the flight and song position. The native title and flight controls remain available while inspecting a rock.

The host sends the current view and effective detail level with at most one camera sample awaiting acknowledgement. A 24 × 14 light sample from the existing bloom texture informs the overlay’s reflections and contrast. The readback skips busy frames. Games uses its own optical effects on foreground particles. It cannot refract the native background through the transparent layer. The initialized view stays idle between visits while memory allows. The website draws the game and environment in one WebGL scene.

### Startup and memory

Windows and the browser draw the opening with [the same particle shader](Shared/Expansion.hlsl). The singularity charges for the first 8.1% of the 14-second sequence. If preparation takes longer, the expansion waits there while a separate clock keeps the core pulsing and twelve grains in orbit. Both clocks advance by at most 100 ms per frame. Ejection starts at 9.7%. Saved video exports keep their original timing.

On browsers with parallel shader compilation, the opening runs while the environment programs link. The orbiting grains supply the initial light, which blends into the measured exposure over 220 ms once the first scene is available. During asteroid preparation both platforms reuse the composed frame. WebGL exchanges two existing full-size render targets so the asteroid warm-up cannot overwrite the light source. Reduced motion uses a stationary reveal.

Startup exercises the particle menu and asteroid transfer before a visit to Games. The renderer prepares the title and panel masks, checks shader completion and waits on GPU fences between bodies. The coverage map uses one byte per display pixel and shares the existing field color target. Normal visits reuse it. Resizing or trimming under memory pressure releases it. Each cached model holds three GPU streams and one CPU position catalogue at 527,360 × 64 bytes, about 32.2 MiB. All models share one pair of color and depth surfaces. The first model draws into these surfaces during preparation. A full five-body cache also prepares a reusable inspection motion buffer and two live impact banks. Only that full preparation runs both solvers off screen. Smaller caches allocate impact storage on demand. Switching models replaces the vertex bindings and clears the previous shot.

Windows checks free physical memory and commit headroom above a 2 GiB reserve. It can defer Games until the user opens it or prepare one or five bodies. In the browser, reported memory of at least 8 GB selects five bodies, at least 4 GB selects two, and a smaller or unavailable estimate selects one. A restricted graphics budget limits preparation to one body. On a browser graphics allocation failure the renderer releases incomplete layers and retries with a smaller budget down to 1280 × 720. An export that cannot allocate its specified resolution stops with an error. On Windows, a failed high-detail allocation can retry the same camera frame at Medium without changing the user’s selected preset. Memory pressure can evict unused bodies and release idle surfaces. A lost graphics context requires a fresh warm-up.

On Windows Dev Kit 2023, the native flight renderer targets 30 frames per second while the visible Games panel reports a transition or slow frames. The existing camera acknowledgment carries that signal. Slow frames keep it active for half a second. The message loop wakes immediately for input and measures actual elapsed time for simulation. Hidden menus, gameplay and ordinary flight bypass this limit. Only the local manufacturer and product name are read at startup. This happens automatically and leaves the menus and portable settings unchanged.

Windows checks the music catalog in the background. With enough memory it also prepares the local Chillzone and Guide panels without joining a room. Playback begins during expansion and never gates the opening. Camera, microphone, shared screens and recording buffers are activated by their respective features.

Asteroid quality is independent of environment quality. Inspection, play and preloading start at Low. Low, Medium, High and Ultra request square color and depth targets with sides of 384, 640, 1024 and 1280 pixels respectively. All four levels use the same elapsed time for menu travel. Memory limits can cap the requested size. A tier change resizes only these targets, preserving the mass samples and impact history.

### Menu and game transitions

Chillzone turns a page in 700 ms at normal speed. The panel advances to the midpoint before measuring the new layout, so the first frame of Grid already includes its tiles. Each live frame advances by at most one twelfth of a page turn. Recorded Guide steps use the recording clock. Tile swaps release input even when a resize hides the grid or a guest disconnects.

On Windows, [Panel.js](Source/Panel.js) hands the particle mask and control positions to [Chillzone.cpp](Source/Chillzone.cpp) together. The host checks a complete frame before replacing the visible layout. It acknowledges each current buffer submission, including a rejected frame, so the next update can proceed.

Games, Chillzone and Universe use a 440 ms departure and a 440 ms arrival at normal portal speed. Each panel travels through its own title icon. Selecting a different destination mid-departure keeps the departing panel on its original path. Windows sends the handoff on the frame where the native panel reaches its icon. Until then the Games compositor waits with a transparent surface. A delayed frame advances an animated panel by at most one twelfth of a departure or arrival. Canceling a pending visit parks the prepared view when memory permits. The camera grid travels alongside Chillzone in a separate rectangle. Games opens on **Library**, where **Launch game** starts play. All three pages share one interactive preview. Only the controls below it travel between pages. Search results replace the whole preview. Games page changes take 700 ms and each half of a specimen exchange takes 560 ms at normal speed.

Launching and ending a game each take about 600 ms at normal speed. The first half fades the visible interface out. The renderer swaps controls at zero opacity, then fades the replacement controls in over the current flight frame. The Windows host uses the same gain for native controls during the menu half and hides them throughout play. The environment and audio keep their own clocks. Reduced motion and zero portal speed make these changes immediate.

### Impact and rewind

[Fracture.js](Web/Public/Fracture.js) samples the interior along the selected line. It uses the volume and resistance of nearby particles to estimate density at 128 intervals. For each interval it stores arrival time, speed, the change in squared speed per unit distance and density. Within each interval it integrates constant deceleration, including the final partial interval if the star stops. The display and particle response use the same timeline. The inspector shot reaches the surface at 0.30 seconds. Live approach time depends on star power and ranges from 0.235 to 0.435 seconds. As momentum transfers, the light travels down the channel with the same translation and rotation as the surrounding grains. The nearest intact material masks it in both views. Only a breakthrough has an exit flash. An escaping star leaves along the channel’s direction at exit, even as the asteroid keeps turning.

Each point has a stable mineral seed, normal and cohesion. Local shock intensity relative to cohesion sets the physical radius used for each point. Denser grains take longer to detach and receive less acceleration from the same impulse. Contact time depends on distance down the path and the time the pressure wave takes to reach the grain. WebGL 2 transform feedback stores seven floats per grain for an inspection shot, about 14.1 MiB in a single reusable buffer. These record velocity, release time, wave arrival, heat and the radius of exposed material.

The star has a mass of 0.028 in game units. Its measured speed loss along the penetration path drives recoil. The cross product of the offset from the center of mass and the transferred momentum gives the angular impulse. A shot line through the center of mass adds no spin. The solver integrates the impulse during penetration and lets the remaining body coast afterward. At release, each grain inherits the local velocity of the recoiling body plus its own ejection velocity. It coasts from there with a fixed physical size. Grains still attached turn with the crater wall.

**Star power** sets the initial energy in game units. **Impact speed** controls playback independently. The solver recalculates mass and inertia for each live hit and holds them fixed over that impulse. It omits secondary collisions, self-gravity and a full stress solver.

[Impact timing.js](Web/Public/Impact%20timing.js) uses the computed contact time for each hit. It brakes over 82 ms of playback, shows the intersection, holds one eighth speed for 480 ms and returns to the selected speed over 980 ms. A miss does not trigger slow motion. The elastic front samples the entry and points along the decelerating path. It briefly compresses and releases the material, including the exposed interior. Separate detachment times keep the ejecta moving independently. A damped optical kick and a refractive ripple follow the projected entry point. They affect the sampled scene while leaving the sight, interface and flight orientation steady.

The inspector draws the intact surface and exposed interior with depth writes, then free grains and dust with depth testing and premultiplied blending. [Asteroid light.hlsl](Shared/Asteroid%20light.hlsl) masks the bright trail with actual coverage. A feathered opening in the menu reveals the live environment.

Free particles use the existing star target after the environment has been composited. Each ejected grain stays a single antialiased point, even when it passes close to the camera. Its projected diameter approaches a limit of 2.4 pixels. The physical radius still affects the impulse and spin. Mineral color and rotating highlights follow each point through playback and rewind. A single additional byte per field pixel records the coverage of nearby grains. The interface shader uses that coverage to place near particles in front of the menu glass and distant ones behind it while protecting text and controls.

[Inspection.js](Web/Public/Inspection.js) keeps the shot in its original frame and applies the observer’s rotation after evaluating the trajectories. It transforms the light path with the particles. A depth test hides the trail and flash when the observer moves behind intact stone. Two consecutive GPU samples of the moving plume can trigger rewind as the burst disperses. Isolated glints do not keep the preview running. The inspector also starts rewind at 4.7 simulated seconds or seven seconds of unpaused playback, whichever comes first. The timeline marks contact and shows simulation time in both directions. Rewind evaluates the same motion records in descending time order. **Restore rock** clears the shot immediately. In live play the particles keep moving forward.

The viewer reuses the intact rock texture while the specimen, pose and projection stay fixed. After impact, it redraws debris even on pause because the flight renderer reuses the field target. Zooming changes the projection without recomputing the shot. Leaving the inspector releases the active debris and visibility queries. Reusable storage stays within the model budget. The inspection leaves the flight seed, ordinary environment and 4K stills unchanged.

## Asteroids in flight

[Passage.js](Web/Public/Passage.js) shuffles the five models and avoids an immediate repeat across shuffles. It plans a 24–28 second trajectory from outside the current view toward a predicted exit, including room for debris to pass. The pass keeps a constant world velocity. Steering changes how long the rock is visible. Its center and apparent radius follow the stereographic camera.

[Play.js](Web/Public/Play.js) takes the last rendered pose for picking. The first strike transfers the current two-axis tumble to the impact solver. The grains inherit that motion along with recoil and spin at their individual release times. The camera banks gently during a pass. A pulsing edge marker shares the next star’s coordinates, color and strength with both hit and miss paths. Launch increments the shot count. Confirmed contact increments the hit count. The end of the computed trajectory determines whether the feedback reads **Surface hit** or **Breakthrough**.

[Impacts.js](Web/Public/Impacts.js) records a release time, position and velocity for every grain. The live game marks the asteroid destroyed at the last release. A second star can only hit material still attached at the predicted contact time. The solver preserves earlier departures and ignores empty space. A miss leaves all trajectories intact. The shot and flight controls do not replace the environment seed.

[Rock light.js](Web/Public/Rock%20light.js) samples the current environment’s filtered light for each facet. Shots illuminate nearby surfaces and ejecta with the same material color used for the visible meteor. Surface normals, a local horizon and a softened inverse-square falloff approximate the light reaching each grain. These are real-time lighting approximations.

The body keeps its own depth map. Released grains draw across the full viewport. The browser reuses the star target after the environment composite finishes reading it. The Windows overlay reserves an equivalent debris target without rendering a second environment. A depth sample against the body hides particles on its far side. At departure, [Drift.js](Web/Public/Drift.js) captures the remaining visible grains with transform feedback. A GPU fence avoids blocking each frame. Each retained particle uses 24 bytes for its position, velocity, size, color and mineral orientation. Individual particles keep their trajectories and the same size limit after the next asteroid arrives. A visibility query retires a cloud once it contributes no pixels. Ending play releases the extra buffers.

## Music delivery

[Albums.json](Shared/Albums.json) is the shared catalog. A copy of the metadata ships with both clients. They check GitHub at startup and when Music packs opens. An empty published list is valid. Invalid responses leave the previous list in memory. An update leaves an active or edited queue alone. Restore songs uses the latest starting mix. [Music tracks.inc](Shared/Music%20tracks.inc) preserves identifiers for saved playlists.

Music stays outside the app binaries and web assets. Windows can start playback after checking and decoding the first 256 KiB. It verifies the whole requested track before queuing the rest of the PCM at the matching sample. The browser requests sections through the Worker and checks each 256 KiB block. The Worker accepts only cataloged release assets. [Preparing music packs](Tools/Music.md) explains how to change the catalog without rebuilding either app.

**Music → Packs** offers four free downloads from the dedicated [GitHub music release](https://github.com/o0space0o/PUvniverse/releases/tag/music-2026.12). The left menu’s search field matches pack names and song titles. Select a record to browse individual tracks, or use **Pack** to download the whole album. Both clients require separate 18+ confirmation before downloading music from *24.12.26* because it contains references to marijuana. The [music pack guide](Guide.md#adding-a-music-pack) lists all 21 tracks, including the seven recordings shared with the standard queue.

The catalog supplies archive sizes, track byte ranges and SHA-256 digests. On Windows, [Music packs.cpp](Source/Music%20packs.cpp) verifies the downloaded ZIP and the extracted MP3 files before installing a full pack under `Music\PUvniverse albums`. For an individual download, the client checks the selected MP3 against its catalog entry before adding it to the queue. The Store edition adds an optional one-time purchase for the four support packs. Windows verifies ownership with the current Store account or requests the purchase through Microsoft Store. The verified GitHub downloader then saves the same tracks in the pack's dated folder. Failed downloads can be retried using the same Store account. Free GitHub downloads remain available.

[Music.cpp](Source/Music.cpp) remembers the paths of local MP3 and WAV files on Windows. [Library.js](Web/Public/Library.js) can keep copies in browser storage when the user saves a list. A playlist export carries track identifiers, titles, durations and order. The audio and local file paths remain on the device.

## Distant light

[Distance.hlsl](Shared/Distance.hlsl) reconstructs a world direction from each pixel using the inverse of the particle camera’s stereographic projection. An environment seed sets the galactic plane, tilt and core direction. The band wraps around the observer. Only the forward half of its own coordinate system contains the central bulge. Turbulent dust lanes attenuate the light of the bulge and the unresolved stellar populations. The point samples use an angular pixel footprint to limit flicker during motion.

Two banks of gas sample density in front of and behind their centers, roughly 3,840 and 13,312 world units away. The nearer layer moves across the field more quickly in flight. The banks and the nearby particles use the same equations for gas bodies, cavities, rims and filaments. Within each bank, the cloud clock shears some smaller folds at different rates while the broad shapes remain anchored. The finest detail fades near the angular resolution limit. The palette, scattering, filament contrast and absorption shape the light. These are artistic scales in a generated environment.

Both renderers generate the same four-channel 64³ noise lattice with one duplicated boundary plane per axis for trilinear filtering. It uses about 1.05 MiB of texel data. The camera wraps in double precision every 131,072 units. Integer harmonics preserve continuity across that boundary. The pass fills the existing full-resolution stellar buffer before additive stars, nearby volume extinction, lensing and post-processing. Setting both Milky Way and Distant clouds to zero skips the pass.

## Telescope response

[Spectrum.hlsl](Shared/Spectrum.hlsl) mixes visible light and four illustrative false-color bands in linear light. Stellar temperature and a stable activity value select the point-source response. Gas emission and dust optical depth are evaluated separately for each material. The band weights follow interface time so a paused observation can change wavelength. With the telescope off, the renderer returns the original light and extinction values.

The visual references are [NASA's comparison of infrared views of the Pillars of Creation](https://science.nasa.gov/mission/webb/star-lifecycle/) and [NASA's multiwavelength observations of M101](https://science.nasa.gov/photojournal/pinwheel-galaxy-rainbow/). The engine uses its own procedural particles throughout.

## Black holes

The seed controls abundance, position and orbital orientation. Each black hole moves 308–528 units from its orbital center over roughly 47–94 simulated seconds. The center’s apparent distance grows without bound near the edge of the sampled region. A distant system shrinks below pixel resolution. A minimum distance of 616 world units for black holes and 1,092 for binary centers limits close passes.

[Black hole.hlsl](Shared/Black%20hole.hlsl) traces rays through an optically thin Keplerian accretion disk with a Schwarzschild approximation. The disk ends at the innermost stable circular orbit (6M), is moderately slender, and its emitted temperature falls outward as r^-3/4 from a 6,500–38,000 K inner edge. Disk thickness, radial extent, tilt, precession and feeding rate vary by source. Turbulence is advected at the local Keplerian rate, so inner streamers complete more turns than outer ones. Two crossfaded epochs refresh the pattern before it winds too tightly. Gravitational redshift and the orbital Doppler shift change both the intensity (by g^4) and the blackbody color, so the approaching side is brighter and bluer.

The background uses a local lens approximation. Deflection tapers between four and ten projected shadow radii, with extra filtering confined to the inner arcs. Rays near the image edge sample within the frame. The shadow, disk and lens share one projected center and radius. Apparent radius follows source size and distance, with a soft limit at 2.2% of the shorter viewport dimension.

Disk colors come from the blackbody locus instead of a false-color palette. Distances and orbital time remain artistic choices for the flight experience.

### Moving gas around systems

[Cloud sites.hlsl](Shared/Cloud%20sites.hlsl) addresses particles by world cell and index. The nearest eight systems within 12,500 apparent units can sample small windows of that same material beyond the camera's normal gas range. Each window follows the system's physical position before the renderer applies viewing distance limits. Overlapping windows divide each site's weight. Each pass covers a 14³ grid. At Astronomical quality, the eight windows reserve 65,856 slots across three passes, about 3.01 MiB. Moving a window by one lattice step preserves the overlapping sites.

[Cloud flow.hlsl](Shared/Cloud%20flow.hlsl) bends passing gas near a black hole. A seeded subset of the material narrows into a stream that winds faster as it approaches the disk. Heated particles emit more light and absorb less. Each visible disk collects the amount and direction of incoming material in one pixel of the beam buffer before the blur pass. The disk responds most strongly on the side where gas arrives. This is a procedural approximation with compressed timescales. The model samples local material over time and does not track permanent depletion or changes in black hole mass.

[Binary orbit.hlsl](Shared/Binary%20orbit.hlsl) supplies both the star positions and their orbital velocity. A wind front reaches more distant gas later, so its curved wake follows earlier orbital positions. Wind strength varies by pair. Free cloud currents use the **Cloud motion** clock. The systems themselves use the orbital clock. Pausing motion freezes both clocks.

## Clouds and dust

Some dense, illuminated cores carry two extra shades. A shared three-dimensional field selects these pockets so neighboring particles agree about the color. Where dense gas extends through both sides of a pocket, the shades blend farther into the surrounding gas. The moving folds use two channels of the same texture to mix colors at equal luminance. Overlapping particles add their light before dust absorption. This models the appearance of merging clouds without simulating fluid collisions.

Gas sites live at fixed world coordinates on a 700-unit cell grid. The renderer rebuilds the 5×5×5 window when the camera crosses a cell boundary or the resident particle budget changes. Sites fade out between 1,040 and 1,310 units so nothing pops at the rim. Nearby clouds fade before they can cover a wide part of the view, and no sprite exceeds about 11° of angular radius. Each particle contains smaller moving wisps. [Atlas.hlsl](Shaders/Atlas.hlsl) bakes four 512 × 512 masks at startup to preserve fine ridges during flight.

The six regional palettes draw on crimson emission, teal and blue gas, and dust reflection. In **Adaptive**, the same three-dimensional noise that warps the clouds also selects a local tint ranging from turquoise through blue and violet to rose and amber. Each gas site stores this value alongside the mask index. Lit wisps and their cores blend toward the tint at equal luminance. Dark lanes keep their original optical depth. The material moves with the cloud and keeps its hue as the camera turns. **Region variation** adjusts the local blend from 50% to 66% as well as the regional palette weights. Fixed presets and custom colors bypass the local blend. The colors are an artistic interpretation of nebular light.

Warped noise produces cloud bodies, cavities and narrow filaments. For cloud body C, detail D, cavity B, rim R and filament F, the density is

```text
ρ = clamp((C(0.52 + 0.62D) + R(0.26 + 0.58F) + 0.62F)(1 − 0.80B), 0, 1)
```

Each sample compares the field toward and away from a fixed light to estimate illumination and self-shadowing. A Henyey–Greenstein scattering term with anisotropy 0.62 brightens wisps facing that light. Nearby gas softens into a thin veil. Broad currents carry smaller eddies with them. Each site retains its original field position, orientation and pigments. **Dark dust** ranges from −0.10 to +0.10 in 0.01 steps. Both nearby and distant gas multiply the default dust opacity by 1 + value.

Because sites stay fixed in the field, flying past a cloud produces real parallax and a different route reveals different clouds. Shared cells keep the same field coordinates and random seed across a rebuild, while cells entering or leaving the window are always beyond the fade radius.

### Light through dust

[Post.hlsl](Shaders/Post.hlsl) approximates the [Cardelli, Clayton and Mathis extinction law](https://dust-extinction.readthedocs.io/en/stable/api/dust_extinction.parameter_averages.CCM89.html) at 650, 550 and 440 nm. Blue light fades fastest. Given foreground starlight fraction `f`, the main composite is

```text
d = 1.60 × absorption setting × accumulated dust
e = max(d − 0.65, 0)
τ = (min(d, 0.65) + e / (1 + e)) × (0.82747, 0.99885, 1.32452)
T = exp(−τ)
light = stars × (f + (1 − f) × T) + 0.10 × gas emission × (0.66 × (1 − T) / τ + 0.34 × T)
```

For very small τ the mixed emission term uses `1 − τ/2` to stay finite. Thin lanes retain their contrast. Even the densest overlapping clouds pass at least 11% of the background light in each channel. Foreground stars remain unobscured. Five bloom levels spread the brightest highlights. Warm halation, exposure (default +0.65 EV), an ACES filmic fit, color grading, grain and dithering finish the image. See the [third-party notices](Shared/Third-party%20notices.txt).

## Particles on the interface

[Expansion.hlsl](Shared/Expansion.hlsl) uses the live frame during the opening. The controls and environment arrive together. Reduced motion uses a stationary reveal. During flight the interface samples scene brightness to darken the backing near intense highlights. [Portals.hlsl](Shared/Portals.hlsl) bends the underlying scene when drawing the small menu lenses.

[Electron.hlsl](Shared/Electron.hlsl) projects nine orbital filaments. Bass expands the orbits, treble brightens sparks and stereo width affects tilt. Beats drive the timing of the tumbling motion. The renderer varies the same strands and sparks as the song changes.
