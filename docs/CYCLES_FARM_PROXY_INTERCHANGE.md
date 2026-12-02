# Cycles master, render farm, proxies, LOD and interchange

This branch adds an end-to-end hybrid Cycles master export for the full Kinetix 2D/2.5D timeline, editor-integrated proxy generation, a 3D Studio LOD command, a distributed Cycles worker/coordinator and a checksummed source-preservation package.

The distinction between a native Cycles scene and the hybrid timeline path is important:

- 3D Studio to Cycles exports supported 3D objects, materials, lights, cameras and animation to a GLB and renders that scene directly with Cycles.
- 2D/2.5D timeline to Cycles first renders each frame with the Kinetix Canvas compositor. This evaluates the actual visible/unmuted tracks, clip transforms and keyframes, masks, native transitions and editor-only effects. It sends the resulting RGBA frame sequence to Blender; Blender maps each frame onto an emission surface and renders a scene-linear OpenEXR master through Cycles.

The second path means the final Cycles master matches the Kinetix timeline frame output, rather than dropping effects/transitions. It does not reconstruct every Kinetix effect as a native Blender compositor node or make those effects editable inside Blender. They are baked into the Canvas frame before the Cycles pass. The audio is mixed from the same timeline range and muxed into the MP4 review copy; the EXR master is the image sequence.

## Full 2D/2.5D timeline Cycles master

Open Export → Frame Renderer → Cycles Hybrid Master · EXR. Choose the delivery aspect, dimensions and FPS. The renderer creates a *_frames folder beside the selected EXR name, containing:

- Timeline-PNG/ — the Canvas-composited source frames sent to Blender
- frame_000001.exr, … — Cycles-rendered OpenEXR frames
- Preview-PNG/ — display/review copies of the timeline frames
- Kinetix-Cycles-Timeline-Manifest.json — frame hashes, render settings, device and exact bridge/compatibility description
- <name>_Preview.mp4 — H.264/AAC timeline review copy added to Project Bin

The frame transfer is ordered and bounded; the renderer validates the PNG signature, EXR signature, frame range and completed frame count. It tries an exposed Cycles GPU backend (OptiX, CUDA, HIP, oneAPI or Metal) and falls back to CPU if the backend is absent or the render fails. The manifest reports whether Blender exposed a real multi-layer EXR output mode or only single-layer OpenEXR; the app does not label single-layer output as multilayer.

For a standalone Blender test using PNG frames already exported by Kinetix:

~~~powershell
blender --background --factory-startup --python integrations/blender/kinetix_cycles_timeline_render.py -- --input-dir .\Timeline-PNG --output-dir .\Cycles-Timeline --settings '{"width":1920,"height":1080,"fps":30,"samples":128,"frameCount":300}'
~~~

This test script expects sequential frame_000001.png files whose pixels already contain the Kinetix Canvas result. It is a Cycles render of the full-timeline composite, not a conversion of the full Kinetix effect graph to Blender nodes.

## Direct 3D Studio Cycles master

Use the Cycles Master EXR action inside 3D Studio for GLB-compatible 3D scene animation. It renders the 3D scene, materials, lights, camera and supported animation directly in Cycles. This is a different route from the Export dialog's full 2D/2.5D timeline route.

## Authenticated LAN Cycles render farm

The worker script integrations/blender/kinetix_render_worker.py starts a one-job-at-a-time worker. It accepts an embedded GLB, frame bounds and render settings; checks the SHA-256 digest; invokes the existing Blender Cycles renderer; validates every EXR and manifest; and serves a ZIP artifact. All endpoints require a bearer token of at least 24 characters. By default it binds only to 127.0.0.1.

On a Windows worker PC:

~~~powershell
$env:KINETIX_WORKER_TOKEN = "replace-with-a-random-secret-at-least-24-characters"
python integrations/blender/kinetix_render_worker.py --blender "C:\Program Files\Blender Foundation\Blender 5.0\blender.exe" --host 0.0.0.0 --port 8765
~~~

On the coordinator PC:

~~~powershell
python integrations/blender/kinetix_render_farm.py render --scene .\Kinetix-3D-Scene.glb --output .\Cycles-Farm-Output --worker http://192.168.1.20:8765 --worker http://192.168.1.21:8765 --token $env:KINETIX_WORKER_TOKEN --frame-start 1 --frame-end 240 --chunk-size 8 --width 1920 --height 1080 --samples 512 --fps 24
~~~

