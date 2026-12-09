# 3D Simulation and Rendering Notes

This document describes the current interactive implementations in Kinetix Editor's shared Three.js Orbit Preview. Use **+ Add Sim** in the Orbit viewport to add Cloth, PBD Soft Body, tetrahedral FEM Soft Body, SPH Liquid, or physical Hair/Fur to the same shared scene as regular 3D objects. Select a simulation to edit its parameters in **Sim Controls**. Simulations advance while Timeline playback is running and freeze while paused. The project stores the simulation type and settings, then rebuilds the runtime solver when the project scene is loaded; it does not yet store a baked simulation cache. These are practical real-time viewport systems with explicit limits, not claims of parity with dedicated offline simulation packages. The current simulation output is not yet baked into the final video export path.

## Cloth and soft body

- Cloth uses a Verlet position-based distance-constraint solver for structural, shear and bend links.
- Cloth retains its spatial-hash point self-collision pass and adds vertex-versus-triangle plus triangle-pair self-contact. Triangle pairs use closest-feature tests across all nine edge-edge combinations, as well as vertex-face features; topological one-ring neighbours are excluded so adjacent parts of the same sheet do not repel one another.
- Spring soft bodies use the same vertex-face and triangle-pair self-contact on their closed surface, alongside the signed-volume projection that resists collapse.
- The scene broad phase is a persistent median-split hierarchy over collider world AABBs. Stable scene membership refits bounds rather than rebuilding the tree; each candidate deformable triangle then queries the mesh-local cached triangle BVH. This prunes distant scene meshes before the narrow phase and supports animated transforms and changed geometry bounds.
- Cloth, spring soft body and FEM use swept particle paths against actual triangle faces plus endpoint sphere-to-triangle proximity using the configured particle radius. Triangle-pair contacts also resolve discrete edge-edge and triangle-triangle overlap using barycentric, inverse-mass-weighted corrections.
- Solid Cloth, spring Soft Body and FEM rigs are included as bilateral peer triangle colliders. Dynamic peer surfaces share contact correction according to inverse mass; each rig excludes its own descendant geometry. Hair and SPH Liquid are not yet in this CPU triangle-contact set; fluid/hair collision needs a separate scalable strategy.
- This is not a complete continuous collision or volumetric contact solver: fast edge-edge sweeps between simulation substeps, triangle-triangle CCD under rapid rotation, robust edge-edge feature friction, topology repair and signed-distance-based recovery for deeply embedded volumes remain future work. Large penetrations are corrected iteratively rather than guaranteed to be resolved in one pass.

## Tetrahedral FEM soft body

- The FEM option builds a centre-to-surface tetrahedral volume from a closed icosphere, stores each element's rest inverse and volume, and evaluates a corotational linear-elastic response with lumped vertex mass.
- Its explicit solver selects a conservative substep from the smallest rest edge and material wave-speed estimate. Simulation time is accumulated when the per-viewport-update budget of 128 substeps is reached; it does not enlarge a stable step just to catch up with a slow render frame.
- External obstacle contacts use the scene-level broad phase, per-mesh triangle BVH, swept vertex path/endpoint-radius tests and discrete triangle-pair contact against visible scene meshes. The previous expanded AABB path remains available for legacy box colliders.
- The surface boundary has vertex-versus-triangle and triangle-pair self-contact, including edge-edge closest features. Peer FEM/Cloth/Soft Body surfaces can receive bilateral inverse-mass-weighted contact corrections; this is surface contact, not tetrahedron-vs-tetrahedron volume contact.
- This is an interactive FEM foundation, not a complete offline soft-body package: implicit Newton/Krylov solving, fracture, plasticity, adaptive remeshing, triangle-edge CCD and physically calibrated material validation remain unimplemented.

## Liquid, smoke and fire volumes

