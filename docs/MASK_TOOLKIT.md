# Kinetix Studio Mask and Field Toolkit

## 2D timeline / Program Monitor masks

- Rectangle, rounded rectangle and ellipse masks.
- Interactive freehand pen/polygon, lasso and brush strokes, including additive multi-stroke paths.
- Curve and straight-line split masks, feather/opacity, inverse mode and editable path geometry.
- Resolution-independent Vector Mask Graph nodes: rectangle, rounded rectangle, ellipse, polygon, vector stroke, linear/radial fields and deterministic noise. Nodes support replace, union, subtract, intersect, add and multiply operations, per-node strength, rotation, scale and feather.
- The vector graph is the source representation; the compositor samples it at final output resolution. Image-derived cavity, curvature, AO-like luminance, normal/slope and alpha maps remain raster/source-image analyses because their values come from image pixels.
- Raster morphology and image-derived masks: blur/smooth, sharpen, grow/shrink, smart dirt/rust, source alpha and deterministic noise.
- The same freehand and split-mask geometry is available to still-image AI inpaint selection.

## 3D mesh masks (Scene 3D Studio)

- Brush/pen, blur brush, smudge, rectangle, pen polygon, lasso, ellipse, curve split, line half-plane and polygon-group/face-set selection.
- Backface filtering, BVH hemisphere-ray AO, topology/valence, normal/slope, deterministic noise and source attributes.
- UV bitmap import and vertex-color Color-ID selection.
- Black/white mask, invert, blur, sharpen, grow and shrink.
- Mesh masks are per-vertex weights previewed on the model and consumed by the sculpt workflow.

## Cinema 4D Field Stack bridge

Kinetix stores its editable field graph in .kfield.json. The optional integrations/cinema4d scripts run inside Cinema 4D Script Manager:

- kinetix_import_field_stack.py creates native Cinema 4D Field objects and a native FieldList/Plain Effector for supported Kinetix primitives (sphere, linear, box, cylinder, cone, capsule and torus, when the installed C4D version exposes those object IDs). Blend modes map to the closest native Field Layer modes.
- kinetix_field_bake_bridge.py samples a selected C4D object's native FieldList with FieldList.SampleListSimple and exports .kfield-bake.json. Because sampling is done by the C4D host, installed third-party Field Layer plug-ins can contribute their evaluated output; Kinetix receives the baked field values, not their executable plug-in code.
- Kinetix's Field Stack panel imports that bake to mesh vertex weights or volume mask voxels using trilinear sampling.

This is a host-side interoperability bridge, not a standalone .c4d parser. A .c4d document must be opened in Cinema 4D and the bridge script executed there. Unsupported native field-layer remappers/groups are transferred by baking their evaluated output. Plugin binaries remain loaded and executed by Cinema 4D; they are not loaded into Kinetix's process.

## Field Stack, particles and pyro volume

- Kinetix Field Stack primitives, transforms, strength, offset, contrast, falloff, source attributes and ordered replace/add/subtract/multiply/min/max blending.
- Particle fields drive age/lifetime/speed attributes and mask-dependent velocity influence.
- Volume fields write voxel mask weights used by the smoke/fire solver.
- The volume solver uses CPU Eulerian grid buffers for density, temperature, fuel, flame, velocity, pressure and divergence. It performs semi-Lagrangian backtracing, fuel ignition/soot production, buoyancy, cooling/dissipation and iterative pressure projection. Mask influence damps transport and velocity changes.
- The viewport uploads the pyro channels into a 3D texture and draws a GLSL 3D ray-marched volume on the GPU; per-voxel cube geometry is no longer used for the volume preview.
- The simulation grid is capped at 64 samples per axis. Runtime cost rises with grid volume and pressure iterations.

## Accuracy and scope

- The smoke/fire solver is a native Kinetix CPU-grid fluid approximation with GPU volume rendering. It is more capable than the earlier buoyant voxel-smoke preview, but it is not a one-to-one Houdini Pyro, EmberGen, FLIP or sparse OpenVDB solver. Production-grade adaptive sparse grids, cache interoperability and the full suite of professional pyro controls are not implemented.
- GPU ray marching is the viewport renderer; the simulation step itself remains CPU-based. It is not a GPU compute solver.
- Kinetix can create supported native C4D field objects through the bridge and import evaluated third-party field output as a bake. It does not decode arbitrary .c4d files outside Cinema 4D or execute third-party C4D plugin binaries in Kinetix.
- Native C4D Field remap layers and plugin-defined layers that have no direct Kinetix equivalent need to be baked by Cinema 4D. The bake is an evaluated field surface/grid, not an editable reconstruction of the proprietary plugin.
- Vector graphs provide resolution-independent authoring for procedural shapes and fields, but image-derived cavity/curvature/AO/normal/alpha operations still depend on source pixels and are raster sampled at render time.
- Polygon groups/face sets need mesh group metadata. Color-ID needs vertex colors. Bitmap masks need UV coordinates.

## Verification

Engine tests cover vector graph operations, C4D Field Bake parsing/sampling, pyro scalar channels and raymarch texture packing, in addition to the existing 2D/3D mask and Field Stack tests. CI runs the repository test suite, TypeScript check and Vite production build. Actual Cinema 4D runtime validation and multi-GPU visual validation remain manual QA items.
