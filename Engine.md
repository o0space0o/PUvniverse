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

The renderer draws the stars at the output resolution. The profile controls the number of star candidates, the number of gas samples in each of 27 cells and the resolution of the live gas layer. A 4K still keeps the selected particle budget and renders both layers at full resolution.

| [Quality](Source/Settings.h) | Gas samples per cell | Star candidates | Live gas scale per axis |
| --- | ---: | ---: | ---: |
| High, the default | 12³ | 102,500 | 60% |
| Ultra | 16³ | 228,000 | 75% |
| Astronomical | 20³ | 504,000 | 100% |

## From a seed to a flight

[Universe.cpp](Source/Universe.cpp) draws two random seeds for particles and regions. View resets, profile changes and stills keep the seeds. At the default region variation, each 4,096-unit sector in **Adaptive** mode blends one of six palettes with 12–42% of a second palette. Four weights give the cool, pale, warm and accent colors their own local strengths. The palette eases toward its new values as the camera crosses a boundary.

[Camera.cpp](Source/Camera.cpp) integrates exponential acceleration with a response rate of 7.5 per second. Positions use double precision. [Renderer.cpp](Source/Renderer.cpp) calculates offsets relative to the camera before sending them to the shaders.

An angle θ from the view center maps to the radius `tan(θ/2) / tan(vertical field of view / 4)` in half-frame heights. This stereographic projection preserves the shape of small circles near the edges. Stars, clouds, meteors, binary pairs and black holes use the same mapping.

## Stars, binary systems and meteors

[Particles.hlsl](Shaders/Particles.hlsl) wraps three star fields around the observer with side lengths of 8,200, 4,600 and 2,800 world units. Each position has a stable key. Roughly one eighth of distant candidates belong to groups of 64 with a truncated Plummer density profile. The star richness control samples a fixed distribution so a turn of the camera leaves the same stars in place.

A blackbody approximation supplies the base star colors. Additional spectral families introduce violet, rose and green tints. A Gaussian sensor core, an inner glow and a wider halo give each source a footprint. The brightest sources in the near layer also have four-vane diffraction patterns. The renderer integrates their motion over a simulated 1/120-second shutter interval. Focus, spectral spread and the angle of the pattern vary with simulation time.

Each binary uses two ordinary stars below the diffraction threshold. They orbit a common center in a fixed plane. Separation ranges from 44 to 78 world units and orbital period scales with separation to the power 1.5. Time is compressed to make the motion visible.

The renderer reserves 144 meteor slots. At the default rate, 48 can produce staggered events. Each cycle draws a new midpoint, velocity, composition and duration. Flybys last 0.50–1.85 simulated seconds and their wakes retain 45–115 milliseconds of emission at the default trail length. Both ends of the wake follow the same 3D trajectory as you move.

## Black holes

The seed controls abundance, position and orbital orientation. Each black hole moves 308–528 units from its orbital center over roughly 47–94 simulated seconds. The center’s apparent distance grows without bound near the edge of the sampled region. A distant system shrinks below pixel resolution. A minimum distance of 616 world units for black holes and 1,092 for binary centers limits close passes.

[Black hole.hlsl](Shared/Black%20hole.hlsl) traces rays through an optically thin plasma torus with a Schwarzschild approximation. Disk thickness, radial extent, tilt, precession and feeding rate vary by source. Gravitational redshift and Doppler brightening shape the crescent. A separate screen-space lens bends the live stars and gas behind the source. Its apparent shadow radius has a soft limit at 0.83% of the shorter viewport dimension.

The amber end of the false-color scale draws on the [Event Horizon Telescope image of M87](https://www.eso.org/public/news/eso1907/). Colors, distances and orbital time are artistic choices for the flight experience.

## Clouds and dust

Seven depth ranges from 200 to 1,320 units give nearby gas stronger parallax. Three intersecting currents carry particles across the field and toward or away from the observer. Each particle contains smaller moving wisps. [Atlas.hlsl](Shaders/Atlas.hlsl) bakes four 512 × 512 masks at startup to preserve fine ridges during flight.

Warped noise produces cloud bodies, cavities and narrow filaments. For cloud body C, detail D, cavity B, rim R and filament F, the density is

```text
ρ = clamp((C(0.52 + 0.62D) + R(0.26 + 0.58F) + 0.62F)(1 − 0.80B), 0, 1)
```

Each sample compares the field toward and away from a fixed light to estimate illumination and self-shadowing. A Henyey–Greenstein scattering term with anisotropy 0.62 brightens wisps facing that light. Nearby gas softens into a thin veil. Pairs of clumps periodically condense, meet and continue together with a shared spin. Their position follows simulation time, so pausing also freezes a merger.

On long flights, translation approaches 26% of each layer’s central radius. The remaining travel rotates the layer around the observer. The renderer refreshes distant samples behind the camera as the field moves into a new region. Taking a different route back can reveal different clouds.

### Light through dust

[Post.hlsl](Shaders/Post.hlsl) approximates the [Cardelli, Clayton and Mathis extinction law](https://dust-extinction.readthedocs.io/en/stable/api/dust_extinction.parameter_averages.CCM89.html) at 650, 550 and 440 nm. Blue light fades fastest. Given foreground starlight fraction `f`, the main composite is

```text
τ = 1.60 × absorption setting × accumulated dust × (0.82747, 0.99885, 1.32452)
T = exp(−τ)
s = max(0, 1 − |T − 0.16| / 0.08)
T_stars = max(T, 0.16) + 0.02 × s²
light = stars × (f + (1 − f) × T_stars) + 0.10 × gas emission × (0.66 × (1 − T) / τ + 0.34 × T)
```

For very small τ the mixed emission term uses `1 − τ/2` to stay finite. Partial coverage preserves at least 16% of background starlight through the thickest columns. Five bloom levels spread the brightest highlights. Warm halation, exposure, an ACES filmic fit, color grading, grain and dithering finish the image. See the [third-party notices](Shared/Third-party%20notices.txt).

## Particles on the interface

[Expansion.hlsl](Shared/Expansion.hlsl) uses the live frame during the opening. The controls and sky arrive together. Reduced motion uses a stationary reveal. During flight the interface samples scene brightness to darken the backing near intense highlights. [Portals.hlsl](Shared/Portals.hlsl) bends the underlying scene when drawing the small menu lenses.

[Electron.hlsl](Shared/Electron.hlsl) projects nine orbital filaments. Bass expands the orbits, treble brightens sparks and stereo width affects tilt. Beats drive the timing of the tumbling motion. The renderer varies the same strands and sparks as the song changes.
