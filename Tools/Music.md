# Preparing a music pack

From the repository root, use Node.js 22.2 or newer. Choose a folder named after the pack, a new GitHub release tag beginning with `music-` and a fresh output directory.

```powershell
node "Tools/Prepare music.mjs" "C:\Music\25.12.26" music-2026.12.25 "Build\December pack" --autoplay "First light.mp3"
```

Only regular MP3 files directly inside the folder are included. Keep private recordings outside it. The tool skips links and every subfolder, including Records. It accepts up to 31 MPEG-1 Layer III recordings per pack, 64 MiB per track and 256 MiB per ZIP.

- Use `--autoplay on` for the whole pack, `--autoplay off` for none, or repeat `--autoplay "Song name.mp3"` for individual tracks. New tracks default to download only. An unchanged recording in a replacement pack keeps its station choice unless you override it.
- Use `--adult` for adult content. Adult packs cannot autoplay. A replacement keeps the existing adult designation.
- The base catalog is `Shared/Albums.json`. To stage another pack, pass `--catalog "Build\December pack\Albums.json"` and choose another fresh output directory. Matching folder names replace an album in that output catalog.

The tool writes a ZIP with uncompressed entries and a validated `Albums.json`. Existing outputs are protected. The catalog records exact byte offsets, SHA-256 digests and 256 KiB range hashes for streaming. The tool leaves source files unchanged and publishes nothing.

Review the output before release. Upload the ZIP under its exact filename to the indicated GitHub release first. Once the asset is available, replace `Shared/Albums.json` on the main branch with the staged catalog. The app can then discover the release.
