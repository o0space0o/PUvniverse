# Inside PUvniverse

[Project overview](README.md) · [User guide](Guide.md) · [Browser project](Web/README.md)

## Build for Windows

Install **Visual Studio 2022 Build Tools** with the MSVC C++ tools for your target architecture and **Windows SDK 10.0.26100.0**. From the project root in Windows PowerShell, run the line for your target.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build.ps1 -Architecture arm64
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build.ps1 -Architecture x64
```

[Build.ps1](Build.ps1) downloads and verifies the WebView2 SDK on the first build. It compiles the shaders, packs the resources and links the executable. The ARM64 build goes to `Build\Arm64\PUvniverse.exe` and the x64 build to `Build\X64\PUvniverse.exe`. Add `-KeepIntermediate` to retain the object files and compiled shaders. The Windows build runs independently of the website.

## Project map

| Location | Role |
| --- | --- |
| [Source](Source/) | Windows application, camera, environment, rendering, particle controls, music and video export |
| [Shaders](Shaders/) | Direct3D 11 star, gas, interface and image processing passes |
| [Resources](Resources/) | Embedded Windows resources, including the Oxanium typeface |
| [Web](Web/) | Browser application, WebGL 2 renderer and Chillzone service |
| [Shared](Shared/) | Control definitions, tour content, track list, Chillzone logic and shader code used by both editions |

## Rendering budgets

The renderer draws the stars at the output resolution. The profile controls the number of star candidates, the number of gas samples in each of the 125 cells of the 5×5×5 streaming window and the resolution of the live gas layer. A 4K still renders both layers at full resolution and uses the selected fixed preset or the High particle budget for either automatic mode.

Windows **Adaptive** starts at High. Sustained performance above 48 fps allows a step up after eight seconds. Below 24 fps it steps down after 1.5 seconds of slow frames and waits longer before retrying. Windows also checks system and graphics memory headroom.

On the web, **Browser** starts at High and uses the same settings slot. It measures average frame time and the share of late frames, so alternating quick and slow frames count toward a slowdown. It reduces detail after sustained pressure, then requires at least 12 seconds of smooth flight before upgrading. The [live pixel budget](Web/README.md#rendering) stays steady as the automatic mode changes detail.

| [Quality](Source/Settings.h) | Gas samples per cell | Star candidates | Live gas scale per axis |
| --- | ---: | ---: | ---: |
| Automatic minimum | 8³ | 74,000 | 45% |
| High | 10³ | 102,500 | 60% |
| Ultra | 12³ | 228,000 | 75% |
| Astronomical | 14³ | 504,000 | 100% |

### Changing detail during flight

The four budgets draw from one catalogue. Every world cell keeps the original 10³ High grid. The automatic minimum uses a dispersed subset. Ultra and Astronomical add independently jittered samples within those same grid cells. Stars keep their layer-local IDs, including the reserved slots for binary pairs.

During a quality change, the renderer holds the larger catalogue in one buffer. Over 0.8 seconds it blends the light from extra stars and adjusts cloud radii and weights to account for the visible sample count. Changing the mode again starts from the current blend. The transition runs even when flight is paused. Reduced motion and urgent memory limits can apply the new budget immediately.

## From a seed to a flight

[Universe.cpp](Source/Universe.cpp) draws two random seeds for particles and regions. View resets, profile changes and stills keep the seeds. At the default region variation, each 4,096-unit sector in **Adaptive** mode blends one of six palettes with 12–42% of a second palette. Four weights give the cool, pale, warm and accent colors their own local strengths. The palette eases toward its new values as the camera crosses a boundary.

[Camera.cpp](Source/Camera.cpp) integrates thrust acceleration with a response rate of 4.5 per second. With no thrust, velocity is conserved so the camera coasts through space; thrusting against the motion brakes. Positions use double precision. [Renderer.cpp](Source/Renderer.cpp) calculates offsets relative to the camera before sending them to the shaders.

Mouse movement and auto flight rotate a unit quaternion about the current screen axes. The camera retains its right and up directions through both poles. The relative rotation between frames determines the shutter sweep, including roll. Each meteor also stores the camera’s right axis at launch so its path remains fixed when the view turns through vertical.

**Binary star** and **Black hole** ease the view along the shortest arc toward a selected system while preserving flight and pause settings. A stationary target 90° to the side takes about 5.7 seconds to center, and one directly behind takes about 10 seconds. Tracking a moving target can take longer. The camera limits the turn rate to 0.55 radians per second and releases the target after a single turn. Dragging takes over immediately.

An angle θ from the view center maps to the radius `tan(θ/2) / tan(vertical field of view / 4)` in half-frame heights. This stereographic projection preserves the shape of small circles near the edges, so stars and cloud billboards do not stretch radially at the rim. Stars, clouds, meteors, binary pairs and black holes use the same mapping.

## Stars, binary systems and meteors

[Particles.hlsl](Shaders/Particles.hlsl) wraps three star fields around the observer with side lengths of 8,200, 4,600 and 2,800 world units. Each position has a stable key. Roughly one eighth of distant candidates belong to groups of 64 with a truncated Plummer density profile. The star richness control samples a fixed distribution so a turn of the camera leaves the same stars in place.

Stars start with a thermal color calculated from the visible spectrum. [Starlight.hlsl](Shared/Starlight.hlsl) applies the optional **Colored stars** effect to individual stars and binary pairs. The default selection rate is 10%. Each selected star moves around the hue wheel at its own rate. **Color intensity** blends the effect with the thermal color. **Blue balance** shifts the distribution toward blue while retaining every hue. Pausing motion freezes the color phase.

Each star has a Gaussian core, an inner glow and a wider halo. As the distance to an ordinary star or binary increases from 480 to 1,700 world units, the renderer gradually narrows the core and halo and brightens the center. The brightest nearby stars retain their four-vane diffraction patterns. The renderer integrates motion over a simulated 1/120-second shutter interval. A wider field of view reduces the footprint, and higher quality adds progressively fainter stars. **Twinkle** adds a slow shimmer and defaults to 0.60×.

Each binary uses two ordinary stars below the diffraction threshold. They orbit a common center in a fixed plane. Separation ranges from 44 to 78 world units, and Kepler's third law sets the rate from the separation to the power 1.5 and the inverse square root of a per-system total mass. The more massive member orbits closer to the barycenter and is drawn as the hotter, brighter star, while its companion stays cooler and fainter. Time is compressed to make the motion visible.

The **Shooting stars** control defaults to **0.30×** and stops at **0.90×**. Each tenth of a simulated second has one possible individual launch and one slot for a passing stream. The environment seed chooses independent start times within the interval. Short surges share a direction with some angular scatter.

The expected number of individual launches per second is `12.4 × (rate / 3) × (sin(FOV / 4) / sin(20°))²`, before the extra stream. The viewing cone widens with the lens, so a 120° view gets about 2.14 times the individual launches of an 80° view. A setting of zero stops new events. The renderer retains 2.4 simulated seconds of launch conditions for showers and longer black hole encounters.

Each launch uses the camera position, forward direction, aspect ratio and lens recorded for that interval. The inverse stereographic projection maps a point inside the frame to a world ray. Travel starts along its tangent with an independent radial component. Each head and wake is then projected from the current camera, so turning, flying and changing the field of view can move existing streaks out of sight. Camera origins are subtracted in double precision.

Ordinary meteors play at 72% of their original speed. They emit for about 0.31–0.71 simulated seconds, and at the default trail length their wakes last another 64–149 milliseconds. **Flyby boost** defaults to **20%**. Full boost compensates for the change in lens magnification, then increases initial apparent speed, projected trail limit and brightness in proportion to FOV / 80°. The launch rate stays independent of the boost. Close encounters keep their own timing.

Both sliders show a signed adjustment from the center. At **0%**, the engine uses **0.30×** for frequency and **20%** for boost. The upper half of each slider increases sensitivity gradually. Settings files store the physical values.

The meteor shader keeps a narrow, hot core inside a colored trail and limits the brightest flashes before bloom. At the end of the flight the renderer holds the endpoint in space and advances the light along the remaining wake into that point. The camera reprojects the endpoint as it moves. An escaping flyby uses the same treatment along its final orbital arc. Captures drain through the black hole’s shadow.

[Encounters.hlsl](Shared/Encounters.hlsl) gives each resolved black hole an independent schedule tied to its seed and the shooting-star rate. A close approach follows a parabolic capture or a hyperbolic flyby in a world-space orbital plane. Three time samples bend the cooling wake. The renderer compares depth with the lens and clips the rear parts against the projected shadow. Ordinary stars behind the hole pass through the existing lens shader. Nearby foreground transits and close approaches are added after lensing and before bloom. These paths are visual approximations.

## Distant light

[Distance.hlsl](Shared/Distance.hlsl) reconstructs a world direction from each pixel using the inverse of the particle camera’s stereographic projection. An environment seed sets the galactic plane, tilt and core direction. The band wraps around the observer. Only the forward half of its own coordinate system contains the central bulge. Turbulent dust lanes attenuate the light of the bulge and the unresolved stellar populations. The point samples use an angular pixel footprint to limit flicker during motion.

Two banks of gas sample density in front of and behind their centers, roughly 3,840 and 13,312 world units away. The nearer layer moves across the field more quickly in flight. The banks and the nearby particles use the same equations for gas bodies, cavities, rims and filaments. Within each bank, the cloud clock shears some smaller folds at different rates while the broad shapes remain anchored. The finest detail fades near the angular resolution limit. The palette, scattering, filament contrast and absorption shape the light. These are artistic scales in a generated environment.

Both renderers generate the same four-channel 64³ noise lattice with one duplicated boundary plane per axis for trilinear filtering. It uses about 1.05 MiB of texel data. The camera wraps in double precision every 131,072 units. Integer harmonics preserve continuity across that boundary. The pass fills the existing full-resolution stellar buffer before additive stars, nearby volume extinction, lensing and post-processing. Setting both Milky Way and Distant clouds to zero skips the pass.

## Telescope response

[Spectrum.hlsl](Shared/Spectrum.hlsl) mixes visible light and four illustrative false-color bands in linear light. Stellar temperature and a stable activity value select the point-source response. Gas emission and dust optical depth are evaluated separately for each material. The band weights follow interface time so a paused observation can change wavelength. With the telescope off, the renderer returns the original light and extinction values.

The visual references are [NASA's comparison of infrared views of the Pillars of Creation](https://science.nasa.gov/mission/webb/star-lifecycle/) and [NASA's multiwavelength observations of M101](https://science.nasa.gov/photojournal/pinwheel-galaxy-rainbow/). The engine uses its own procedural particles throughout.

## Black holes

The seed controls abundance, position and orbital orientation. Each black hole moves 308–528 units from its orbital center over roughly 47–94 simulated seconds. The center’s apparent distance grows without bound near the edge of the sampled region. A distant system shrinks below pixel resolution. A minimum distance of 616 world units for black holes and 1,092 for binary centers limits close passes.

[Black hole.hlsl](Shared/Black%20hole.hlsl) traces rays through an optically thin Keplerian accretion disk with a Schwarzschild approximation. The disk ends at the innermost stable circular orbit (6M), is moderately slender, and its emitted temperature falls outward as r^-3/4 from a 6,500–38,000 K inner edge. Disk thickness, radial extent, tilt, precession and feeding rate vary by source. Turbulence is advected at the local Keplerian rate, so inner streamers complete more turns than outer ones; two crossfaded epochs refresh the pattern before it winds too tightly. Gravitational redshift and the orbital Doppler shift change both the intensity (by g^4) and the blackbody color, so the approaching side is brighter and bluer.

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