- Liquid uses 3D Smoothed Particle Hydrodynamics (SPH) for density, pressure and viscosity; Marching Cubes reconstructs the liquid surface. Secondary foam/spray particles are emitted by energetic motion and boundary impacts.
- Fire and smoke use a separate bounded 3D stable-fluids grid. The solver advects velocity, density, temperature, fuel, oxygen and soot with semi-Lagrangian transport, projects velocity toward an incompressible field with a pressure solve, and applies buoyancy, vorticity confinement, oxygen-limited fuel oxidation, soot formation/oxidation and dissipative cooling. The reaction model is intentionally reduced and art-directed; it is not a detailed chemical-kinetics solver.
- The solver uploads its RGBA density/temperature/fuel field to a WebGL 3D texture. A volume-raymarch shader integrates absorption and emission through the actual 3D box instead of moving decorative point sprites.
- A separate secondary particle system emits embers, ash motes and explosion debris. Each particle is integrated independently with velocity, gravity or thermal buoyancy, drag, turbulent wind, lifetime/fade and floor bounce for burst debris.
- The timeline text presets **Fire & Flame Combustion Text** and **Smoke & Fog Morph** now seed that same 3D solver from the glyph alpha mask, then project the simulated volume back over the text for compositing. The preview cache advances in timeline time and resets/replays when the playhead is scrubbed backward.
- Timeline particle layers (sparks, snow, matrix, confetti and bokeh) use deterministic, time-evaluable particle kinematics: ballistic gravity for sparks/confetti, drag-limited drift for bokeh and velocity-driven fall for snow/matrix. Their motion is seek-safe, rather than depending on frame-history integration.
- The grid is intentionally modest (18 × 32 × 18 by default) to support a CPU fallback on ordinary desktops. The optional WebGPU compute backend uses the same bounded grid and currently reads back its fields for the WebGL volume renderer. This is a real-time reduced-grid pyro model, not a validated combustion-chemistry model or an offline production solver.

## 3D text animation geometry

- The 3D & Perspective text animator family is rendered with Three.js `TextGeometry` meshes in an offscreen WebGL scene, then composited into the timeline layer. If WebGL or the local font asset is unavailable, the Canvas renderer remains as a fallback.
- Cube Rotate builds six extruded text faces on a rotating cube; Cylinder Wrap places individual extruded glyph meshes around a true cylinder; Sphere Orbit rotates extruded text around a 3D sphere; Camera Fly-through moves a perspective camera through the extruded text volume.
- Other 3D presets use bevelled/extruded meshes, physical material variants, isometric camera orientation, per-glyph shatter/fold/helix/ribbon/parallax transforms, and a Bokeh depth-of-field pass for focus-pull styling.
- The offscreen preview loads the bundled Helvetiker typeface and caches geometry per clip. If a requested script contains glyphs absent from that Latin vector font (for example Bangla or Arabic), the renderer draws the selected/system font into a texture on a depth-bearing 3D mesh panel or curved cylinder surface; cube, orbit and camera animation remain 3D, but those fallback glyphs are not individually vector-extruded. It is a real-time mesh preview, not a full typography system with arbitrary vector-font import, physically scanned material libraries, per-pixel motion vectors or a general 3D scene authoring/export pipeline.

## GPU fluid compute

- On browsers/Electron builds exposing WebGPU, Fire/Smoke/Explosion can initialise a WGSL compute backend. The GPU dispatches 3D advection/reaction, viscosity and scalar diffusion, divergence, iterative Jacobi pressure projection, velocity projection and vorticity-confinement passes across the volume grid.
- Computed velocity, density, temperature and fuel are read back to the CPU and uploaded into the current WebGL 3D texture for ray-marched display. This bridge keeps the existing WebGL viewport compatible; it is not a zero-copy WebGPU volume renderer.
- When WebGPU is absent, permission is denied, shader compilation fails or the device is lost, the emitter automatically continues with the CPU stable-fluids solver. The backend label in the emitter inspector reports which path is currently active.
- The compute backend improves parallel throughput, but the solver remains a reduced-grid real-time pyro model. It does not implement validated detailed combustion chemistry, adaptive sparse volumes, multi-phase soot/ash chemistry, obstacle-coupled triangle collisions, multi-emitter pressure coupling, offline baking/retiming or production simulation caching. Grid resolution remains intentionally bounded for ordinary desktop GPUs and fallback CPUs.

## Hair and fur

- The procedural scalp emits individually simulated guide strands with pinned roots, spring/bend links and deterministic placement.
- Comb direction, clumping and curl/wave forces are adjustable in the simulation inspector.
- Strands are drawn as dynamic tapered ribbon cards rather than thin line primitives.
- This is not yet an artist-facing guide curve editor, scalp paint/comb brush, strand interpolation system or production hair-card export pipeline.

## Path tracing

- The optional path tracer uses WebGPU and progressive multi-bounce sampling.
- Standard/Physical materials are used directly. Other mesh materials are temporarily mapped to approximate MeshStandardMaterial proxies for tracing, and their original materials are restored when the mode exits or fails.
- Line and point renderables are not converted and remain excluded from the path-traced view.
- If WebGPU initialization is not supported or fails, the app leaves/restores the real-time WebGL viewport.

## Motion blur

- Playback shutter blur can accumulate 4 or 8 complete 3D scene samples over a configurable shutter interval.
- Eight samples are smoother but consume more frame time and render-target memory.
- This remains temporal supersampling; it is not a per-pixel velocity/depth-buffer motion-vector pass.
