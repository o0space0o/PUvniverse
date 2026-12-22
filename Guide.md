# PUvniverse browser guide

Choose **Guide** in the title bar for a tour of the observatory. It advances every 5.6 seconds. Use **Back**, **Pause** or **Play**, **Next** and **Exit**, or the left and right arrow keys and **Esc**. The last step restores your flight, settings and menus. You can exit early for the same result. Reduced motion starts the tour paused.

The tour moves sliders and shows where to find actions. It leaves local files, saved skies, broadcasts, messages and exports alone. The Chillzone example runs offline. If you already have an active call, the tour keeps it connected.

### Recording one step in the browser

Choose **Record 4K** on any step. The browser replays the whole 5.6-second explanation, including the sky, particle controls and demonstration. The MP4 uses 3840 × 2160 at 30 frames per second with H.264 video and no audio. The guide stays on that step, paused. Choose **Play** to resume.

The recording preview fits the 16∶9 frame into your window. **Cancel** or **Esc** stops the recording. Keep the tab visible until the export finishes. Slower graphics hardware can take longer than the clip’s playback time. The browser needs WebCodecs with 4K H.264 encoding.

The clip includes only the observatory. Live conversations, cameras, hint text and recording controls stay out of the clip. Music and Video steps can show your song and playlist titles. Check those titles before sharing.

## Finding a control

Choose a black hole by its label. The active one becomes **Return**. In the browser, smaller black holes below Search jump directly to a section. Use Tab to focus them and the left and right arrow keys to change pages. In playlists and search results, **Previous** and **Next** loop around the list. The number between them shows the current page and total. With either portal focused, Home and End jump to the first and last pages. Search works separately in each menu. For example, search for *blue* on the right, or *volume* in Chillzone. The other menu and the music player keep working while a page changes.

The browser menus have a slowly moving, colored haze. **Camera → Overlay opacity** sets the transparency of the backing. Bright star clusters automatically dim behind controls without changing the slider. Reduced motion keeps the haze still.

The browser keeps a 960 × 640 minimum workspace. Smaller windows have horizontal or vertical scrollbars as needed. On large displays the menus stay within a centered 1536 × 960 area while the sky fills the window.

## Flying and changing the scene

| Where | What to try |
| --- | --- |
| Left menu | Start or stop **Auto flight** with **F**. Pause motion with **P**. Change speed or widen the field of view from 0% (80°) to 100% (120°). Reset with **R**. The animated binary star and black hole buttons aim once. A brief reticle confirms the turn. Flight continues in the same mode. |
| Camera | Set motion speed, overlay opacity (20–80%), drag sensitivity, boost and portal motion. Zero portal motion makes page changes instant. Choose **Shortcuts** for the flight keys. |
| In space | Drag to look. Use **W A S D** or the arrow keys to travel, **E** and **Q** to climb and descend, and **Shift** to boost. **Tab** hides the interface and **F11** toggles full screen. Leave text entry first. |
| Right menu | Particle quality starts at **High**. Adjust it along with cloud density and star richness. **F12** or **Generate 4K image** saves a clean PNG. |
| Colors | Try Adaptive, Nursery, Verdant, Ember, Deep blue, Glacier or Violet. Edit the cool, pale, warm and accent colors using the wheel, brightness and six-digit hex. Region tint varies the custom colors during flight. Save keeps your choice locally. Cancel restores the starting colors. Reset returns to Adaptive. |
| Stars | Colored stars controls how many stars get extra tint. Color intensity and blue balance shape their hues. Adjust twinkle, shooting-star frequency and trail length independently. |
| Clouds | Try blue scattering with a little dark dust. Change cloud motion, fine filament contrast and how much light the dust absorbs. |
| Optics | Set exposure and bloom, flare strength, diffraction length, warm halation, grain, sharpening and vignette. |
| Universe | Region variation adjusts color changes during travel. Black hole and binary abundance apply to a new sky. In the browser, **New environment** generates a fresh one. **Save environment** stores the current seeds and object rates on this device. **Load environment** brings that sky back. |

Use **Restore defaults** within a slider menu to reset that group. The browser stores your preferences on this device.

## Transferring settings in the browser

Choose **Universe** on the right, then **Export settings**. To load a .puvsettings file, choose **Import settings**. Use compatible app versions. The browser checks the whole file before applying it.

The file carries your space, camera and electron controls, including the palette, flight speed and field of view. It excludes guest identity, hints, online activity, songs, playlists, playback and video options. **Save environment** separately keeps a particular sky on this device.

Import updates the current session. Advanced sliders save automatically. To keep a palette, choose **Save** in **Colors**. Black hole and binary rates apply to new skies.

## Music and the electron

The transport below the electron controls playback, track selection, repeat, mute, volume and seeking. If browser autoplay is blocked, click Play. Open **Electron** and choose **Sound** for sensitivity, bass and treble, **Motion** for beat response, tumble and orbital speed, or **Energy** for luminosity, stereo response and color shift.

