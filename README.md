# PUvniverse

**[Fly in your browser](https://o0space0o.app/)** · **[Download for Windows](#get-puvniverse)** · [User guide](Guide.md) · [Release notes](https://github.com/o0space0o/PUvniverse/releases)

PUvniverse is a real-time space observatory for Windows and the web. Fly through layers of glowing gas, follow two stars around their shared center, or watch a black hole bend the starlight behind it. Each launch or refresh creates a new environment.

Tiny particles form the menus, lettering and music visualizer. Choose a black hole in a menu and the controls spiral through it to reveal the next page.

## Get PUvniverse

| Platform | Start here | What you need |
| --- | --- | --- |
| Browser | [Open the observatory](https://o0space0o.app/) | WebGL 2 with floating-point render targets |
| Windows on Arm | [Download ARM64](https://github.com/o0space0o/PUvniverse/releases/latest/download/PUvniverse-arm64.exe) | Windows 11 on an Arm PC |
| Windows on Intel or AMD | [Download x64](https://github.com/o0space0o/PUvniverse/releases/latest/download/PUvniverse-x64.exe) | Windows 11 on an x64 PC |

On Windows, run the downloaded executable directly. The environment and all seven songs work offline. Optional Chillzone sessions use the internet and the Microsoft Edge WebView2 Runtime. For CPU rendering, launch the executable with `--cpu`. This uses Microsoft WARP and runs more slowly than a dedicated GPU.

> **Hardware and stability**
> We tested PUvniverse on a Microsoft Windows Dev Kit 2023 with **32 GB of RAM**. We haven’t tested PCs with less memory and can’t guarantee they’ll run it reliably. The app may crash. If the PC stops responding, it may restart unexpectedly. Save your work before testing higher particle quality or 4K exports.

Windows checks available memory before opening the observatory, growing the scene buffers and starting a 4K export. It aims to leave **2 GiB** of RAM available. If rendering pauses, free some memory and choose **Retry** to continue the same flight. Other programs can still use that memory.

Opening PUvniverse again on Windows brings the existing window forward. In browsers with Web Locks, a second tab on the same site and profile waits for the first to close. The website cannot measure available system RAM or detect a separate Windows session. Run one copy at a time on devices with limited resources.

## Your first flight

1. **Watch the opening.** After the 14-second opening, auto flight carries you forward. Drag in space to look around. With reduced motion enabled, the environment starts still. Press **P** to begin.
2. **Find a system.** Choose **Binary star** or **Black hole** beside **Reset view**. The camera turns smoothly toward the object once. Flight continues throughout the turn. Drag to take over. Press **F** to stop auto flight and watch the orbit.
3. **Make the view yours.** Try **Deep blue** in **Colors**, then adjust **Dark dust** in **Clouds** and **Bloom** in **Optics**. Choose **Universe → Save environment** to revisit this environment on the same device.
4. **Capture the moment.** Press **F12** or choose **Generate 4K image** to save a 3840 × 2160 PNG without the controls. Windows saves it in `Pictures\PUvniverse`. Your browser downloads it.

Choose **Guide** in the title bar for an interactive tour. It demonstrates the controls and restores your settings when you finish or exit. The [written guide](Guide.md) covers every menu, including how to transfer your space, camera and electron settings.

### Flight controls

| In the environment | Action |
| --- | --- |
| Drag | Rotate continuously in any direction, including past both poles |
| Right-click | Open quick actions |
| **W A S D** or arrow keys | Fly forward, left, backward or right |
| **E** / **Q** | Move up or down relative to your view |
| Hold **Shift** | Boost speed |
| **F** | Toggle auto flight |
| **P** | Pause or resume motion |
| **R** | Return to your starting view in this environment |
| **Tab** | Hide or show the interface |
| **F11** | Toggle full screen |

Keep dragging upward to fly upside down and complete a full loop. Release the mouse button to return to the controls. In flight, releasing the keys leaves you coasting through space. Thrust against your motion to slow down.

Use the **Hold to drag** grip to move a menu on its side of the screen. Choose **Search** to find a setting or **Return** to go back.

Particle quality defaults to **Adaptive** on Windows and **Browser** on the web. Both lower detail during sustained slowdowns and raise it when flight stays smooth. Windows checks available RAM and the graphics driver's memory budget. Browser mode watches for uneven frame times and limits the live resolution. Choose **High**, **Ultra** or **Astronomical** for a fixed level. A checkmark and a moving rim show the selected mode.

### Explore the environment

- **Clouds → Gas → Cloud motion** changes how fast wisps drift and fold. Point toward a **Black hole** in dense gas to see a stream feed the disk. Around a **Binary star**, look for curved wakes from the orbiting stars.
- **Clouds → Distance** adjusts the Milky Way, its luminous core and the distant layers of gas and dust.
- **Stars → Motion** controls the continuous meteor shower, trail length and wide-view boost. Watch for occasional close passes near a black hole.
- **Optics → Scope** blends visible light with simulated near-infrared, mid-infrared, ultraviolet or X-ray views.

## Games

In the browser preview, select **Games → Inspect → Launch game** to shoot asteroids while flying. Move the particle sight and click to fire. Press **P** to pause or **Esc** to return. See [Playing Shoot the asteroid](Guide.md#playing-shoot-the-asteroid).

In the browser, open **Games → Inspect** to compare five rotating asteroids. The **Previous** and **Next** portals draw in one rock and assemble the next. Click a ridge or choose **Test impact** for a diagonal shot. Each hit sends one shockwave through the whole asteroid. Watch the rock recoil and fine particles scatter in front of and behind the menu. The timeline shows when the shot rewinds automatically. **Pause** lets you study the debris from any angle. **Restore rock** resets the specimen immediately.

**Games → Settings** lets you slow the action, adjust magnification or stop automatic rotation. See [Inspecting asteroids](Guide.md#inspecting-asteroids) for the controls.

## Music and 4K video

Each launch or refresh shuffles the seven included tracks. The browser streams the current song in short sections after the first light appears. If it waits for permission to play audio, choose **Play** below the electron. Add local MP3 and WAV files in **Music**. Saved playlists keep their own order.

Listen for a beat and watch the bright strands tumble. Adjust the motion, color and response to bass and treble in **Electron**.

Open **Video**, choose a song and frame your flight. Include the electron or the Big Bang opening if you like. **Preview** shows the opening seconds. **Export MP4** renders the full flight at 3840 × 2160 and 30 frames per second. Chat, guest video and microphone audio stay out of the recording.

Windows uses Media Foundation for encoding. Browser video export requires OffscreenCanvas and WebCodecs with H.264 and AAC encoding. See the [video guide](Guide.md#recording-a-music-video) for quality levels and file sizes.

## Chillzone

Open the speech bubble for public chat, voice, cameras and screen sharing. Everyone in the room can read the chat. Choose **Live** to watch one feed or **Grid** to arrange up to twelve. Drag feeds to swap places and pin the ones you want to keep while changing pages.

Guest audio starts muted. Use a guest’s speaker control to listen. Press **M** to mute everyone at once and **M** again to restore the previous mix.

Voice and video use direct WebRTC connections. Connected peers can see each other’s public IP addresses. Some networks block direct connections. Chat can still work independently. [Privacy policy](https://o0space0o.app/Privacy.html) · [Chillzone guide](Guide.md#chillzone)

## Inside the project

The Windows app uses C++ and Direct3D 11. The browser uses JavaScript and WebGL 2. They share control definitions, music, guide content and shader code. The scene is procedural, with distances and time scaled for flight.

[Engine notes](Engine.md) · [Build for Windows](Engine.md#build-for-windows) · [Browser project](Web/README.md) · [Windows source](Source/)

## License and support

© 2026 o0space0o. PUvniverse is free for personal, noncommercial use under the [personal use license](License.txt). For support or written permission to reuse, modify, sell or redistribute the app, code, music, images or video, email [o0webspace0o@gmail.com](mailto:o0webspace0o@gmail.com).

[Third-party notices](Shared/Third-party%20notices.txt) · [Oxanium font license](Resources/Oxanium%20license.txt)
