# Cycles, render farm, proxy/LOD and interchange workflow

This branch adds executable building blocks for distributed Cycles rendering and non-destructive asset preparation. It does **not** turn the existing Kinetix 2D editor timeline into a Cycles renderer. The current in-app Cycles button still exports the 3D Studio scene to an embedded GLB; Kinetix timeline clips, masks, editor effects and transitions are not yet translated into Blender/Cycles nodes.

## What is now executable

### Authenticated LAN Cycles workers

The worker script, integrations/blender/kinetix_render_worker.py, starts a one-job-at-a-time worker. It accepts an embedded GLB, a bounded frame range and render settings; checks the SHA-256 digest; starts the existing Blender Cycles renderer; validates every EXR signature and the manifest; and serves a ZIP of the result. All endpoints require a bearer token of at least 24 characters. The worker binds to 127.0.0.1 by default.

On a Windows worker PC, set a shared random token and start Blender:

~~~powershell
$env:KINETIX_WORKER_TOKEN = "replace-with-a-random-secret-at-least-24-characters"
python integrations/blender/kinetix_render_worker.py --blender "C:\Program Files\Blender Foundation\Blender 5.0\blender.exe" --host 0.0.0.0 --port 8765
~~~

On the coordinator PC, dispatch a scene across workers on a trusted private LAN:

~~~powershell
python integrations/blender/kinetix_render_farm.py render --scene .\Kinetix-3D-Scene.glb --output .\Cycles-Farm-Output --worker http://192.168.1.20:8765 --worker http://192.168.1.21:8765 --token $env:KINETIX_WORKER_TOKEN --frame-start 1 --frame-end 240 --chunk-size 8 --width 1920 --height 1080 --samples 512 --fps 24
~~~

Workers process disjoint chunks and report Blender/device/denoiser metadata. The coordinator checks chunk manifests, frame bounds, ZIP member paths, PNG/EXR signatures and complete frame coverage before writing Kinetix-Cycles-Farm-Manifest.json. A failed chunk leaves validated output from successful chunks in place. The coordinator currently schedules one active job per worker; a worker needs Blender and the adjacent kinetix_cycles_render.py.

Use a VPN or an HTTPS reverse proxy for traffic outside a trusted private LAN; this worker does not terminate TLS. Use the same Blender version, compatible device backends and the same OCIO configuration on all workers when consistent colour output matters. The farm renders the **3D Studio GLB animation**, not the full 2D editor timeline.

### Video proxies

The bundled-FFmpeg command creates a lower-resolution H.264/AAC MP4 beside the original, preserving the source file:

~~~powershell
npm run media:proxy -- --input .\footage\clip.mov --width 960 --height 540 --crf 28
~~~

Use --output .\proxies\clip-proxy.mp4 to choose a destination and --overwrite to replace an existing proxy. The command is non-destructive. Automatic background proxy creation, relinking and timeline playback switching still need to be wired into the editor UI.

### GLB geometry LOD sets

Run the Blender LOD generator against a binary GLB:

~~~powershell
blender --background --python integrations/blender/kinetix_generate_lods.py -- --input .\Kinetix-3D-Scene.glb --output .\Scene-LODs --ratios 0.5,0.25,0.125
~~~

LOD0.glb is copied byte-for-byte. The other GLBs use Blender's Decimate modifier on temporary mesh datablocks and include a checksummed manifest with triangle counts. These files are separate LOD assets; distance-based runtime switching and per-shot automatic LOD selection are not yet integrated.

### Byte-preserving source/interchange package

A .kixpack ZIP package stores original source projects and explicitly selected dependency/cache files with per-file SHA-256 hashes:

~~~powershell
python integrations/blender/kinetix_interchange_package.py create --output .\scene.kixpack --asset source-project=.\shot.c4d --asset volume-cache=.\cache\smoke.vdb --asset alembic-cache=.\cache\cloth.abc --asset glb-preview=.\Kinetix-3D-Scene.glb
python integrations/blender/kinetix_interchange_package.py verify .\scene.kixpack
python integrations/blender/kinetix_interchange_package.py extract .\scene.kixpack --output .\scene-restored
~~~

This preserves the added files byte-for-byte and detects missing/modified archive members. Every referenced texture, simulation cache, plugin bundle and other external dependency must be explicitly added. It does not convert a proprietary Cinema 4D, OFX or AEX node graph into an equivalent editable Blender/Kinetix graph. It is a safe source-preservation package, not lossless cross-application translation.

### Target-PC Cycles GPU and denoiser QA

Run this on the actual Windows PC with the Blender installation that will be used for production:

~~~powershell
blender --background --python integrations/blender/kinetix_cycles_hardware_qa.py -- --output .\Cycles-Hardware-QA --require-gpu
~~~

The script runs a real Cycles CPU baseline, probes exposed OPTIX/CUDA/HIP/ONEAPI/METAL devices, renders a small GPU test where available and tests OptiX denoising when Blender exposes it. It writes Kinetix-Cycles-Hardware-QA.json. Without --require-gpu, CPU-only systems still produce a useful report. A successful smoke render confirms that the selected backend can execute; it does **not** prove final-frame visual parity, long-session stability or colour-chart accuracy. Those require inspecting actual project renders on the target monitor/GPU.

CI remains CPU-only because hosted runners do not guarantee a supported desktop GPU. OIDN/OptiX availability is detected from the Blender build at runtime and is never assumed.

## Remaining engineering work (not claimed complete)

| Area | Current state | Still required for full completion |
|---|---|---|
| Kinetix 2D timeline in Cycles | Existing Canvas/FFmpeg timeline renderer is separate; 3D Studio Cycles GLB route is separate | Export every visible timeline track, nested comp, clip transform, mask/matte, keyframe, blend mode, transition and effect; translate supported operations into Blender compositor/shader nodes; define an explicit bake/fallback path for unsupported effects; frame-accurate audio/video tests |
| Editor-only effects/transitions | They render in Kinetix's existing timeline renderer, not Cycles | Per-effect Cycles node implementation and pixel-difference regression fixtures for the complete native effect catalogue |
| Particles and volumes | Sparse Pyro/OpenVDB/MAC/APIC paths exist in Kinetix, but GLB is not a lossless carrier for all solver state | Native USD/Alembic/VDB cache interchange, particle attributes/velocity/IDs, topology/time-sampling, units and colour-space round-trip tests |
| Cinema 4D / OFX proprietary nodes | Source files/node inventories and selected material bake support exist | Vendor-hosted export APIs, compatible shader/effect translators and a supported host ABI; opaque .c4d/plugin preservation is not node reconstruction |
| Proxy/LOD UI | Video proxy and GLB LOD generation commands exist | Background generation, asset database links, editor relinking, cache invalidation, playback switching and distance-based runtime LOD selection |
| Render farm UI | Authenticated worker and command-line coordinator can distribute frame chunks | In-app worker discovery/credential UI, TLS deployment, retries/monitoring, queue persistence, heterogeneous-device policy and cross-machine stress testing |
| Target hardware | CPU CI and an on-device Cycles QA script are provided | Run the QA script on the user's GPU; inspect full-resolution test charts, denoiser output, VRAM stability and visual parity |

Do not mark these remaining items complete until their implementations and tests exist.
