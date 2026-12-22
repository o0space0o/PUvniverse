# PUvniverse

**[Fly in your browser](https://o0space0o.app/)** · [Browser guide](Guide.md) · [Windows downloads](#windows)

Explore a different universe on each flight. Open the black hole menus in the browser to shape the stars and clouds, build a local playlist or record a 4K music video. Choose **Guide** for a tour that restores your settings when you finish.

The browser starts with **High** particle quality. The current [Windows release](https://github.com/o0space0o/PUvniverse/releases/latest) has its own controls and starts in Ultra on the GPU.

## Windows

Choose the build for your Windows 11 PC. Both executables contain the shaders, icon and manifest. The universe runs offline with Direct3D 11 and the Windows imaging and text libraries. Optional Chillzone sessions use an internet connection and the Windows WebView2 Runtime.

- [Download the Windows x64 build](https://github.com/o0space0o/PUvniverse/releases/latest/download/PUvniverse-x64.exe) for Intel and AMD PCs.
- [Download the Windows ARM64 build](https://github.com/o0space0o/PUvniverse/releases/latest/download/PUvniverse-arm64.exe) for Arm PCs.

The Windows builds on GitHub and the browser edition are free for personal, noncommercial use. The optional Microsoft Store purchase is a way to support the project and is pending.

To render on the CPU, add `--cpu` when launching either executable from PowerShell. This selects Microsoft’s WARP software rasterizer and starts in High. The same shader pipeline runs on the CPU, so rendering is slower. Neither mode requires an NPU or Python.

## License

© 2026 o0space0o. The [personal use license](License.txt) covers the app, code, music, images and video. [Request written permission](mailto:o0webspace0o@gmail.com) before reusing, modifying, selling or redistributing them. [Third-party notices](Shared/Third-party%20notices.txt)

## Browser observatory

The [browser version](https://o0space0o.app/) shares the Windows app’s procedural generator, flight controls, palettes and quality profiles. Each Windows launch or browser refresh draws a fresh pair of random seeds for the particles and surrounding regions. **R** returns to the start of the same universe. Changing quality or capturing a 4K still preserves that universe. [Browser controls and deployment](Web/README.md)

Find development on [GitHub](https://github.com/o0space0o/PUvniverse) or email [o0webspace0o@gmail.com](mailto:o0webspace0o@gmail.com) for support.

## Flight

**Auto flight** starts on launch. Press **F** to take manual control. With reduced motion enabled, the camera and sky start paused and **P** starts them.

The 14-second opening starts with a tiny point of light. The stars, menu panels, and lettering expand together from that point. Their grains carry the live image as they settle, so the starfield keeps moving through the landing. The browser plays the full opening before the controls unlock. Reduced motion reveals the stationary sky over the same 14 seconds. The existing Windows release still lets you skip the expansion.

| Input | Action |
| --- | --- |
| Drag with the left mouse button in space | Look around |
| W / S or up / down | Fly forward / backward |
| A / D or left / right | Strafe |
| E / Q or Space / Ctrl | Rise / descend |
| Hold Shift | Boost speed by 3.6× |
| F | Toggle auto flight |
| P | Pause or resume particle motion and travel. You can still look around. |
| R | Return to the initial camera position and direction |
| Tab | Show or hide the interface |
| F11 | Toggle full screen. With panels hidden, move the pointer to the top to reveal the title bar. |
| Esc | Release a look drag, exit full screen or restore the panels, in that order |
| F12 | Render a 3840 × 2160 PNG to `Pictures\PUvniverse` without the interface |

Drag a slider or turn the wheel over its track. Flight speed starts at 10 u/s. **Field of view** starts at its minimum of **0%** (80°). Slide right to **100%** (120°) for a wider view. The flight panel shows the camera and movement shortcuts and highlights movement keys as you use them. Motion speed controls the simulation clock. Setting it to zero lets you fly through a frozen scene. The default **Adaptive** palette blends toward the local sector's colors as you travel. Increasing exposure by one stop doubles the light before tone mapping.

Select **Binary star** or **Black hole** beside **Reset view** to turn toward the nearest system in range. If there is none, the engine places one behind your current view before turning. It stays in this universe, including after a view reset. The camera keeps your speed, auto flight and pause settings. Press **F** to stop auto flight if you want to watch the orbit.

## Particle interface

In the browser, choose **Guide** in the title bar for a hands-on tour. The [complete guide](Guide.md) covers the menu portals, sky controls, music library, 4K video export and Chillzone.

Tiny, sharp particles form the title, controls, panel surfaces, labels, slider tracks and values, and status messages. Adjustable backings help keep menu lettering steady over bright stars. The transparent title bar uses localized contrast around lettering and symbols.

When you adjust a slider, a brief cluster of orbiting particles follows the thumb. Both versions respect the system’s reduced-motion preference.

### Music

Music starts with **Return to my name**, followed by **Verdwaald in de ruimte**, its three numbered versions, and **Ver van hier**. If your browser requires interaction before playing sound, click in space or press a flight key. Use the controls below the electron to play or pause, change tracks, adjust or mute the volume, and cycle through **All**, **Off**, or **One** repeat. Drag the seek bar or scroll over it to move one second at a time. Hold Shift while scrolling for quarter-second steps.

The electron floats above the controls. Three outer arms, three crossing filaments and three inner coils carry 90 persistent sparks. Bass moves the orbits outward, mids change how their filaments braid, and treble lights the sparks. Stereo width changes the tilt. The whole cloud spins in three dimensions and rolls through a half turn in a motion inspired by the Dzhanibekov effect. Bass and beats drive the timing of each turn, and sudden attacks brighten the sparks. The whole structure keeps moving through track changes. The visualizer follows the audio even at zero volume and respects reduced motion.

The browser uses `Web/Modules/Electron.hlsl` and Windows uses `Shared/Electron.hlsl`. The shader projects each tilted plane in perspective and tracks the strands in circular coordinates so their paths join across a full turn. The Windows build includes all six tracks for offline listening.

In the browser, use **Camera → Overlay opacity** in the left menu to set the panel and Chillzone backdrops from 20% to 80%. The default is 50%.

## Chillzone

Select the speech bubble beside the universe settings button to join the public room. Chillzone assigns a guest name and a particle symbol. In the browser, open **Guest** to [manage a hidden hint and find an online guest](Guide.md#guest-names-and-hidden-hints). Everyone in the room can read your messages and watch your public stream. Open **Live** to browse the scrollable list of cameras and screen shares. Browse with the page controls or use **Shuffle** to mix the order. The browser shows numbered portals for up to five pages, then **Previous** and **Next** with a page count. The feed you’re watching stays pinned while you browse.

The browser’s **Grid** shows eight equal views, four larger views alongside six smaller ones, or twelve small views. Drag to swap feeds and click to pin them. The Previous and Next portals change the unpinned views. [Learn how to arrange the grid](Guide.md#arranging-the-grid).

**Join voice** shares your microphone. **Go live** shares your camera, and **Share screen** opens the screen picker. Confirm each source separately. Switch to universe settings or hide the interface to leave the room and stop sharing.

Voice, camera and screen sharing connect directly over WebRTC. Peers in a call or stream can see one another's public IP addresses. Some networks block direct media connections. Chat stays available in that case. The room supports up to six people sharing voice and up to six viewers per source.

## Particle quality

| Profile | Gas sites per cell | Star candidates | Live gas resolution per axis |
| --- | ---: | ---: | ---: |
| High | 12³ | 102,500 | 60% |
| Ultra | 16³ | 228,000 | 75% |
| Astronomical | 20³ | 504,000 | 100% |

Stars render at full resolution. Still export keeps the selected particle budget and renders both layers at full 4K.

## How the scene is generated

`Source/Camera.cpp` integrates exponential acceleration over the frame and the camera’s shutter interval. The browser uses the same response rate of 7.5 per second. Positions use double precision. `Source/Renderer.cpp` computes the star offsets and cloud transforms before converting them to shader precision. `Source/Universe.cpp` hashes each 4,096-unit sector to choose one of three biomes and a sector colour signature. In Adaptive mode the biome palette is mixed 12–42% with a hashed partner palette and all four channel families (cool, pale, warm, accent) receive mean-normalized hashed weights from 0.70 to 1.30, plus a 0.92–1.08 energy shift, so every sector has its own colour mood. Fixed palettes keep their theme with gentler 0.86–1.14 channel variation. The active palette eases toward the current sector’s target at 1.6 per second. Distances are procedural world units.

The camera uses stereographic projection. An angle θ from the center maps to a radius of `tan(θ/2) / tan(vertical field of view / 4)` in half-frame heights. At each position the horizontal and vertical scales match, so small shapes stay round near the edges. Stars, gas, meteors, and black holes use the same mapping in flight and in 4K exports.

### Starlight

`Shaders/Particles.hlsl` wraps three layers around the camera with side lengths of 8,200, 4,600 and 2,800 units. An integer key identifies each system in its world tile. Positions, colors and luminosities remain stable as the camera crosses a tile boundary. A system fades at the edge of its layer before the shader reuses the slot. The richness control samples a fixed distribution, so moving across the sky cannot switch a star off. For distance `r` in layer widths and unit direction `d`, the flux multiplier `0.44 × max(|dx|, |dy|, |dz|)² / (0.135 + r²)` softens the near-field peak and compensates for the longer sightlines into cube corners.

About one eighth of the distant star candidates form loose clusters of 64 sites with a truncated Plummer density profile. Occasional binary systems use two ordinary near-layer stars below the lens flare threshold. Both stars orbit a common center of mass in a fixed plane. Their separation ranges from 44 to 78 world units. The orbital period scales with separation to the power 1.5, with time compressed for visible motion. The existing star budget covers the pairs at every quality level.

An independent random value `u` sets a blackbody color approximation at `2650 + 15500 u^1.8` kelvin. With a second uniform value `t`, the three intrinsic peak flux laws are `0.18 + 0.85 t⁶`, `0.28 + 2 t⁸` and `0.42 + 9 t¹¹`. The blackbody tint is then pushed 34% away from its own luminance for richer photographic color. A third random value places a minority of stars into spectral families beyond the blackbody curve: hot stars can turn lavender-violet (up to 80% toward `(0.60, 0.44, 1.00)` sRGB with a 22% peak lift), cooler stars can turn rose-pink (up to 62% toward `(1.00, 0.40, 0.72)` with a 10% lift), and cool to intermediate stars can turn dark green (88% toward luminance-normalized `(0.13, 0.55, 0.23)` sRGB with a 58% peak reduction and 45% weaker diffraction wings), so purple, rose, dark green, amber, blue-white and white stars share the sky. A Gaussian forms the sensor core. The shader adds 1/12 pixel² to its variance and rescales its peak to reduce subpixel flicker during motion. An inner exponential glow and a wider, blue-leaning aureole surround bright beacons. Only the brightest stars in the third layer carry visible diffraction wings, starting at `t = 0.935`. An independent hash gives each beacon its own wing reach, strength and spectral spread, so equally bright stars do not carry identical stripes.

One annular aperture with four straight support vanes shapes those wings. The opposite vane segments give a Fourier amplitude proportional to two `sinc` factors and a cosine. The shader estimates finite spectral bandwidth, pixel integration and detector charge spread in intensity, softening monochromatic fringes. The camera-space unit ray controls off-axis dimming while the diffraction rays keep the same angles across the frame. Effective red, green and blue bands share that same pupil. A per-star spectral spread controls their diffraction scale and lateral shift (`2.9 × spread × field²` pixels, with wavelengths scaled by `1 ± 0.17 × spread`) and how strongly the three bands separate across the wings, so off-axis beacons show colorful spectral fringes. The wing tint is pushed away from the star's core color, so cool stars show amber wings, hot ones blue-white and violet or rose stars carry their own spectral color. The wing sampling follows focal length and output resolution.

A live optical assembly never sits perfectly still. Each beacon follows a 2.45–3.5 second cycle with two faster harmonics that breathes focus (changing core width, wing strength by up to 34% and spectral spread by up to 32%), sways the four-vane pattern by about ±3.2°, slides the interference fringes along and across the wings, and wanders the guiding point by up to 0.34 reference pixels. The phases use simulation time, so pausing freezes them while live video keeps the stripes in motion; camera turns and flight also change the incident ray. A 1/120-second shutter estimates the displacement during the exposure from actual camera translation and rotation. Three weighted samples integrate each moving diffraction pattern. For smaller stars, the shader stretches the core along the shutter path and lowers its peak to conserve light. The path is capped at 4.5 reference pixels.

Some cool stars already carrying diffraction wings have brief intrinsic outbursts. An added hot continuum brightens them over a few seconds and fades as it cools. Events are staggered and occur more often than in a typical real observation so they can be seen with the camera parked. Pause motion freezes the light curve.

### Black hole encounters

A fresh universe seed sets the abundance of systems and their locations in all directions. Binary stars are more common than black holes. Richer skies have a second set of independently placed systems, so you may find several at different distances. Each black hole follows an inclined orbit with its own plane and phase, moving 308–528 units from its orbital center over about 47–94 simulated seconds.

The engine maps the distance to each fixed orbital center into the deep field before adding orbital motion. The projected distance grows without bound near the edge of the region. The lens shrinks with distance until its light falls below pixel resolution. Close approaches keep the system visible and limit its apparent proximity to 616 world units for black holes and 1,092 for binary centers. The apparent shadow responds to distance and field of view, with a soft limit at 0.83% of the shorter viewport dimension.

`Shared/Black hole.hlsl` traces rays through a moving, optically thin plasma torus using the Schwarzschild approximation. Disk thickness, radial extent, tilt, precession and feeding rate vary by source. Orbital motion, gravitational redshift and Doppler brightening shape the crescent. A Gaussian beam softens each 64 × 64 source tile. A contrast adjustment keeps the shadow legible at small sizes. The false-color scale ranges from the amber of the [Event Horizon Telescope image of M87](https://www.eso.org/public/news/eso1907/) through ivory to blue.

The surrounding lens bends the live star and gas layers. A radial filter keeps thin arcs stable, and the plunging filaments sample light from the nearby scene. The lens uses screen-space approximations. The colors, distances and accelerated time are chosen for the flight experience.

### Deep-field meteors

The star draw reserves 48 staggered flyby slots. Each event hashes a new world-space midpoint, heading, speed, duration and composition. The camera projects the current position and the short wake behind it, so the streak can enter and leave the frame and shifts with flight parallax. Events brighten and fade over 0.50–1.85 simulated seconds. The wake retains up to 45–115 milliseconds of emission history. Faster objects stretch the wake, with depth and field of view scaling its apparent length and a 30-reference-pixel upper limit. Each point cools and fades according to its age, and the thin wake is filtered over the sensor pixel. Pause motion freezes the flybys with the rest of the scene.

The palette combines gold sodium, blue-green magnesium, cool iron, violet ionized calcium and green nickel emission families. Blending the bands with a hotter head gives individual flybys subtle color changes. These meteor-inspired events use the colors of real emission spectra as artistic references for the deep-field scene.

### Clouds and dust

The whole surrounding cloud field is present on the first frame. `SeedClouds` distributes particles on a jittered lattice spanning three 700-unit cells per axis. It stores each particle's rest position, radius, emission, dust content and texture in a graphics buffer. A particle keeps those properties as it travels. Brightness can still change when structures overlap, dust passes in front of stars or you change a setting.

Seven depth ranges between 200 and 1,320 units give nearby gas more parallax than distant gas. Each range drifts along several axes. Three intersecting currents carry particles together across the view, toward the observer, and away again. On a near pass the gas softens into a thin, low-saturation dust veil. Inside each particle, four crossing currents move the wisps horizontally, vertically and along both diagonals. Each shear preserves area: `x′ = x + A × wave(fy + phase)` leaves `y` unchanged. The two larger currents use `A = 0.052` particle radii and the two finer ones use `A = 0.023`. The particle has a 10% margin so moving wisps can reach the edge of the texture without getting cut off.

Cloud clumps can also collide and merge. The 18 face and edge lattice anchors around the observer each run staggered 64–112 s cycles, enabled at 90% probability. During a cycle two soft clumps condense, drift along eased paths to a contact point, brighten and gather dust along their leading faces, then coast onward with their combined momentum, shared spin and larger merged radius before fading back into the rest field. Events that would leave the seeded shell, crowd the camera or drift outside the cloud volume are skipped. The displacement is evaluated analytically from rest position and simulation time, so pausing freezes each merge in place, camera turns and flight show the same continuous flow, and quality changes or 4K stills reproduce the same geometry at the same simulation time.

Long flights use a perspective approximation. As travel increases, translation approaches 26% of each layer's central radius, and the remaining travel turns that layer around the observer. Close wisps fade as they approach the lens to avoid covering the view. After about 1,400 units of travel, the renderer samples the new region only for particles fully behind the camera. Returning along a different route can therefore reveal different gas. Resetting the view or changing particle quality rebuilds the field.

The field uses value noise with quintic interpolation `6x⁵ − 15x⁴ + 10x³`. Each octave roughly doubles frequency and halves amplitude. A three-component noise field warps the sample by `1.42 × (warp − 0.5)` cells. Four octaves form the cloud body. Three-octave fields supply detail, cavities and ridges. A cavity boundary has weight `exp(−((bubble − 0.505) / 0.030)²)`. A ridge has strength `1 − |2n − 1|`.

For cloud body `C`, detail `D`, cavity `B`, rim `R` and filament `F`, the density is:

```text
ρ = clamp((C(0.52 + 0.62D) + R(0.26 + 0.58F) + 0.62F)(1 − 0.80B), 0, 1)
```

`Shaders/Atlas.hlsl` generates four 512 × 512 cloud masks at startup. Each mask uses warped noise with integer lattice keys and a smooth radial cutoff. Narrow ridges follow folds in the gas and dust. Baking those strands into the masks lets them move with the currents at no extra texture cost during flight. For `s = 16 / sites per axis`, the initial radius is `s × (20 + 36u^2.1)`. Cloud density and large veils scale the radius, up to 18% of the rest distance. With final radius `r`, the shader weights each squared mask by `ρ × density setting × 3.70s² × 32/r`. The outermost layer uses 44% of this weight. A smooth dust fraction splits the contribution into emitted RGB light and optical depth.

The gas is shaded as a volume rather than a flat decal. While seeding, each site samples the field one step toward and one step away from a fixed world-space key light along `(0.36, 0.58, −0.72)`. The density difference gives the facing term and the density toward the light gives a self-shadow term, producing an illumination factor from 0.12 to about 1.5 that is baked into the site's stored radiance. Emission keeps its contrast with `0.030 + 0.078ρ + 0.520 rim + 0.270 filament + 0.060 cavity`. The palette mix is sharpened by cubing its four weights, so each feature stays close to one palette family instead of greying out where complementary colors meet. Some sites also choose two palette families for their dense centre (pale with accent, warm with accent, accent with pale, or pale with cool, hashed from the site's orientation and radius, with up to 90% blend strength, rising during a merge). Two slow wave fields in the warped sprite coordinates, seeded per site and carried by the particle's currents, marble the two core families across each other where the mask peaks, so a cloud can carry a multicolour, slowly flowing heart inside a differently coloured body. Dust clumps gain the same glowing hearts. During flight, the gas vertex shader evaluates a Henyey–Greenstein phase (anisotropy `0.62`) between the view ray and the key light. Wisps facing the light brighten by up to about 1.5× and gain a soft forward-scattered halo tinted by the palette, the visual cue of light passing through a participating medium.

### Light through dust

Dense pockets and folded lanes of cold dust absorb light from the stars and luminous gas behind them. Their particles move with the surrounding clouds, so the dark silhouettes shift as you fly past them.

`Shaders/Post.hlsl` uses a three-wavelength approximation to the [Cardelli, Clayton & Mathis extinction law](https://dust-extinction.readthedocs.io/en/stable/api/dust_extinction.parameter_averages.CCM89.html), following [Astropy's interstellar reddening tutorial](https://learn.astropy.org/tutorials/color-excess.html). With `R_V = 3.1`, the relative extinction at 650, 550 and 440 nm is approximately `(0.82747, 0.99885, 1.32452)`. Blue light fades fastest.

```text
τ = 1.60 × accumulated dust × relative extinction
T = exp(−τ)
s = max(0, 1 − |T − 0.16| / 0.08)
T_stars = max(T, 0.16) + 0.02 × s²
light = stars × (f + (1 − f) × T_stars) + 0.10 × gas emission × (0.66 × (1 − T) / τ + 0.34 × T)
```

The foreground fraction `f` is the share of starlight arriving from in front of the dust. Each star contributes its luminance with a weight that falls smoothly from 1 at 230 units to 0 at 960 units. Dust sprites accumulate into a single column on screen. Partial coverage preserves at least 16% of background starlight in the most opaque columns. Thinner clouds retain their normal extinction. Most of the gas emission mixes with the dust. A smaller share passes through from behind it, making cloud edges visible against glowing gas.

Five bloom levels are built from a per-tap highlight-weighted prefilter, with a Karis average on the first level so single bright pixels do not flicker as the camera moves. The final pass adds warm halation from the wider bloom levels. Each glow stays centered on the light that produced it. A subpixel color fringe gives the edges a slight lens tint. The full scene stays centered on the same projection, followed by gentle sharpening. Exposure, the ACES RRT + ODT filmic fit, a controlled saturation and split-tone grade, an aspect-corrected vignette, time-driven luminance grain and triangular dithering convert the floating-point scene to the display and 8-bit PNG output. [Third-party notices](Shared/Third-party%20notices.txt)

## Rebuild

Install Visual Studio 2022 Build Tools with the MSVC C++ tools for your target architecture and Windows SDK 10.0.26100.0. Run the command for your target from this folder in Windows PowerShell.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build.ps1 -Architecture arm64
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build.ps1 -Architecture x64
```

The script writes `Build\Arm64\PUvniverse.exe` or `Build\X64\PUvniverse.exe`. Both builds can share the same project folder. Use `-KeepIntermediate` to retain the generated shader bytecode and object files alongside the selected build.