The coordinator partitions frame ranges deterministically, assigns chunks across workers, validates worker job manifests/ZIP members/frame coverage and writes Kinetix-Cycles-Farm-Manifest.json. Successful chunks remain on disk when another chunk fails. The current worker processes one active job at a time and the farm coordinator is a CLI tool; it is not yet a dockable in-app farm dashboard. Use a VPN or HTTPS reverse proxy beyond a trusted LAN because the worker does not terminate TLS. Keep Blender versions, OCIO configs and render settings aligned across workers for predictable colour output.

The 3D Studio toolbar now includes Network Farm. Enter one worker origin per line and the shared bearer token; Kinetix starts the coordinator in the desktop process, streams per-worker chunk progress, verifies the final manifest plus every EXR/PNG signature, encodes a review MP4 and adds that preview to Project Bin. The token is passed to the Blender child process through its environment rather than the process command line, and it is not stored in project preferences. Cancelling the coordinator sends authenticated DELETE requests to active worker jobs; completed/failed worker job directories are cleaned after archive transfer. The render farm currently distributes 3D Studio GLB Cycles jobs. The full 2D timeline is rendered by the local Export dialog's Canvas-to-Cycles hybrid route; distributing that route requires remote frame-upload jobs for Canvas PNG sequences and is not part of the GLB farm protocol.

## Editor-integrated video proxies

In Project Bin, use the proxy icon beside a video asset. Kinetix uses its bundled FFmpeg to create an H.264/AAC 960x540 proxy under the application's Project Renders/Proxies folder. The original source is retained. The generated proxy is linked to the original asset and existing timeline clips switch to the proxy for editing. New clips from that asset also use the linked proxy. Native master export and Cycles export resolve the original source asset before rendering, so a low-resolution proxy is not silently used as the final master. The Project Bin also has an Auto Proxy on Import checkbox. When enabled, newly imported local video files are placed into a serial proxy-generation queue; it does not reprocess assets already present when the preference is toggled or remote stock-video URLs.

This is currently an explicit per-asset Generate Proxy action; it is not yet automatic background generation on every import. Proxy invalidation/rebuild is manual when the original is replaced. The proxy path is stored with project asset metadata; relinking a moved source file remains subject to the existing media-relink support.

For CLI automation:

~~~powershell
npm run media:proxy -- --input .\footage\clip.mov --width 960 --height 540 --crf 28
~~~

## 3D Studio GLB LOD generation

Use Generate LODs beside the 3D Studio model-import controls to generate an LOD set for the current scene. The Auto LOD checkbox runs a serial background LOD queue after each newly imported model and saves the result under Videos/Kinetix 3D LODs/<model-name>-<run-id>; it exports only the imported model root, leaving the visible scene untouched. Both paths invoke Blender's Decimate modifier on copied mesh datablocks. The chosen output folder receives:

- LOD0.glb — original GLB copied byte-for-byte
- LOD1.glb, LOD2.glb, LOD3.glb — simplified mesh exports
- Kinetix-LOD-Manifest.json — source/output SHA-256 hashes, triangle counts and Blender version

The source scene and original mesh datablocks are not overwritten. The output set is ready for manual downstream selection or packaging. Automatic distance-based runtime switching and automatic per-shot selection are not in the current viewport/timeline; the UI action generates and verifies LOD files rather than silently changing scene geometry.

Standalone usage:

~~~powershell
blender --background --python integrations/blender/kinetix_generate_lods.py -- --input .\Kinetix-3D-Scene.glb --output .\Scene-LODs --ratios 0.5,0.25,0.125
~~~

## Byte-preserving Cinema 4D / OFX interchange

Create a .kixpack ZIP package with every source project and external dependency/cache explicitly listed:

~~~powershell
python integrations/blender/kinetix_interchange_package.py create --output .\scene.kixpack --asset source-project=.\shot.c4d --asset volume-cache=.\cache\smoke.vdb --asset alembic-cache=.\cache\cloth.abc --asset texture=.\textures\smoke.png --asset glb-preview=.\Kinetix-3D-Scene.glb
python integrations/blender/kinetix_interchange_package.py verify .\scene.kixpack
python integrations/blender/kinetix_interchange_package.py extract .\scene.kixpack --output .\scene-restored
~~~