1. Open **Music** and browse **Queue**. Use **Previous**, **Next** or the mouse wheel to loop through tracks five at a time. Choose the current track heading to return to its page. Select a track to play it. **+1** moves a track directly after the current song. Move the current song up or down, or remove it from this list.
2. Under **Manage**, name a playlist, add local MP3 or WAV recordings, shuffle or restore the six included songs. Save the list before closing. Duplicate makes an editable copy. Enter a new name before choosing Rename.
3. Choose **Saved** to reopen a saved list. **Export** creates a .puvlist file with song names, durations, order and identifiers. **Import** opens the list. Select the matching original recording to relink missing tracks.
4. Removing a song leaves its original file intact. Saving in the browser can retain the selected files in site storage. Clearing that storage removes the saved copies and lists. Playlist exports contain neither recording data nor local paths.

## Recording a music video

Open **Video**, choose a song and frame the flight. Enable **Electron** or **Big Bang** to include them. **Preview** renders up to three seconds. Export reuses that starting view. Use **Use current view** after reframing. **Export MP4** renders from the beginning of the song. The recording includes the flight and selected song. Menus, chat, shared video, microphone input and notifications stay out of it.

| Quality | Video target | About three minutes |
| --- | --- | --- |
| Low | 20 Mb/s | 454 MB |
| Medium | 40 Mb/s | 904 MB |
| High | 65 Mb/s | 1.47 GB |

All three use 3840 × 2160 at 30 frames per second with H.264 and 48 kHz AAC stereo. Watch the frame count and estimated time remaining. Actual size and speed depend on the scene, hardware and encoder. Keep the app open until it finishes. Cancel stops the job. The browser needs WebGL 2, OffscreenCanvas and WebCodecs with H.264 and AAC encoding. Long exports may require extra local storage.

## Chillzone

Open the speech bubble for public chat under your assigned guest name. Everyone in the room can read the messages. Media uses direct peer connections. Peers can see your public IP address. Some networks block direct calls. There is no media relay. Chat can still work independently.

| Portal | What it does |
| --- | --- |
| Live | Browse camera and screen shares, scroll, page or shuffle. Choose a feed to watch. Confirm the direct connection when prompted. |
| Grid | Choose **8 equal**, **4 + 6** for four larger and six smaller views together, or **12 small**. **Watch grid** connects to a page. Selecting a layout alone in an empty session starts no broadcast. |
| Audio | Listen without broadcasting, change a person's volume or mute playback. Voice can also follow the feeds you watch. |
| Share | **Join voice**, **Go live** and **Share screen** request the corresponding device or picker. Confirm each source separately. Anyone in the room can watch a public stream. |
| Chat | Adjust message spacing and participant markers. Return to the conversation while you watch. |
| Guest | See your assigned name, manage a hidden hint or find someone by their exact hint. |

### Guest names and hidden hints

- Chillzone assigns a name such as **Alien xc12s5**. Your browser profile keeps a private device key. The server reserves your name while you’re away. A different browser or Windows profile has a separate name. Clearing site data removes your key and prevents recovery of the previous profile.
- In **Guest**, choose a unique hint of 6–48 characters without spaces at the beginning or end. Use the eye at the right of either field to check what you typed. Leaving the field or submitting hides the text. **Save** sets the hint. **Replace** changes it. **Clear** asks for confirmation.
- The room stores a keyed digest of the hint. You can replace a forgotten hint while you still have your profile. Keep the hint separate from passwords and share it privately.
- Under **Find an online guest**, enter the exact hint, including capitalization, and choose **Find**. Only you receive the result. If the person is sharing, **Show in Live** or **Show in Audio** takes you to the relevant page. A lookup never opens a call. A missing or offline guest gives the same response.

### Arranging the grid

- The grid starts centered in the available sky. **Spread** gives each tile a random offset within its own area. Switch it off to return to the center.
- The frame follows the video, including portrait cameras. **Crop** fills the available tile by trimming edges. **Captions** toggles the labels.
- Drag one feed onto another to swap positions. Click a tile or use **Pin** to keep it in that position. Click it again to unpin. If you switch to a smaller layout, pins outside it move to available positions. Unpin extra feeds before switching to a layout with fewer slots than pins.
- **Previous** and **Next** below the grid loop through the available streams. The unpinned views travel through the black holes. Old video connections close as the page changes. The smaller browser portals near Search show up to five page numbers. Longer lists use **Previous** and **Next** with a page count.
- **Remove** disconnects one view. **Stop grid** ends grid viewing. Switching back to universe settings or hiding the interface leaves Chillzone and stops sharing.

A room can hold 64 people. Up to six can share voice, and each published source can serve up to six viewers. A viewer can watch up to twelve separate video sources. More feeds require more bandwidth and decoding power.
