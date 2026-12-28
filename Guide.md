# PUvniverse user guide

[Get PUvniverse](README.md#get-puvniverse) · [Flight and menus](#finding-a-control) · [Games](#inspecting-asteroids) · [Settings](#transferring-settings) · [Music](#music-and-the-electron) · [Music packs](#adding-a-music-pack) · [Video](#recording-a-music-video) · [Chillzone](#chillzone)

The Windows app and [browser observatory](https://o0space0o.app/) open with a 14-second flight through the Big Bang. The moving point of light can linger while PUvniverse prepares the menus and environment. This extra loading time varies by device. The controls become available when the particles settle. With reduced motion enabled, the environment appears gradually and starts paused. Press **P** to begin flying.

On Windows Dev Kit 2023, the app loads Games, Chillzone and the Guide panel when you first open them. The first visit can take a little longer. During a video or preview export, live flight pauses and resumes automatically when the export ends. The saved video keeps its full frame rate and resolution.

> **Hardware and stability**
> Bugs may remain because testing covered a limited range of graphics hardware, drivers and display settings. If something goes wrong, [report it on GitHub](https://github.com/o0space0o/PUvniverse/issues) with your device, Windows or browser version, and the steps that triggered it.
>
> We tested PUvniverse on a Microsoft Windows Dev Kit 2023 with **32 GB of RAM**. We haven’t tested PCs with less memory and can’t guarantee they’ll run it reliably. The app may crash. If the PC stops responding, it may restart unexpectedly. Save your work before testing higher particle quality or 4K exports.

Windows checks for **2 GiB** of available RAM plus space for the next operation. If a memory warning pauses flight, close other memory-intensive apps and select **Retry** to continue with the same settings. **Cancel** exits PUvniverse. If a capture stops, free memory before restarting it. Finish one 4K capture before starting another.

The browser cannot check free system RAM. In browsers with Web Locks, a second tab in the same profile on the same site waits for the first to close. Close the actual tab to transfer control. The in-app close button suspends the view for **Resume**. Separate profiles, websites and Windows apps can still run at the same time.

## Taking the tour

Choose **Guide** in the title bar. The tour has **84 steps** on Windows and in the browser, including 43 settings and a lesson on [downloading music packs](#adding-a-music-pack). Seven steps highlight the gamepad and explain asteroid inspection and play. The tour leaves Games closed and fires no shots.

The tour advances automatically. Each lesson lasts 5.6 seconds, with a little extra time for menu transitions. Choose **Pause** to study a step and **Play** to resume. Use **Back** and **Next** or the left and right arrow keys to move between steps. **Home** and **End** jump to the first and last steps. **Finish**, **Exit** and **Esc** restore your settings and menus. Flight continues from your current position and heading. Reduced motion starts the tour paused.

The tour keeps the same environment in motion across steps. If you skip ahead during a slider demonstration, the slider eases back to its starting value. When a lesson changes sides, the menus travel through the Guide button. It leaves local files, saved environments, broadcasts, messages and exports alone. The Chillzone example runs offline. If you already have an active call, the tour keeps it connected.

### Recording one step

Choose **Record 4K** at any point in a step to capture the entire 5.6-second demonstration. The silent MP4 includes the environment, particle controls and explanation at 3840 × 2160 and 30 frames per second. The guide stays paused on that step. Choose **Play** to resume.

On Windows, choose where to save the MP4. In a browser, keep the tab visible until the download starts. Browser recording requires WebCodecs with 4K H.264 encoding. Rendering can take longer than the clip’s playback time. Choose **Cancel** or press **Esc** to stop.

The clip includes only the observatory. Live conversations, cameras, hint text and recording controls stay out of the clip. Music and Video steps can show your song and playlist titles. Check those titles before sharing.

## Finding a control

Choose a black hole by its label to open a menu. The active portal becomes **Return**. Smaller portals below **Search** jump directly to a section. Search works separately in each menu. Try *blue* on the right or *volume* in Chillzone.

In the flight and environment menus, press **Enter** to open the first result on the current page. Long searches scroll as you type. To find the particle quality control, search for your preset by name.

In playlists and search results, **Previous** and **Next** loop around the list. The number between them shows your page and the total. From the environment, press **Shift + Tab** to move focus to the controls. Use **Tab** or **Shift + Tab** to reach a portal. The left and right arrow keys change pages, and **Home** and **End** jump to the first and last pages.

A small spinning ring beside the pointer means the app is preparing something, such as a new asteroid or a music download. Quick actions usually finish before it appears. You can still use available controls while the ring is visible. During gameplay the particle sight stays in place.

### Arranging the menus

**Camera → Movement → Overlay opacity** adjusts the colored haze behind the menus. It starts at **50%** and ranges from **20%** to **80%**. Bright star clusters automatically dim behind controls without changing the slider. Reduced motion keeps the haze still.

Press **Hold to drag** until four arrows appear, then drag the menu and release. Flight stays on the left. Universe, Games and Chillzone take turns on the right. Each menu can reach the outer edge and slows as it approaches the center. To move a menu with the keyboard, focus its grip and use the arrow keys. Hold **Shift** for larger steps. **Home** returns that menu to its starting position.

Right-click the environment or press **Shift + F10** for flight, camera and interface shortcuts. Choose **Reset menu positions** to return the menus to their starting positions. Restarting the app or refreshing the page also resets their positions.

The minimum workspace is 960 × 640. Windows limits how small you can resize the app. A smaller browser window adds scrollbars as needed. On large displays the environment fills the window and the menus can reach the outer edges.

## Flying and changing the scene

| Where | What to try |
| --- | --- |
| Left menu | **Auto flight** starts on. It uses 1.3× the selected speed, reaching 13 u/s at the default 10 u/s setting. Press **F** to toggle it or **P** to pause motion. Adjust **Flight speed** from 4 to 160 u/s and **Field of view** from 80% to 120%, with 100% as the default. Press **R** to return to the starting view. **Binary star** or **Black hole** turns the camera smoothly toward the selected system once and keeps the current flight mode. Drag to take over mid-turn. |
| Free flight | Auto flight first turns to show the formations behind you. Later turns favor directions you haven’t seen recently. Drag to take over. The camera holds your new heading for nine seconds before starting its next turn. With reduced motion enabled, auto flight stays straight. |
| Camera | Set motion speed, overlay opacity (20–80%), drag sensitivity, boost and portal motion. Zero portal motion makes page changes instant. Choose **Shortcuts** for the flight keys. |
| In space | Drag to look. Use **W A S D** or the arrow keys to travel, **E** and **Q** to move toward the top and bottom of your view, and **Shift** to boost. During manual flight, release the keys to coast. Thrust the other way to slow down. Hold **S** during auto flight to brake. With the environment in focus, **Tab** hides or reveals the interface and **F11** toggles full screen. |
| Right menu | The browser offers **Low** (default), **Medium**, **High** and **Astronomical**. Windows offers **Medium** (default), **High**, **Ultra** and **Astronomical**. **Volumetric density** and **Star richness** start at 1.00×. Change them independently to adjust how much gas and starlight you see. **F12** or **Generate 4K image** saves a 3840 × 2160 PNG without the controls. Windows saves it in `Pictures\PUvniverse`. Your browser downloads it. |
| Graphics memory | Each preset uses a fixed particle budget. The app can cap live detail when available memory is limited. 4K captures use the selected particle budget. Older settings saved with Adaptive or Browser import at the default level for your platform. |
| Colors | **Adaptive** gives each formation a local tint. Turn back during flight to see the same colors from another angle. Other presets include Nursery, Verdant, Ember, Deep blue, Glacier and Violet. Edit the cool, pale, warm and accent colors using the wheel, brightness and six-digit hex. **Region tint** lets custom colors vary across formations. Keep saves a checkpoint while the panel is open. Cancel restores that checkpoint or the starting colors. Reset returns to Adaptive. Export and Import move the four custom colors between Windows and the browser in a `.puvcolors` file. |
| Stars | **Starlight** has **Twinkle** and the color controls. **Colored stars** starts at **0%** so the initial colors reflect stellar temperature and intervening dust. It sets the share of stars that cycle through the full hue range, including binary pairs. **Color intensity** controls saturation. **Blue balance** favors blue while keeping every hue available. Open **Motion** for **Shooting stars**, **Trail length** and **Flyby boost**. |
| Clouds | Follow a bright strand toward a nearby star and fly through the veil of gas. Try blue scattering to bring out the wisps. Change cloud motion, fine filament contrast and how much light the dust absorbs. **Dark dust** is a signed offset from `-0.10` to `+0.10` in `0.01` steps around the standard amount (`0.00`). |
| Optics | **Exposure** starts at **+0.65 EV**. Lower it to dim the scene. You can also adjust bloom, flare strength, diffraction length, warm halation, grain, sharpening and vignette. **Halation** works even with bloom turned down to zero. Open **Scope** to change the observing band. |
| Universe | **Region variation** adjusts the color differences between formations. Set black hole and binary star abundance, then choose **New environment** to generate an environment with those rates. **Save environment** stores the current seeds and object rates on this device. **Load environment** brings that environment back. |

### Switching quality during flight

Select a quality directly. The checkmark shows your choice. In the browser, focus a quality button and use the arrow keys to select a neighbor. Changing particle quality keeps your current environment, camera and flight path. Extra stars and finer cloud detail blend in or out over 0.8 seconds. You can pick another mode partway through or pause flight to compare the same view. With reduced motion enabled, the change is immediate. [Asteroid quality](#inspecting-asteroids) and [video quality](#recording-a-music-video) are separate settings.

### Turning through a full circle

Hold the left mouse button in open space and keep dragging in any direction. The camera moves through straight up or down and continues into an inverted view. Sideways movement still follows the screen. Keep going to finish the loop, or press **R** to return to the starting position and orientation.

Release the mouse button or press **Esc** to release the pointer. If the browser blocks pointer lock, release and drag again at the edge of the screen. Your orientation carries over between drags.

### Exploring the Milky Way

Open **Clouds → Distance** in the right menu. Each slider starts at **1.00×** and runs from **0.00×** to **2.00×**.

| Control | What changes |
| --- | --- |
| Milky Way | Adjust the entire band of starlight around you. Set it to zero to hide the band and its core. |
| Core brightness | Change the luminous center while keeping the outer band. Turn toward the brightest part of the band to see this change. |
| Distant clouds | Adjust the deeper gas and dust that mix with the nearby wisps and stars. Set this to zero to isolate the Milky Way against the original environment. |

**Clouds → Gas → Cloud motion** sets the speed of nearby currents, the slower folds inside distant clouds and the flow toward a black hole. At **0.00×** these currents stop. Moving black holes and orbiting stars can still disturb the surrounding gas. Press **P** to freeze the whole scene.

To watch a cloud encounter, switch off **Auto flight** with **F** and choose **Black hole** on the left. Follow the moving disk with the mouse. In dense gas, some wisps curve past while others stretch into a hot stream. Watch where the stream meets the bright side of the disk. In sparse regions the change can be subtle. **Binary star** can reveal a softer curved wake around a pair with strong stellar winds.

Turn both **Milky Way** and **Distant clouds** down to zero for the original view. Your nearby clouds, stars and flight settings stay in place. Try **Optics → Scope** to see how the core and dust lanes respond to different wavelengths.

### Watching shooting stars

Under **Stars → Motion**, both **Shooting stars** and **Flyby boost** read **0%** at their defaults. The signed percentage shows how far you’ve moved the slider from the center. Small changes near the middle give fine control. Move either slider fully left for **Off**. **Restore defaults** centers both sliders.

Move **Shooting stars** left for fewer streaks or right for more. Each ordinary shooting star travels for about 0.3 to 0.7 seconds. Its colored trail widens and cools behind the bright tip. Watch for small fragments on rare bright passes. **Trail length** controls the length of the wake.

Once a shooting star launches, it follows its path through the environment. Turning the camera can take it out of view. **Motion speed** changes the pace of the shower along with the rest of the environment. Press **Tab** to watch without the menus.

Widening **Field of view** expands the launch region. At the widest setting, new shooting stars start about 2.14 times as often as at the narrowest setting. **Flyby boost** increases the apparent speed, trail length and brightness of ordinary flybys as the view widens. A flyby keeps the boost it had at launch.

Watch a black hole for an occasional close encounter. A shooting star can curve around it and escape, or disappear into the shadow with its trail following. A passing star can also cross in front or disappear behind the shadow and reappear. Set **Shooting stars** to **Off** to stop new launches and let existing trails finish. **Trail length** stays independent.

### Comparing telescope views

Open **Optics → Scope**. Pick a wavelength to switch on **Telescope**. Use **Signal mix** to blend it with visible light. Turn **Telescope** off to return to visible light without losing your selection. Press **P** to pause flight and compare the same patch of space. The transitions work while paused and respect reduced motion.

| Simulated band | What to look for |
| --- | --- |
| Near IR | More cool stars and a clearer view through dust |
| Mid IR | Warm, bright dust filaments against dimmer stars |
| UV | Hot stars and bright rims in the gas |
| X-ray | Scattered bright sources and patches of hot gas |

These are artistic false-color simulations. The bands draw on the temperature and material of the existing particles. The view stays in the same environment.

**Stars → Starlight → Twinkle** starts at **0.60×**. **Restore defaults** in **Stars** or **Optics** resets the sliders in that group during the current session.

## Inspecting asteroids

Select the gamepad in the title bar to open **Games**. The right menu opens on **Library**. Choose **Launch game** to play *Shoot the asteroid* or **Inspect rock** to study the preview. The same interactive rock stays in view across **Library**, **Inspect** and **Settings**. The music keeps playing.

On Windows, Games runs locally in Microsoft Edge WebView2 and needs WebGL 2. While **Opening Games** is visible, press **Esc** or select the gamepad again to cancel. You can drag the empty part of the title bar to move the window. If Games cannot open, finish any 4K export, close the expanded video viewer and resolve any permission prompt. Stop sharing your microphone, camera or screen in Chillzone before changing menus. Opening Games leaves the room.

**Asteroid quality** starts at **Low**. Choose **Medium**, **High** or **Ultra** in **Games → Settings** for finer detail. The choice applies to both inspection and play. All four levels keep the same particles, collision data and menu timing. Changing detail keeps the current impact, rotation and debris paths. Available memory can limit the resolution.

- Use **Previous** and **Next** in **Inspect** to compare Basalt ridge, Iron shard, Cinder shelf, Split crown and Frost vein. With the preview in focus, you can also use the arrow keys. The selected portal draws in the current rock and any debris. The next rock assembles from the opposite portal.
- Drag the rock to turn it. Scroll or press **+** and **−** to zoom. **Pause** stops the rock’s rotation independently of flight. **Rotate** resumes it.
- Click a spot on the rock to shoot there. Pause the rotation and try clipping an edge, then shoot the thick center. Every hit disperses the entire asteroid. The star’s path, power and the material under the surface change the shape and speed of the burst. A click outside the rock does nothing. Each shot uses a color from the environment’s shooting stars.
- Select **Test impact** for a diagonal shot. If the next specimen is still assembling, choose **Cancel shot** to withdraw the queued test. Watch for the first spray as the star hits, then a second spray if it breaks through. Drag to orbit during the impact or while paused. Scroll to zoom in on the exposed interior. Try looking at the far side to see whether there is an exit hole. **Resume** continues the same shot. Reduced motion starts the test paused. You can switch between **Inspect** and **Settings** without losing the shot.
- Watch for the instant of contact. The shot slows to one eighth of the selected **Impact speed** while the first grains break free. A pressure wave crosses the surface and the exposed rock inside. The shot then returns smoothly to the selected speed. Reduced motion disables the camera kick and ripple.
- The asteroid recoils as the wave travels through it. An off-center strike also tilts it. Loose grains scatter individually and stay fine even up close. Watch them pass in front of and behind the menu glass.
- The timeline shows the phase, simulation time in seconds and playback direction. A tick marks contact. When **Forward** changes to **Rewinding**, the marker moves left and the timer counts down.
- The inspector rewinds automatically as the burst thins out, after at most seven seconds of unpaused playback. You can pause and orbit in either direction. **Restore rock** resets the specimen immediately at the current viewing angle. Choosing another asteroid starts a fresh inspection.
- In **Settings**, adjust auto rotation, rotation speed (0.25–2×), zoom (65–120%) and impact speed (0.5–1.5×). **Star power** (0.25–1.5×) controls how deeply the next shot travels. **Impact speed** controls playback. Turn off auto rotation, set impact speed to 0.5× and click the same spot at two power levels, restoring the rock between shots. **Reset controls** restores the Games defaults. These preferences last for the current session and stay out of exported environment settings.
- Use **Search games** to find a control. Hold the grip to drag the menu. **Back to library** brings back the launch controls. **Return** in the library or **Esc** outside play brings back the Universe menu. The inspection stays out of 4K environment stills.

## Playing Shoot the asteroid

Open **Games → Library → Launch game**. The title bar, menus, visualizer and inspection fade out together. The sight, score and game controls fade in over the same flight. **Esc** can cancel the switch. With reduced motion or **Portal motion** at zero, the controls change immediately.

This is a single-player game. Five rocks pass one at a time in shuffled order. Set **Star power**, **Impact speed**, rotation, zoom and asteroid quality in **Games → Settings** before launch.

- Move the particle sight and click to shoot. You can also tap the rock, or move the sight with the arrow keys and press **Enter**. Hold **Shift** with an arrow key for smaller adjustments.
- Drag to look around. The usual **W A S D**, **E**, **Q**, **Shift** and **F** flight controls still work.
- Watch the pulsing particles on the left or right edge. They mark where the next star will launch. Its color matches the pulse. A brighter pulse signals a stronger star. Each shot varies around **Star power**.
- The edge marker returns when the next shot is ready. **Shots** counts launches. **Hits** counts confirmed contacts. A hit briefly turns the sight amber. **Surface hit** means the shot stopped in the rock. **Breakthrough** means it exited the far side. The impact slows down just as it does in **Inspect**. Flight, aiming and music keep their usual pace.
- The whole asteroid breaks up in a single wave. If the sight is ready again before the last grains detach, you can hit material still attached. A shot through a gap keeps flying. Live debris keeps moving forward. Automatic rewind belongs to the inspector.
- Try a glancing strike. Watch the asteroid tilt and scatter into fine particles all the way to the far rim.
- The camera banks gently with the pass unless you prefer reduced motion.
- Press **P** to pause or resume the game and flight together. With the play area focused, **Tab** hides or shows the score and controls. **F11** toggles full screen. **F12** saves the underlying environment without the asteroid, sight or controls.
- Choose **End game** or press **Esc** to return to **Library** with the same preview. Launch again for a new score.

## Transferring settings

Open **Universe** on the right and choose **Export settings**. On the other device or edition, choose **Universe → Import settings** and select the `.puvsettings` file. Use compatible versions of PUvniverse. The app checks the whole file before applying it.

Version 3 adds the three distance controls. Version 1 and 2 files open with these set to 1.00×. Version 1 files also start with the telescope off and flyby boost at the center. Imported shooting-star frequencies above the current maximum are capped at +100%. Settings preserve the particle budget across platforms even when the preset names differ. Version 4 files with Adaptive or Browser open at Low on the web and Medium on Windows. The default level exports in version 5 and the three higher levels export in version 3.

The file carries your space, camera and electron controls, including the palette, flight speed and field of view. It excludes Games settings and scores, guest identity, hints, online activity, songs, playlists, playback and video options. **Save environment** separately keeps a particular environment on this device.

Older settings files can use two scales for **Dark dust**. Values from `−0.10` through `+0.10` stay as signed offsets, including zero. Larger values use the original multiplier scale, where `1.00` means the standard amount. The app selects the closest available step. If an older environment used very little dust, check this slider after importing.

PUvniverse starts with its defaults on launch or refresh. Import applies a settings file to the current session. Export settings before leaving to reuse your changes and palette later. Black hole and binary rates apply to new environments.

## Music and the electron

Every Windows launch or browser refresh shuffles the starting queue. It currently has seven songs. The app checks the GitHub catalog in the background. Opening **Music → Packs** checks it again. New releases can take a few minutes to appear. Choose **Restore songs** for the latest starting mix. Opening a saved or imported list preserves its order.

The music streams on demand. The first play requires internet access unless you already have the track locally. To keep a song, download it through **Music → Packs**, then save the playlist. You can also add your own MP3 or WAV files. The environment starts even when music is unavailable. Adult packs stay out of automatic playback.

The transport below the electron controls playback, track selection, repeat, mute, volume and seeking. If browser autoplay is blocked, click Play. Open **Electron** and choose **Sound** for sensitivity, bass and treble, **Motion** for beat response, tumble and orbital speed, or **Energy** for luminosity, stereo response and color shift.

1. Open **Music** and browse **Queue**. Use **Previous**, **Next** or the mouse wheel to loop through tracks five at a time. Choose the current track heading to return to its page. Select a track to play it. **+1** moves a track directly after the current song. The toolbar below the songs lets you move or remove the current track and add a local file.
2. Under **Manage**, name a playlist, add local MP3 or WAV recordings, shuffle or restore the starting mix. Save the list before closing. Duplicate makes an editable copy. Enter a new name before choosing Rename. Each local file can be up to 256 MiB. In the browser, each local track must also fit within 512 MiB after decoding. Long recordings and multichannel WAV files can reach that limit even when the file itself is small.
3. Choose **Saved** to reopen a saved list. Under **Manage**, **Export** creates a `.puvlist` file with song names, durations, order and identifiers. **Import** opens the list. If an older playlist includes a recording that no longer ships with the app, use **Add track** to relink the original file. Its position in the playlist stays the same.

On Windows, keep your original recordings in place. The app remembers where to find them. A browser can keep copies in site storage. Clearing that storage removes the saved copies and lists. Removing a song from a playlist leaves its original file intact. Playlist exports exclude audio data and local file paths.

**Music → Manage → Restore songs** replaces the current queue with the shuffled starting mix. Save your playlist first if you want to keep its order and local tracks.

### Adding a music pack

Open **Music → Packs** to browse the four free GitHub packs. **Search songs** matches both pack names and song titles on your device. Try *Friends* to find the pack or *Tony* to find its song.

- **One song** — Select the rotating record or the pack title on the left. Choose a song’s row to add it. Select **Packs** to return to the collection.
- **Whole pack** — Use the separate control on the right, with a download arrow above **Pack**. This adds the pack’s songs to your queue.

| Symbol | Meaning |
| --- | --- |
| Download arrow | Download and verify the selection before adding it. |
| Plus sign · **Add** | Add music already on this device to the queue. |
| Checkmark · **Queued** | The selection is already in your queue. |
| Animated wave | This track is playing. |

**The 24.12.26 pack is for adults only (18+) because its lyrics reference marijuana.** If you’re at least 18, confirm **I am 18+** for a song or **18+** for the whole pack.

Open **Music → Queue** to review your selection. To keep the queue in its current order, go to **Music → Manage**, enter a playlist name and choose **Save**. Reopen it later in **Music → Saved**.

On **Windows**, PUvniverse verifies the download and saves the MP3s under `Music\PUvniverse albums`, in a folder named after the pack. Leave the files there so saved playlists can find them.

In the Microsoft Store edition, open a pack in **Music → Packs** and choose **Support & download** to make an optional one-time purchase. If the Store account already owns the pack, the same button restores the download. After the tracks are saved, choose **Open folder** to find them under `Music\PUvniverse albums\<pack name>`. PUvniverse adds the tracks to the queue when there is room. The free whole-pack and individual downloads remain available from GitHub. In the **browser**, saving a playlist keeps copies of the downloaded songs in site storage. Clearing that storage removes the copies and the saved list.

#### Manual download

You can also download the ZIP files directly from GitHub. The four packs contain 21 tracks, including the seven in the starting mix. **Bold** titles are already in the starting queue.

| Track | [22.12.26 · ZIP](https://github.com/o0space0o/PUvniverse/releases/download/music-2026.12/22.12.26.zip) | [23.12.26 · ZIP](https://github.com/o0space0o/PUvniverse/releases/download/music-2026.12/23.12.26.zip) | [24.12.26 · 18+ · ZIP](https://github.com/o0space0o/PUvniverse/releases/download/music-2026.12/24.12.26.zip) |
| --- | --- | --- | --- |
| 1 | Lost in Space | The Voice You've Searched For | Calm in My Own Company |
| 2 | Dit is Gecirkeld | La Voix de l'Inconnu | Calm in My Own Company ( v2. ) |
| 3 | Tweemaan | Réveil du vieux gramophone | Deep Field Solitude |
| 4 | Vanbinnomheen | **Rhythm of the Stars** | Forgetting Distant Stars |
| 5 | Verergens | **The Echo You Imagined** | I Trust It Now |
| 6 | **Return to My Name** | **Imagine One** | |
| 7 | **Uiter kracht** | **Pew-Pew** | |
| 8 | **Verdwaald in de Ruimte** | | |

The fourth pack, [Friends · ZIP](https://github.com/o0space0o/PUvniverse/releases/download/music-2026.12/Friends.zip), contains one track, *Tony*.

1. Download the ZIP you want and extract it into a folder you want to keep. In Windows, right-click the ZIP and choose **Extract All**.
2. Open **Music → Manage → Add track** in PUvniverse. **Import** opens a saved playlist file. On Windows, you can keep flying while tracks load. Press **Esc** or choose **Cancel import** to stop the pending import.
3. Select the extracted MP3 files. You can select several at once. If the seven starting songs are still in your queue, skip tracks 6–8 of *22.12.26* and tracks 4–7 of *23.12.26* to avoid duplicates.
4. Open **Queue** to check the track order. Use **Up** and **Down** in the toolbar beneath the list to move the current track. Return to **Manage**, enter a playlist name and choose **Save**. Reopen it later in **Music → Saved**.

## Generating previews

Choose **Video → Previews** on the left. Both options start selected. Turn either one off to generate only the other kind of preview.

| Selection | What you get |
|---|---|
| Screenshots | Five 3840 × 2160 PNG images from different randomly selected Guide topics |
| Videos | Two silent 1920 × 1080 MP4 clips, each 20 seconds at 30 fps. One shows flight and camera controls, the other shows color, stars and dust. |

Choose **Generate previews**. On Windows, select a parent folder for a new dated subfolder. In the browser, choose where to save one ZIP if prompted, or look in your downloads. Keep the app open and the browser tab visible. Use **Cancel export** or **Esc** to stop. Rendering can take longer than the clips.

The app renders its own Guide demonstrations. It leaves out personal playlists, messages, live camera feeds, the desktop and microphone audio. Review the files locally before sharing them. Generating previews does not upload anything.

## Recording a music video

Open **Video → Movie**, choose a song and frame the flight. The starting quality is **Medium**, with **Electron** on and **Big Bang** off. **Preview 3 s** renders the opening seconds and remembers your starting view. To reframe, select **Use current view**. **Export MP4** renders from the beginning of the song.

- Leave **Show menus** off for a clean flight.
- Turn **Show menus** on to include the flight and environment controls.
- Turn **Run Guide** on to record the tour with its explanations, menus and the selected song. This mode skips Music and Video lessons so private file names stay out of the recording. Turning **Show menus** off also turns off **Run Guide**.
- To capture just one lesson, choose **Record 4K** inside the Guide.

The recording leaves out live gameplay, chat, shared video, microphone input and notifications.

| Quality | Video target | About three minutes |
| --- | --- | --- |
| Low | 20 Mb/s | 454 MB |
| Medium | 40 Mb/s | 904 MB |
| High | 65 Mb/s | 1.47 GB |

All three use 3840 × 2160 at 30 frames per second with H.264 and 48 kHz AAC stereo. Use the progress indicator to follow the export. Actual size and speed depend on the scene, hardware and encoder. Keep the app open until it finishes. **Cancel export** stops the job. Windows uses Media Foundation. The browser needs WebGL 2, OffscreenCanvas and WebCodecs with H.264 and AAC encoding. Long exports may require extra local storage.

## Chillzone

> **Webcam feeds are unmonitored.** The public room may contain adult content. You’re responsible for what you choose to share and watch.

Open the speech bubble for public chat under your assigned guest name. On Windows, Chillzone requires Microsoft Edge WebView2. Everyone in the room can read the messages. Media uses direct peer connections. Peers can see your public IP address. Some networks block direct calls. There is no media relay. Chat can still work independently.

| Portal | What it does |
| --- | --- |
| Live | Browse camera and screen shares, scroll, page or shuffle. Choose a feed to watch. Confirm the direct connection when prompted. |
| Grid | Choose **8 equal**, **4 + 6** for four larger and six smaller views together, or **12 small**. **Watch grid** connects to a page. Selecting a layout alone in an empty session starts no broadcast. |
| Audio | Guests start muted. Select a name to hear that guest, confirm the direct connection if prompted, and use **−** or **+** to adjust their volume. Select the name again to mute them. |
| Share | **Join voice**, **Go live** and **Share screen** each ask for confirmation. Anyone in the public room can listen to shared audio or watch a live stream. |
| Chat | Adjust message spacing and participant markers. Return to the conversation while you watch. |
| Guest | See your assigned name, manage a hidden hint or find someone by their exact hint. |

Choose **Return** on the active portal to get back to the conversation. To find a control, type in **Search** and press **Enter** to open the first result on the current page. Press **Esc** in the search field to clear the query.

### Choosing what to share

- For voice or camera, choose **Continue**. In the Windows app, choose **Allow once** if prompted. Your browser or operating system may ask for permission too.
- For screen sharing, choose **Choose source**. The Windows app uses WebView2, which identifies the embedded panel as `chillzone.puvniverse.invalid`. If **Window** is empty, open a window you want to share or switch to **Entire Screen**. Select a thumbnail to enable **Share**. Screen sharing does not include microphone audio.
- Choose **Cancel** or press **Esc** to dismiss the confirmation. To end an active stream, use its stop control or leave Chillzone.

### Guest names and hidden hints

- Chillzone assigns a name such as **Alien xc12s5**. Your app or browser profile keeps a private device key. The server reserves your name while you’re away. Each profile has a separate name. Clearing that profile’s site data removes your key and prevents recovery of the previous name.
- In **Guest**, choose a unique hint of 6–48 characters without spaces at the beginning or end. Use the eye at the right of either field to check what you typed. Leaving the field or submitting hides the text. **Save** sets the hint. **Replace** changes it. **Clear** asks for confirmation.
- The room stores a keyed digest of the hint. You can replace a forgotten hint while you still have your profile. Keep the hint separate from passwords and share it privately.
- Under **Find an online guest**, enter the exact hint, including capitalization, and choose **Find**. Only you receive the result. If the person is sharing, **Show in Live** or **Show in Audio** takes you to the relevant page. A lookup never opens a call. A missing or offline guest gives the same response.

### Watching and listening

Watching a camera or screen leaves guest audio muted until you choose to listen. Use the speaker beneath a preview or **Unmute guest** in the expanded view. **No audio** means the guest isn’t sharing a microphone. If they stop sharing and start again, the new audio stream starts muted.

Choose **Mute all** or press **M** to silence guest voices immediately. Choose **Restore audio** or press **M** again to hear the same guests at their previous volumes. Find the button in **Audio**, beside **Hold to drag** on other Chillzone pages, or in the expanded video controls. The shortcut leaves typing in chat and search alone.

To hear just one person after muting everyone, select their name instead. These controls leave your own microphone and music unchanged.

Use the expand arrows on a preview or grid tile to open the viewer. Adjust **Size**, choose **Crop** to fill the frame or **Fit** to see the whole image. Double-click the video or press **F** to toggle full screen. The controls stay visible. **Back** returns to the previous view with your pins intact. **Stop watching** disconnects that video.

### Arranging the grid

- The grid starts centered in the available space. **Spread** gives each tile a random offset within its own area. Switch it off to return to the center.
- The frame follows the video, including portrait cameras. **Crop** fills the available tile by trimming edges. **Captions** toggles the labels.
- Drag one feed onto another to swap positions. Click a tile or use **Pin** to keep it in that position. Click it again to unpin. If you switch to a smaller layout, pins outside it move to available positions. Unpin extra feeds before switching to a layout with fewer slots than pins.
- **Previous** and **Next** appear below the grid only when there’s another page of streams. The unpinned views travel through the black holes. Old video connections close as the page changes. The smaller portals near Search show up to five page numbers. Longer lists use **Previous** and **Next** with a page count.
- **Remove** disconnects one view. **Stop grid** ends grid viewing. Switching back to universe settings or hiding the interface leaves Chillzone and stops sharing.

A room can hold 64 people. Up to six can share voice, and each published source can serve up to six viewers. A viewer can watch up to twelve separate video sources. More feeds require more bandwidth and decoding power.