Every listed file is preserved byte-for-byte and checked by SHA-256. Missing/changed archive members and path traversal are rejected. Include dependencies explicitly; a C4D project may reference textures, caches and plugins stored elsewhere.

Cinema 4D import currently records Standard/Redshift node-space inventories and supported shader identifiers, imports supported geometry/hierarchy/animation/camera/light approximations, and can request a bounded native C4D BakeTexture surface-appearance bake for materials. A baked image is a flattened surface appearance, not an editable reconstruction of the original node network. Arbitrary proprietary Redshift/third-party shader graphs, XPresso networks, vendor plugin parameters and caches cannot be recreated in Blender without a supported exporter/API and an explicitly implemented translator.

OFX plugins are a different case: a compatible plugin can run through the native OFX host when the vendor's binary/ABI/platform is supported and the user trusts/loads it. That is execution through the plug-in's own implementation, not reverse-engineering or reconstructing its proprietary nodes in Kinetix/Cycles. Unsupported AEX, OFX binaries or proprietary nodes are preserved as source assets in .kixpack; they are not claimed to be made editable cross-application.

## Target-PC GPU, denoiser and visual QA

Run on the actual Windows PC using the same Blender installation that production will use:

~~~powershell
blender --background --python integrations/blender/kinetix_cycles_hardware_qa.py -- --output .\Cycles-Hardware-QA --require-gpu
~~~

The script renders a real Cycles CPU baseline, probes Blender-exposed OPTIX/CUDA/HIP/ONEAPI/METAL backends, attempts a small GPU render, tests OptiX and OpenImageDenoise when exposed, and writes Kinetix-Cycles-Hardware-QA.json. Add --require-gpu after the Blender separator only when a GPU backend is a hard requirement; without it, a CPU-only machine still gets a successful diagnostic report. A smoke render proves only that a tiny scene can render on the selected backend. It does not prove full-resolution visual parity, sustained VRAM stability, driver reliability, monitor colour accuracy or pixel-perfect match with the native Canvas renderer; those require reviewing the actual project render on the target PC and comparing reference frames.

The hosted CI runner is CPU-only. CI can prove that the CPU pipeline and Blender integration work, but cannot certify the GPU installed in a user's desktop. If the Blender build exposes no compatible GPU/denoiser, the manifest reports CPU/no denoiser rather than inventing GPU support.

## Verified vs. platform-dependent scope

| Area | Implemented path | What must not be over-claimed |
|---|---|---|
| Full Kinetix 2D/2.5D to Cycles | Canvas composites every frame; Blender Cycles writes the EXR master; FFmpeg produces audio/video review output | Effects are baked before Cycles, not translated into a complete editable Cycles node graph |
| Direct 3D Studio to Cycles | GLB 3D scene renders natively in Cycles | Only supported exported GLB geometry/material/light/camera/animation data transfers |
| Editor video proxy | One-click Project Bin proxy generation plus opt-in Auto Proxy on Import for new local video files; existing/new timeline clips use proxy while master export resolves original | Automatic stale-proxy rebuild after source replacement remains manual |
| GLB mesh LOD | UI button and opt-in Auto LOD on Import generate LOD0–LOD3 with source/output hash and triangle verification | Runtime distance-based LOD switching is not wired into the 3D viewport |
| Network render farm | In-app Network Farm launcher/progress for authenticated workers; chunk scheduling, EXR/manifest verification, worker cancellation and cleanup | Current farm distributes GLB Cycles jobs, not Canvas-composited full-timeline frames; workers need a trusted LAN/VPN or external TLS termination |
| Cinema 4D/OFX | Node inventory, bounded C4D native texture bake, compatible OFX execution, original/dependency preservation | No universal proprietary C4D/Redshift/OFX/AEX graph reconstruction or lossless node translation |
| GPU QA | Real on-machine Cycles backend/denoiser probe and JSON report | User PC GPU, sustained workload and visual parity remain pending until the local report and output are inspected |

Do not label any hardware-specific or proprietary cross-application check complete until the actual local render/host has been run and its report inspected.
