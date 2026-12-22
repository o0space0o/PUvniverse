# PUvniverse

**[Fly in your browser](https://o0space0o.app/)** · **[Download for Windows](#get-puvniverse)** · [User guide](Guide.md) · [Release notes](https://github.com/o0space0o/PUvniverse/releases)

PUvniverse is a real-time space observatory for Windows and the web. Fly through layers of glowing gas, follow two stars around their shared center, or watch a black hole bend the starlight behind it. Each launch or refresh creates a new sky.

Tiny particles form the menus, lettering and music visualizer. Choose a black hole in a menu and the controls spiral through it to reveal the next page.

## Get PUvniverse

| Platform | Start here | What you need |
| --- | --- | --- |
| Browser | [Open the observatory](https://o0space0o.app/) | WebGL 2 with floating-point render targets |
| Windows on Arm | [Download ARM64](https://github.com/o0space0o/PUvniverse/releases/latest/download/PUvniverse-arm64.exe) | Windows 11 on an Arm PC |
| Windows on Intel or AMD | [Download x64](https://github.com/o0space0o/PUvniverse/releases/latest/download/PUvniverse-x64.exe) | Windows 11 on an x64 PC |

On Windows, run the downloaded executable directly. The sky and all six songs work offline. Optional Chillzone sessions use the internet and the Microsoft Edge WebView2 Runtime. For CPU rendering, launch the executable with `--cpu`. This uses Microsoft WARP and runs more slowly than a dedicated GPU.

## Your first flight

1. **Let the sky unfold.** After the 14-second opening, auto flight carries you forward. Drag in space to look around. With reduced motion enabled, the sky starts still. Press **P** to begin.
2. **Find a system.** Choose **Binary star** or **Black hole** beside **Reset view**. The camera turns toward the object once and leaves your flight mode unchanged. Press **F** to stop auto flight and watch the orbit.
3. **Make the view yours.** Try **Deep blue** in **Colors**, then adjust **Dark dust** in **Clouds** and **Bloom** in **Optics**. Choose **Universe → Save environment** to revisit this sky on the same device.
4. **Capture the moment.** Press **F12** or choose **Generate 4K image** to save a 3840 × 2160 PNG without the controls. Windows saves it in `Pictures\PUvniverse`. Your browser downloads it.

Choose **Guide** in the title bar for an interactive tour. It demonstrates the controls and restores your settings when you finish or exit. The [written guide](Guide.md) covers every menu, including how to transfer your space, camera and electron settings.

### Flight controls

| In the sky | Action |
| --- | --- |
| Drag | Look around |
| Right-click | Open quick actions |
| **W A S D** or arrow keys | Fly forward, left, backward or right |
| **E** / **Q** | Rise / descend |
| Hold **Shift** | Boost speed |
| **F** | Toggle auto flight |
| **P** | Pause or resume motion |
| **R** | Return to your starting view in this sky |
| **Tab** | Hide or show the interface |
| **F11** | Toggle full screen |

Use the **Hold to drag** grip to move a menu on its side of the screen. Choose **Search** to find a setting or **Return** to go back. Particle quality starts at **High**. Try **Ultra** or **Astronomical** for more cloud detail and more stars.

## Music and 4K video

Play the six included tracks or add local MP3 and WAV files in **Music**. If the browser waits for permission to play audio, choose **Play** below the electron. Listen for a beat and watch the bright strands tumble. Adjust the motion, color and response to bass and treble in **Electron**.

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
