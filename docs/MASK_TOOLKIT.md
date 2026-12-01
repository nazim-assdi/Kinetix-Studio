# Kinetix Studio Mask, Cinema 4D and Pyro Toolkit

## 2D masks

- Interactive Pen/Brush/Lasso and split-line/curve paths, additive strokes, feather/invert and morphology.
- Resolution-independent Vector Mask Graph nodes: rectangle, rounded-rectangle, ellipse, editable polygon/stroke paths, linear/radial fields and deterministic noise.
- Nodes support enable/select/add/delete, replace/union/subtract/intersect/add/multiply blending, strength, feather, rotation, center and size.
- Image-derived alpha, bitmap, cavity/curvature, luminance, normal and other pixel-sourced masks remain raster sampled at output resolution.

## 3D mesh masks

- Brush/pen, blur, smudge, rectangle, pen polygon, lasso, ellipse, curve split, line half-plane and polygon-group/face-set selection.
- Backface filtering, BVH hemisphere-ray AO, topology/valence, normal/slope, deterministic noise and source attributes.
- UV bitmap import, vertex-color Color-ID, black/white mask, invert, blur, sharpen and grow/shrink.
- Mesh masks are per-vertex weights previewed on the model and consumed by sculpt tools.

## Cinema 4D scene import and plugin host

### Open .c4d in Kinetix
- Windows desktop adds **Open .c4d Scene** in Scene 3D Studio.
- Kinetix finds the installed `c4dpy.exe` (or asks the user to locate it), then runs `integrations/cinema4d/c4dpy_export_scene.py` in a separate Cinema 4D headless process.
- The source .c4d is opened by Cinema 4D's `LoadDocument`; object/generator/plugin geometry is evaluated through Current State to Object and transferred as Kinetix polygon meshes.
- Basic material colors, UV coordinates, camera/light/Null metadata, FPS/range metadata, installed plugin inventory and evaluated FieldList grid samples are transferred.
- The imported geometry is baked into Kinetix's native scene. The original .c4d file is not modified.

### Third-party plug-ins
- c4dpy is a real headless Cinema 4D instance. Compatible plug-ins installed for that Cinema 4D version load and execute in the c4dpy host process, not in Kinetix's Electron process.
- The user sees a confirmation before a project is opened because the host can load and execute installed plug-in code. Only import projects and plug-ins that are trusted.
- Plug-ins requiring GUI/viewports, unsupported renderer contexts or incompatible Cinema 4D versions may not work headlessly. Kinetix receives evaluated geometry and baked fields, not proprietary plug-in binaries or an editable clone of plug-in settings.
- Kinetix does not independently decode proprietary .c4d internals. Cinema 4D must be installed, licensed and compatible with the source file.

### Field Stack bridge
- `kinetix_import_field_stack.py` creates supported native C4D Field objects and a native FieldList/Plain Effector from a Kinetix `.kfield.json` preset.
- `kinetix_field_bake_bridge.py` and the c4dpy scene importer sample a C4D FieldList using the Cinema 4D host evaluator and export `.kfield-bake.json` data.
- Kinetix imports those evaluated samples into mesh vertex masks or Pyro Volume masks using trilinear sampling.

### Scene conversion scope
- Current .c4d import converts evaluated polygon geometry, UVs, basic material colors and basic camera/light/Null metadata. It flattens hierarchy and approximates C4D lights as point lights and cameras as perspective cameras. It does not yet reconstruct every native C4D object class, full hierarchy semantics, animation tracks, nodes/material networks, XPresso graphs, simulation caches, render settings or proprietary renderer output.
- Procedural/generator objects that Current State to Object can evaluate are imported as baked meshes. GUI-only plug-ins, missing assets and unsupported generators appear as import warnings or errors.

## Pyro / volume simulation

- CPU reference solver: density, temperature, fuel, flame, velocity, pressure, divergence, mask; semi-Lagrangian advection, ignition/combustion, soot, buoyancy, cooling/dissipation, turbulence and pressure projection.
- GPU solver: WebGPU compute pipelines for advection/reaction, divergence, iterative Jacobi pressure solve and velocity projection. It writes a packed 3D texture payload for the current GLSL ray-marched viewport renderer.
- If WebGPU is unavailable at initialization, Kinetix uses the CPU reference solver. A runtime device loss pauses simulation instead of silently jumping to a different state.
- Simulation mask affects scalar channels and velocity. Fully masked voxels resist fuel, temperature, flame, density and source injection.
- Sparse `.kpyro` cache stores 8×8×8 bricks with density, temperature, fuel, flame, three velocity channels and mask. GPU state is synchronized back to CPU before saving a cache.

## Accuracy and scope
- The volume solver is a Kinetix Eulerian grid implementation with a GPU compute backend where WebGPU is supported. It is not a one-to-one Houdini Pyro or EmberGen replacement: production-grade sparse adaptive grids, artist-driven FLIP/combustion models, deep-volume lighting/shadowing, full pyro shading, cache interchange with OpenVDB/VDB, and the full professional parameter/model suite are not implemented.
- The current GPU solver uses a dense grid (up to the CPU cache/import safety bounds) and nearest-cell backtracing; the CPU reference uses trilinear scalar sampling. The viewport ray marcher is still a WebGL shader; the compute result is read back and uploaded to its 3D texture, so this is not a zero-copy GPU renderer.
- GPU and CPU solvers are separate implementations. A WebGPU device failure pauses that volume rather than attempting an inaccurate state migration. Exporting a cache performs an explicit GPU-to-CPU state snapshot.
- Cinema 4D plugin execution occurs only in the installed c4dpy process. Kinetix does not load C4D plugin binary formats itself.
- 2D pixel-derived masks remain raster sampled; vector procedural mask nodes are resolution-independent.
- Actual c4dpy runtime/plugin QA, multiple GPU validation and visual comparison against Houdini/EmberGen remain manual QA items.

## Validation

Automated tests cover vector graph operations, Cinema 4D Field Bake data validation/sampling, Pyro channel evolution, GPU-neutral CPU solver behavior and sparse Pyro cache round-trips. CI performs the test suite, TypeScript check and Vite production build. c4dpy and WebGPU hardware tests require the user's target machine and licensed Cinema 4D installation.
