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

The renderer draws the stars at the output resolution. The profile controls the number of star candidates, the number of gas samples in each of the 125 cells of the 5×5×5 streaming window and the resolution of the live gas layer. The galactic band adds one mid-layer-sized set of fixed-direction stars (29,000 / 64,000 / 140,000). A 4K still keeps the selected particle budget and renders both layers at full resolution.

| [Quality](Source/Settings.h) | Gas samples per cell | Star candidates | Live gas scale per axis |
| --- | ---: | ---: | ---: |
| High, the default | 10³ | 102,500 | 60% |
| Ultra | 12³ | 228,000 | 75% |
| Astronomical | 14³ | 504,000 | 100% |

## From a seed to a flight

[Universe.cpp](Source/Universe.cpp) draws two random seeds for particles and regions. View resets, profile changes and stills keep the seeds. At the default region variation, each 4,096-unit sector in **Adaptive** mode blends one of six palettes with 12–42% of a second palette. Four weights give the cool, pale, warm and accent colors their own local strengths. The palette eases toward its new values as the camera crosses a boundary.

[Camera.cpp](Source/Camera.cpp) integrates thrust acceleration with a response rate of 4.5 per second. With no thrust, velocity is conserved so the camera coasts through space; thrusting against the motion brakes. Positions use double precision. [Renderer.cpp](Source/Renderer.cpp) calculates offsets relative to the camera before sending them to the shaders.

An angle θ from the view center maps to the radius `tan(θ/2) / tan(vertical field of view / 4)` in half-frame heights. This stereographic projection preserves the shape of small circles near the edges, so stars and cloud billboards do not stretch radially at the rim. Stars, clouds, meteors, binary pairs and black holes use the same mapping.

## Stars, binary systems and meteors

[Particles.hlsl](Shaders/Particles.hlsl) wraps three star fields around the observer with side lengths of 8,200, 4,600 and 2,800 world units. Each position has a stable key. Roughly one eighth of distant candidates belong to groups of 64 with a truncated Plummer density profile. The star richness control samples a fixed distribution so a turn of the camera leaves the same stars in place.

A Milky Way band uses as many instances as the middle star layer. Its stars sit in fixed directions on a tilted galactic plane at effectively infinite distance, so they never translate with the camera, and are built from thin and thick disk populations, a triaxial bulge and a dark rift carved by rejection sampling. They use the same blackbody temperature pipeline and sit behind the foreground dust column.

Stars start with a thermal color calculated from the visible spectrum. [Starlight.hlsl](Shared/Starlight.hlsl) applies the optional **Colored stars** effect to individual stars, binary pairs and the galactic band. The default selection rate is 10%. Each selected star moves around the hue wheel at its own rate. **Color intensity** blends the effect with the thermal color. **Blue balance** shifts the distribution toward blue while retaining every hue. Pausing motion freezes the color phase.

Each star has a Gaussian core, an inner glow and a wider halo. As the distance to an ordinary star or binary increases from 480 to 1,700 world units, the renderer gradually narrows the core and halo and brightens the center. The galactic band always uses this compact profile. The brightest nearby stars retain their four-vane diffraction patterns. The renderer integrates motion over a simulated 1/120-second shutter interval. A wider field of view reduces the footprint, and higher quality adds progressively fainter stars. **Twinkle** adds a slow shimmer and defaults to zero.

Each binary uses two ordinary stars below the diffraction threshold. They orbit a common center in a fixed plane. Separation ranges from 44 to 78 world units, and Kepler's third law sets the rate from the separation to the power 1.5 and the inverse square root of a per-system total mass. The more massive member orbits closer to the barycenter and is drawn as the hotter, brighter star, while its companion stays cooler and fainter. Time is compressed to make the motion visible.

