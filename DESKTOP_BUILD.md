# Kinetix Studio Desktop (Windows)

Kinetix Studio can be packaged as a Windows x64 desktop application using Electron and an NSIS installer.

## Build the installer

Requirements:
- Windows 10 or 11 x64
- Node.js 22 or newer
- npm

Run:

```powershell
npm install
npm test
npm run lint
npm run dist:win
```

The installer is written to `release/Kinetix-Studio-Setup-1.0.0-x64.exe`.

## Run the desktop app in development

```powershell
npm install
npm run desktop:dev
```

## Gemini AI configuration

Open the **AI** tab and enter your Google AI Studio Gemini API key in the **Gemini API Key** field. The key is kept in the current browser session and sent only with your AI requests; it is not added to projects or stored in the app database.

You may instead configure a server-wide default key in the server environment:

```env
GEMINI_API_KEY=your_gemini_api_key
```

A server-wide key takes precedence over a user's session key. For a managed deployment that requires a shared access key, also set:

```env
KINETIX_AI_ACCESS_KEY=your_long_random_access_key
```

Never commit real API keys or access keys to Git.

The app runs its Express API on a loopback-only port (127.0.0.1:49327) and loads the packaged Vite build from the app's resources directory. No externally reachable server port is opened by the desktop shell.

## Offline editing and media

The installed desktop editor is offline-first for its core workflows. After installation and importing/copying the media to the device, these tasks do not require an Internet connection:

- Project editing, timeline operations, autosave and local project-library storage (IndexedDB/local storage).
- Video playback and frame seeking through Electron's bundled Chromium decoder using local file/blob media.
- Canvas-based effects, compositing, masks, keyframes, titles and local OpenFX plug-ins.
- Audio preview/mixing through local Web Audio sources and offline export mixing.
- Local proxy generation, H.264/AAC export, ProRes/DNxHR masters and FFV1 output through the bundled FFmpeg executable.

The Electron renderer has an offline network guard: HTTP, HTTPS and WebSocket requests to non-loopback hosts are blocked. App-local requests to 127.0.0.1/localhost and local file, blob and data media remain allowed. This prevents core editor UI/media from depending on remote CDNs, hosted fonts or remote media services.

**Online-only exception:** Gemini AI editing, transcription/caption generation and AI graphic generation call Google's service from the local Node server when the user invokes those AI features. Those optional AI features require Internet and a valid API key; they are not required for editing, playback, effects, audio or export.

**Decoder status:** Offline playback currently uses Electron's bundled Chromium media decoder, not a completed native libav decoder. Chromium being the decoder does not itself require Internet; the media source is local. A separate native-decoder migration is still future engineering work.

The Windows packaging workflow downloads its sample QA footage at build time; that build-time preparation is not a runtime Internet dependency.

## Bundled QA sample footage

`npm run dist:win` downloads and validates two redistributable QA sources before packaging:

- Big Buck Bunny: Blender Foundation open-movie sample clip, CC BY 3.0.
- Orion360: Finwe Ltd. 1920x960 (2:1) equirectangular calibration video, CC BY-ND 4.0, distributed unchanged.

The Windows installer stores these files and their ATTRIBUTION.md under `resources/qa-media/`. Their SHA-256 checksums are recorded in `manifest.json`. The downloaded media folder is ignored by Git and is not committed to the source repository.
