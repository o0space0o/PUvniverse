# PUvniverse

> The screenshots and recording may show an earlier build.

![PUvniverse Flight deck and universe controls on Windows](Media/PUvniverse%20Windows.png)

[Download the flight recording (MP4)](Media/PUvniverse%20recording.mp4?raw=true)

Choose the build for your Windows 11 PC. Both executables contain the shaders, icon and manifest. The universe runs offline with Direct3D 11 and the Windows imaging and text libraries. The default profile is Ultra. Optional Chillzone sessions use an internet connection and the Windows WebView2 Runtime.

- [Download the Windows x64 build](https://github.com/o0space0o/PUvniverse/releases/latest/download/PUvniverse-x64.exe) for Intel and AMD PCs.
- [Download the Windows ARM64 build](https://github.com/o0space0o/PUvniverse/releases/latest/download/PUvniverse-arm64.exe) for Arm PCs.

The Windows builds on GitHub and the browser edition are free. The optional Microsoft Store purchase is a way to support the project and is pending.

To render on the CPU, add `--cpu` when launching either executable from PowerShell. This selects Microsoft’s WARP software rasterizer and starts in High. The same shader pipeline runs on the CPU, so rendering is slower. Neither mode requires an NPU or Python.

## Screenshots

<a href="Media/PUvniverse%20Verdant.png"><img src="Media/PUvniverse%20Verdant.png" alt="PUvniverse observatory with the Verdant palette" width="49%"></a>
<a href="Media/PUvniverse%204K%20scene.png"><img src="Media/PUvniverse%204K%20scene.png" alt="PUvniverse scene exported at 3840 × 2160" width="49%"></a>

## Browser observatory

The [browser version](https://o0space0o.app/) recreates the Windows app’s universe, flight controls, universe settings, and telemetry. Both versions use the same starting view, procedural seed, palette and quality profiles, and flight settings. The title bar is transparent in both versions. [Browser controls and deployment](Web/README.md)

Find development on [GitHub](https://github.com/o0space0o/PUvniverse) or email [o0webspace0o@gmail.com](mailto:o0webspace0o@gmail.com) for support.

## Flight

The 14-second opening starts with a tiny point of light. The stars, menu panels, and lettering expand together from that point. Their grains carry the live image as they settle, so the starfield keeps moving through the landing. Click or press Escape to skip the expansion. Windows animation settings and the browser’s reduced-motion preference can also skip it.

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
| Tab | Show or hide the panels and telemetry |
| F11 | Toggle full screen. With panels hidden, move the pointer to the top to reveal the title bar. |
| Esc | Release a look drag, exit full screen or restore the panels, in that order |
| F12 | Render a 3840 × 2160 PNG to `Pictures\PUvniverse` without the interface |

Drag a slider or turn the wheel over its track. Flight speed starts at 10 u/s. The vertical field of view starts at 80° and ranges from 40° to 120°. The flight panel shows the camera and movement shortcuts and highlights movement keys as you use them. Motion speed controls the simulation clock. Setting it to zero lets you fly through a frozen scene. The Adaptive palette blends toward the local sector's colors. Exposure is in stops: +1 doubles the light before tone mapping.

## Particle interface

Tiny, sharp particles form the title, controls, panel surfaces, labels, slider tracks and values, telemetry, and status messages. Opaque backings keep menu and telemetry lettering steady over bright stars. The transparent title bar uses localized contrast around lettering and symbols.

When you adjust a slider, a brief cluster of orbiting particles follows the thumb. Both versions respect the system’s reduced-motion preference.

### Chillzone

Select the speech bubble beside the universe settings button to join the public room. Each participant has a temporary particle symbol. Everyone in the room can read your messages and watch your public stream. Open **Live** to browse the scrollable list of cameras and screen shares. Use the page arrows to browse, or **Shuffle** to mix the order. The feed you’re watching stays pinned while you browse.

**Join voice** shares your microphone. **Go live** shares your camera, and **Share screen** opens the screen picker. Confirm each source separately. Switch to universe settings or hide the interface to leave the room and stop sharing.

Voice, camera and screen sharing connect directly over WebRTC. Peers in a call or stream can see one another's public IP addresses. Some networks block direct media connections. Chat stays available in that case. The room supports up to six people sharing voice and up to six viewers per source.

## Particle quality

| Profile | Gas sites per cell | Star candidates | Live gas resolution per axis |
| --- | ---: | ---: | ---: |
| High | 12³ | 102,500 | 60% |
| Ultra | 16³ | 228,000 | 75% |
| Astronomical | 20³ | 504,000 | 100% |

Stars render at full resolution. Still export keeps the selected particle budget and renders both layers at full 4K. The telemetry estimate is `27 × sites per cell + star candidates × richness / 1.65`. The number on screen varies with the direction, distance, density and visibility tests.

## How the scene is generated

`Source/Camera.cpp` integrates velocity with `v += (desired − v) × (1 − exp(−7.5 Δt))`. Position uses double precision. `Source/Renderer.cpp` computes the star offsets and cloud transforms before converting them to shader precision. `Source/Universe.cpp` hashes 4,096-unit sectors to choose the adaptive palette. Distances are procedural world units.

### Starlight

`Shaders/Particles.hlsl` wraps three layers around the camera with side lengths of 8,200, 4,600 and 2,800 units. Each star fades at the edge of its layer. The visibility probability scales with `min(1, max(|dx|, |dy|, |dz|)³ / 0.42)` for unit direction `d` to reduce crowding toward cube corners.

An independent random value `u` sets a blackbody color approximation at `2650 + 15500 u^1.8` kelvin. With a second uniform value `t`, the three peak flux laws are `0.18 + 0.85 t⁶`, `0.28 + 2 t⁸` and `0.42 + 9 t¹¹`. A Gaussian `exp(−r² / (2σ²))` forms the sensor core. An inner exponential glow and a wider, blue-leaning scattered-light aureole form the halos around bright beacons; the wide term shifts toward blue because short wavelengths scatter more. Only the existing brightest stars in the third layer carry visible diffraction wings, starting at `t = 0.935`. An independent hash gives each beacon its own wing reach, strength and spectral spread, so equally bright stars do not carry identical stripes.

One annular aperture with four straight support vanes shapes those wings. The opposite vane segments give a Fourier amplitude proportional to two `sinc` factors and a cosine. The shader estimates finite spectral bandwidth, pixel integration and detector charge spread in intensity, softening monochromatic fringes. The camera-space unit ray gives off-axis dimming, radial stretch, and a small coma-like spread. Effective red, green and blue bands share that same pupil and use their own diffraction scale and lateral shift; a per-star spectral spread scales both. The wing tint is pushed away from the star's blackbody core color, so cool beacons show amber wings and hot ones blue-white. The wing sampling follows focal length and output resolution. A slight focus drift changes each bright star’s core width and flare, and a faint color-separated lens reflection follows its angle to the camera. Camera turns and flight change the incident ray. A 1/120-second shutter estimates the displacement during the exposure from actual camera translation and rotation. Three weighted samples integrate the moving light pattern with a short limit to keep navigation readable.

Some cool stars already carrying diffraction wings have brief intrinsic outbursts. An added hot continuum brightens them over a few seconds and fades as it cools. Events are staggered and occur more often than in a typical real observation so they can be seen with the camera parked. Pause motion freezes the light curve.

### Deep-field meteors

The star draw reserves 48 staggered flyby slots. Each event hashes a new world-space midpoint, heading, speed, duration and composition. The camera projects the current position and the short wake behind it, so the streak can enter and leave the frame and shifts with flight parallax. Events brighten and fade over 0.50–1.85 simulated seconds. The wake retains up to 45–115 milliseconds of emission history. Faster objects stretch the wake, with depth and field of view scaling its apparent length and a 30-reference-pixel upper limit. Each point cools and fades according to its age, and the thin wake is filtered over the sensor pixel. Pause motion freezes the flybys with the rest of the scene.

The palette combines gold sodium, blue-green magnesium, cool iron, violet ionized calcium and green nickel emission families. Blending the bands with a hotter head gives individual flybys subtle color changes. These meteor-inspired events use the colors of real emission spectra as artistic references for the deep-field scene.

### Clouds and dust

The whole surrounding cloud field is present on the first frame. `SeedClouds` distributes particles on a jittered lattice spanning three 700-unit cells per axis. It stores each particle's rest position, radius, emission, dust content and texture in a graphics buffer. A particle keeps those properties as it travels. Brightness can still change when structures overlap, dust passes in front of stars or you change a setting.

Seven depth ranges between 200 and 1,320 units give nearby gas more parallax than distant gas. Each range has a slow shared drift. Three intersecting currents with amplitudes of 17, 8 and 3.5 units carry nearby particles together. Inside each particle, four crossing currents move the wisps horizontally, vertically and along both diagonals. Each shear preserves area: `x′ = x + A × wave(fy + phase)` leaves `y` unchanged. The two larger currents use `A = 0.052` particle radii and the two finer ones use `A = 0.023`. The particle has a 10% margin so moving wisps can reach the edge of the texture without getting cut off.

Cloud clumps can also collide and merge. The 18 face and edge lattice anchors around the observer each run staggered 64–112 s cycles, enabled at 90% probability. During a cycle two soft clumps condense, drift along eased paths to a contact point, brighten and gather dust along their leading faces, then coast onward with their combined momentum, shared spin and larger merged radius before fading back into the rest field. Events that would leave the seeded shell, crowd the camera or drift outside the cloud volume are skipped. The displacement is evaluated analytically from rest position and simulation time, so pausing freezes each merge in place, camera turns and flight show the same continuous flow, and quality changes or 4K stills reproduce the same geometry at the same simulation time.

Long flights use a perspective approximation. As travel increases, translation approaches 26% of each layer's central radius, and the remaining travel turns that layer around the observer. This lets structures stay in view or cross a side or corner without a near or far fade. After about 1,400 units of travel, the renderer samples the new region only for particles fully behind the camera. Returning along a different route can therefore reveal different gas. Resetting the view or changing particle quality rebuilds the field.

The field uses value noise with quintic interpolation `6x⁵ − 15x⁴ + 10x³`. Each octave roughly doubles frequency and halves amplitude. A three-component noise field warps the sample by `1.42 × (warp − 0.5)` cells. Four octaves form the cloud body. Three-octave fields supply detail, cavities and ridges. A cavity boundary has weight `exp(−((bubble − 0.505) / 0.030)²)`. A ridge has strength `1 − |2n − 1|`.

For cloud body `C`, detail `D`, cavity `B`, rim `R` and filament `F`, the density is:

```text
ρ = clamp((C(0.52 + 0.62D) + R(0.26 + 0.58F) + 0.62F)(1 − 0.80B), 0, 1)
```

`Shaders/Atlas.hlsl` generates four 512 × 512 cloud masks at startup. Each mask uses warped noise with integer lattice keys and a smooth radial cutoff. For `s = 16 / sites per axis`, the initial radius is `s × (20 + 36u^2.1)`. Cloud density and large veils scale the radius, up to 18% of the rest distance. With final radius `r`, the shader weights each squared mask by `ρ × density setting × 3.70s² × 32/r`. The outermost layer uses 44% of this weight. A smooth dust fraction splits the contribution into emitted RGB light and optical depth.

### Light through dust

Dense pockets of cold dust absorb light from the stars and luminous gas behind them. Their particles move with the surrounding clouds, so the dark silhouettes shift as you fly past them.

`Shaders/Post.hlsl` uses a three-wavelength approximation to the [Cardelli, Clayton & Mathis extinction law](https://dust-extinction.readthedocs.io/en/stable/api/dust_extinction.parameter_averages.CCM89.html), following [Astropy's interstellar reddening tutorial](https://learn.astropy.org/tutorials/color-excess.html). With `R_V = 3.1`, the relative extinction at 650, 550 and 440 nm is approximately `(0.82747, 0.99885, 1.32452)`. Blue light fades fastest.

```text
τ = 1.60 × accumulated dust × relative extinction
T = exp(−τ)
light = stars × T + 0.10 × gas emission × (1 − T) / τ
```

The gas term integrates emission through a uniformly mixed column. Its multiplier tends to 1 at zero dust. This is a real-time approximation: the stars are treated as background sources, and the clouds are procedural. The scene does not represent measured sky positions or a depth-sorted radiative transfer simulation.

Five levels of highlight-weighted bloom, exposure, an ACES filmic fit, grading and dithering convert the floating-point scene to the display and 8-bit PNG output.

## Rebuild

Install Visual Studio 2022 Build Tools with the MSVC C++ tools for your target architecture and Windows SDK 10.0.26100.0. Run the command for your target from this folder in Windows PowerShell.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build.ps1 -Architecture arm64
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build.ps1 -Architecture x64
```

The script writes `Build\Arm64\PUvniverse.exe` or `Build\X64\PUvniverse.exe`. Both builds can share the same project folder. Use `-KeepIntermediate` to retain the generated shader bytecode and object files alongside the selected build.