The renderer reserves 144 meteor slots. At the default rate, 48 can produce staggered events. Each cycle draws a new midpoint, velocity, composition and duration for a local meteor veil around the camera: positions wrap inside a 2,733-unit cube while travel is 160–520 units per simulated second. Flybys last 0.35–0.95 simulated seconds and their wakes retain 35–90 milliseconds of emission at the default trail length. Both ends of the wake follow the same 3D trajectory as you move.

## Black holes

The seed controls abundance, position and orbital orientation. Each black hole moves 308–528 units from its orbital center over roughly 47–94 simulated seconds. The center’s apparent distance grows without bound near the edge of the sampled region. A distant system shrinks below pixel resolution. A minimum distance of 616 world units for black holes and 1,092 for binary centers limits close passes.

[Black hole.hlsl](Shared/Black%20hole.hlsl) traces rays through an optically thin Keplerian accretion disk with a Schwarzschild approximation. The disk ends at the innermost stable circular orbit (6M), is moderately slender, and its emitted temperature falls outward as r^-3/4 from a 6,500–38,000 K inner edge. Disk thickness, radial extent, tilt, precession and feeding rate vary by source. Turbulence is advected at the local Keplerian rate, so inner streamers complete more turns than outer ones; two crossfaded epochs refresh the pattern before it winds too tightly. Gravitational redshift and the orbital Doppler shift change both the intensity (by g^4) and the blackbody color, so the approaching side is brighter and bluer.

The background uses a local lens approximation. Deflection tapers between four and ten projected shadow radii, with extra filtering confined to the inner arcs. Rays near the image edge sample within the frame. The shadow, disk and lens share one projected center and radius. Apparent radius follows source size and distance, with a soft limit at 2.2% of the shorter viewport dimension.

Disk colors come from the blackbody locus instead of a false-color palette. Distances and orbital time remain artistic choices for the flight experience.

## Clouds and dust

Gas sites live at fixed world coordinates on a 700-unit cell grid. The renderer streams a 5×5×5 cell window around the camera and rebuilds it only when the camera crosses a cell boundary; the window always covers the visible cloud sphere, and sites fade out between 1,040 and 1,310 units so nothing pops at the rim. Nearby clouds fade before they can cover a wide part of the view, and no sprite exceeds about 11° of angular radius, so a passing puff never becomes a magnified blur. Flight therefore produces true parallax: no layer rolls with the camera and there is no 1,400-unit resample. Each particle contains smaller moving wisps. [Atlas.hlsl](Shaders/Atlas.hlsl) bakes four 512 × 512 masks at startup to preserve fine ridges during flight.

The six regional palettes draw on crimson emission, teal and blue gas, and dust reflection. In **Adaptive**, the same three-dimensional noise that warps the clouds also selects a local tint ranging from turquoise through blue and violet to rose and amber. Each gas site stores this value alongside the mask index. Lit wisps and their cores blend toward the tint at equal luminance. Dark lanes keep their original optical depth. The material moves with the cloud and keeps its hue as the camera turns. **Region variation** adjusts the local blend from 50% to 66% as well as the regional palette weights. Fixed presets and custom colors bypass the local blend. The colors are an artistic interpretation of nebular light.

Warped noise produces cloud bodies, cavities and narrow filaments. For cloud body C, detail D, cavity B, rim R and filament F, the density is

```text
ρ = clamp((C(0.52 + 0.62D) + R(0.26 + 0.58F) + 0.62F)(1 − 0.80B), 0, 1)
```

Each sample compares the field toward and away from a fixed light to estimate illumination and self-shadowing. A Henyey–Greenstein scattering term with anisotropy 0.62 brightens wisps facing that light. Nearby gas softens into a thin veil. Each site stores its field position and a fixed world tangent frame; world-anchored drift waves carry the material, and pausing freezes them. The earlier periodic clump mergers were an artistic effect and have been removed. **Dark dust** is a signed fine-tune control from -0.10 to +0.10 in 0.01 steps: 0.00 is the calibrated environment, negative thins the dust opacity and positive thickens it (the shader multiplies dust opacity by 1 + value).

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
