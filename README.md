# PUvniverse

**[Fly in your browser](https://o0space0o.app/)** · **[Download for Windows](#get-puvniverse)** · [Games](#games) · [Music packs](#download-music-packs) · [User guide](Guide.md) · [Release notes](https://github.com/o0space0o/PUvniverse/releases)

PUvniverse is a real-time space observatory for Windows and the web. Fly through glowing gas and tangled dust lanes, follow two stars around their shared center, or watch a black hole bend the starlight behind it. Each launch or refresh creates a new environment.

Tiny particles form the menus, lettering and music visualizer. Choose a black hole in a menu and the controls spiral through it to reveal the next page.

## See it in flight

| Near infrared | Ultraviolet |
| --- | --- |
| [![Near-infrared view of stars, dust and clouds during flight](Web/Public/Previews/Near%20infrared.png)](https://o0space0o.app/Previews/) | [![Ultraviolet view of bright blue nebulae during flight](Web/Public/Previews/Ultraviolet.png)](https://o0space0o.app/Previews/) |

[Open the preview gallery](https://o0space0o.app/Previews/) · [Generate your own previews](Guide.md#generating-previews)

## Get PUvniverse

| Platform | Start here | What you need |
| --- | --- | --- |
| Browser | [Open the observatory](https://o0space0o.app/) | WebGL 2 with floating-point render targets |
| Windows on Arm | [Download ARM64](https://github.com/o0space0o/PUvniverse/releases/latest/download/PUvniverse-arm64.exe) | Windows 11 on an Arm PC |
| Windows on Intel or AMD | [Download x64](https://github.com/o0space0o/PUvniverse/releases/latest/download/PUvniverse-x64.exe) | Windows 11 on an x64 PC |
| Microsoft Store | [View PUvniverse](https://apps.microsoft.com/detail/9MZ6WTZ6CT1P) | See the listing for availability and device requirements |

On Windows, run the downloaded executable directly. The environment and local music work offline. Streaming and new downloads need an internet connection. **Games** runs locally and needs Microsoft Edge WebView2 with WebGL 2 support. **Chillzone** needs WebView2 and an internet connection. Launching with `--cpu` uses Microsoft WARP for the Windows environment. Games still uses WebView2.

> **Hardware and stability**
> Bugs may remain because testing covered a limited range of graphics hardware, drivers and display settings. If something goes wrong, [report it on GitHub](https://github.com/o0space0o/PUvniverse/issues) with your device, Windows or browser version, and the steps that triggered it.
>
> We tested PUvniverse on a Microsoft Windows Dev Kit 2023 with **32 GB of RAM**. We haven’t tested PCs with less memory and can’t guarantee they’ll run it reliably. The app may crash. If the PC stops responding, it may restart unexpectedly. Save your work before testing higher particle quality or 4K exports.

Windows checks available memory before opening the observatory, growing the scene buffers and starting a 4K export. It aims to leave **2 GiB** of RAM available. If rendering pauses, free some memory and choose **Retry** to continue the same flight. Other programs can still use that memory.

Opening PUvniverse again on Windows brings the existing window forward. In browsers with Web Locks, a second tab on the same site and profile waits for the first to close. The website cannot measure available system RAM or detect a separate Windows session. Run one copy at a time on devices with limited resources.

## Your first flight

1. **Watch the opening.** The point of light moves while PUvniverse prepares the environment and menus. Loading can extend the 14-second Big Bang. Auto flight starts at **1.3×** the selected speed (13 u/s with the default 10 u/s setting) with the field of view at **100%** (100°). The first turn reveals formations behind you. Later turns explore new headings. Drag in space to take over. With reduced motion enabled, the environment starts still. Press **P** to begin flying straight.
2. **Find a system.** Choose **Binary star** or **Black hole** beside **Reset view**. The camera turns smoothly toward the object once. Flight continues throughout the turn. Drag to take over. Press **F** to stop auto flight and watch the orbit.
3. **Make the view yours.** Try **Deep blue** in **Colors**, then adjust **Dark dust** in **Clouds** and **Bloom** in **Optics**. Choose **Universe → Save environment** to revisit this environment on the same device.
4. **Capture the moment.** Press **F12** or choose **Generate 4K image** to save a 3840 × 2160 PNG without the controls. Windows saves it in `Pictures\PUvniverse`. Your browser downloads it.

Choose **Guide** in the title bar for an 84-step tour on Windows and the web. It covers 43 settings, introduces Games and music packs, and restores your settings when you finish or exit. The [written guide](Guide.md) covers the controls, including how to transfer your space, camera and electron settings.

### Flight controls

| In the environment | Action |
| --- | --- |
| Drag | Rotate continuously in any direction, including past both poles |
| Right-click | Open quick actions |
| **W A S D** or arrow keys | Fly forward, left, backward or right. Use **W A S D** in Games, where the arrows serve the inspector and sight. |
| **E** / **Q** | Move up or down relative to your view |
| Hold **Shift** | Boost speed |
| **F** | Toggle auto flight |
| **P** | Pause or resume motion |
| **R** | Return to your starting view in this environment |
| **Tab** | Hide or show the interface |
| **F11** | Toggle full screen |
| **F12** | Save a 4K image of the environment |

Keep dragging upward to fly upside down and complete a full loop. Release the mouse button to return to the controls. In flight, releasing the keys leaves you coasting through space. Thrust against your motion to slow down.

Use the **Hold to drag** grip to move a menu on its side of the screen. Choose **Search** to find a setting or **Return** to go back.

The website starts on **Low**. Choose **Medium**, **High** or **Astronomical** for more detail. Windows starts on **Medium** and offers **High**, **Ultra** and **Astronomical**. A checkmark and an animated rim mark your selection. Memory limits can cap the level used during flight.

### Explore the environment

- **Clouds → Gas → Cloud motion** changes how fast wisps drift and fold. Point toward a **Black hole** in dense gas to see a stream feed the disk. Around a **Binary star**, look for curved wakes from the orbiting stars.
- **Clouds → Distance** adjusts the Milky Way, its luminous core and the distant layers of gas and dust.
- **Stars → Motion** controls the continuous meteor shower, trail length and wide-view boost. Watch for occasional close passes near a black hole.
- **Optics → Scope** blends visible light with simulated near-infrared, mid-infrared, ultraviolet or X-ray views.

## Games

Choose the gamepad in the title bar, then **Library → Launch game** for a single-player flight. The menus, electron and rock preview fade away as the sight and score appear. Your flight continues in the same environment and the music keeps playing. Reduced motion or zero **Portal motion** makes the switch immediate.

Watch the glow at the edge for the next star’s color and launch side. Move the sight and click to shoot, or aim with the arrow keys and press **Enter**. A hit turns the sight amber. Press **P** to pause, **Tab** to hide the score or **Esc** to return to the game library. See [Playing Shoot the asteroid](Guide.md#playing-shoot-the-asteroid).

In **Inspect**, use **Previous** and **Next** to compare five rotating asteroids. Click a ridge or choose **Test impact** for a diagonal shot. Each hit sends a shockwave through the whole rock. Watch the recoil and fine particles scatter in front of and behind the menu. **Pause** lets you orbit the debris. The timeline runs backward automatically to rebuild the specimen. **Restore rock** resets it immediately.

**Games → Settings** lets you slow the action, adjust magnification or stop automatic rotation. **Asteroid quality** starts at **Low** for inspection and play. Choose **Medium**, **High** or **Ultra** for finer detail. The environment keeps its own quality setting. See [Inspecting asteroids](Guide.md#inspecting-asteroids) for the controls.

## Music and 4K video

Each launch or refresh shuffles the starting mix. PUvniverse checks the [GitHub music catalog](Shared/Albums.json) in the background and streams the selected song. If a browser waits for permission, choose **Play** below the electron. Add local MP3 or WAV files in **Music**. Saved playlists keep their own order.

Listen for a beat and watch the bright strands tumble. Adjust the motion, color and response to bass and treble in **Electron**.

Choose **Video → Movie** to preview three seconds or export a 4K music video. **Show menus** adds the main controls. **Run Guide** shows a guided tour during the song. Chat, guest video and microphone audio stay out of the recording.

Choose **Video → Previews → Generate previews** to save five random 4K Guide screenshots and two 20-second 1080p videos. You can also select just the screenshots or just the videos. See [Generating previews](Guide.md#generating-previews).

Windows uses Media Foundation for encoding. Browser video export requires OffscreenCanvas and WebCodecs with H.264 and AAC encoding. See the [video guide](Guide.md#recording-a-music-video) for quality levels and file sizes.

### Download music packs

Open **Music → Packs**. Select a rotating record or its title to browse the songs, then choose a row to add one track. The separate download arrow above **Pack** adds the whole pack. **Search songs** finds pack names and song titles. Try *Friends* or *Tony*.

The packs are free on GitHub. PUvniverse verifies downloads before adding them to the queue. A plus sign means **Add** from this device, a checkmark means **Queued**, and the animated wave marks the playing track. To keep the queue, enter a playlist name in **Music → Manage** and choose **Save**.

**The 24.12.26 pack is for adults only (18+) because its lyrics reference marijuana.** The app asks you to confirm **I am 18+** or **18+** before adding music from this pack.

| Pack download | MP3s | Tracks in order |
| --- | --- | --- |
| [22.12.26 · ZIP](https://github.com/o0space0o/PUvniverse/releases/download/music-2026.12/22.12.26.zip) | 8 | Lost in Space · Dit is Gecirkeld · Tweemaan · Vanbinnomheen · Verergens · Return to My Name · Uiter kracht · Verdwaald in de Ruimte |
| [23.12.26 · ZIP](https://github.com/o0space0o/PUvniverse/releases/download/music-2026.12/23.12.26.zip) | 7 | The Voice You've Searched For · La Voix de l'Inconnu · Réveil du vieux gramophone · Rhythm of the Stars · The Echo You Imagined · Imagine One · Pew-Pew |
| [24.12.26 · 18+ · ZIP](https://github.com/o0space0o/PUvniverse/releases/download/music-2026.12/24.12.26.zip) | 5 | Calm in My Own Company · Calm in My Own Company ( v2. ) · Deep Field Solitude · Forgetting Distant Stars · I Trust It Now |
| [Friends · ZIP](https://github.com/o0space0o/PUvniverse/releases/download/music-2026.12/Friends.zip) | 1 | Tony |

The four packs contain 21 tracks. Seven are in the starting mix, leaving 14 additional songs. To [add tracks manually](Guide.md#adding-a-music-pack), extract a ZIP above, choose **Music → Manage → Add track**, select the MP3 files and save your playlist.

## Chillzone

Open the speech bubble for public chat, voice, cameras and screen sharing. Everyone in the room can read the chat. Choose **Live** to watch one feed or **Grid** to arrange up to twelve. Drag feeds to swap places and pin the ones you want to keep while changing pages.

Guest audio starts muted. Use a guest’s speaker control to listen. Press **M** to mute everyone at once and **M** again to restore the previous mix.

Voice and video use direct WebRTC connections. Connected peers can see each other’s public IP addresses. Some networks block direct connections. Chat can still work independently. [Privacy policy](https://o0space0o.app/Privacy.html) · [Chillzone guide](Guide.md#chillzone)

## Inside the project

Windows renders the environment with C++ and Direct3D 11. The browser uses JavaScript and WebGL 2. Both editions run the same Games code and share control definitions, music, guide content and shader formulas. The scene and impact physics are procedural simulations with distances and time scaled for play.

[Engine notes](Engine.md) · [Build for Windows](Engine.md#build-for-windows) · [Browser project](Web/README.md) · [Windows source](Source/)

## License and support

© 2026 o0space0o. The browser edition and GitHub downloads are free for personal, noncommercial use under the [personal use license](License.txt). For support or written permission to reuse, modify, sell or redistribute the app, code, music, images or video, email [o0webspace0o@gmail.com](mailto:o0webspace0o@gmail.com).

[Third-party notices](Shared/Third-party%20notices.txt) · [Oxanium font license](Resources/Oxanium%20license.txt)
