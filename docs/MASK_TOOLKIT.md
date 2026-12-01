# Kinetix Studio Mask Toolkit

This branch expands the existing 2D layer-mask system and exposes the existing mesh-vertex masking workflow more clearly.

## 2D timeline / Program Monitor masks

- Rectangle, rounded rectangle and ellipse masks.
- Interactive freehand pen/polygon, lasso and brush strokes, including additive multi-stroke paths that render and export together.
- Curve and straight-line split masks. The curve/line defines a boundary and selects one side.
- Feather and opacity controls, inverse mode, editable mask path geometry and brush size.
- Procedural raster approximations: cavity-like contrast, curvature/edge response, AO-like dark-region response, normal/slope-like vertical response, noise, source alpha, smart dirt/rust, linear and radial fields.
- Mask operations: invert, blur/smooth, sharpen, grow, shrink and clear.
- The same freehand, brush, curve and line geometry is available to the still-image AI inpaint selection.

## 3D mesh masks (Scene 3D Studio)

The Scene 3D Studio mesh workflow stores per-vertex `kinetixMask` weights:

- Brush/pen, blur brush, smudge brush, rectangle, pen polygon, lasso, ellipse, curve split, line half-plane and polygon-group/face-set selection.
- Backface filtering for brush and projected shape selections.
- Geometry generators: cavity/curvature, BVH hemisphere-ray ambient occlusion, topology/valence, normal/slope, deterministic noise, vertex attributes and spherical/radial or linear fields.
- UV bitmap import and vertex-color Color-ID selection.
- Black/white mask (clear/fill), invert, blur, sharpen, grow and shrink.
- Mesh masks are previewed on the model and are consumed by the sculpt workflow to protect masked vertices.

## Layered Field Stack and simulation masks

The Field Stack is a native Kinetix evaluator with a Cinema 4D-style ordered layer workflow:

- Field primitives: sphere, linear, box, cylinder, cone, capsule, torus, noise and source-attribute maps.
- Editable field transforms, strength, offset, contrast, falloff, noise scale, and ordered Replace/Add/Subtract/Multiply/Maximum/Minimum blending.
- Attribute sampling supports mesh normal/color/UV data, particle age/lifetime/speed, and volume density/normalized voxel coordinates.
- Apply the same stack to selected mesh vertices, live particle attributes, or a 3D voxel volume mask.
- Import/export validated `.kfield.json` Field Stack presets. The active stack is also embedded as GLB scene metadata and restored when a compatible GLB is reopened.
- Particle systems have seeded emission, age/lifetime recycling, gravity, turbulence and mask-driven velocity damping.
- Volume grids carry density and mask buffers and run a buoyant/diffusive/decaying voxel smoke preview; mask weights protect voxels from density evolution, and Field Stack can recompute those weights while it evolves.
- Simulation controls can pause/resume both particle and voxel systems. Red-tinted preview indicates higher mask weight. Deleting a system cleans up its simulation buffers and scene objects.

## Important scope notes

- 2D procedural generators operate on raster pixels (luminance, alpha, gradients or deterministic fields). They are image-based effects, not mesh topology or geometry bakes.
- 3D ambient occlusion now uses BVH hemisphere visibility samples. It is a sampled screen-independent geometric AO mask; sample count and ray distance trade quality for compute time, and convex surfaces can correctly return little occlusion.
- Polygon groups/face sets use mesh geometry group metadata. Color-ID needs imported/baked vertex colors. Bitmap masks need UV coordinates.
- The volume system is a native CPU voxel-grid smoke/density simulation with mask attributes, not a full Houdini/EmberGen pyro solver, FLIP fluid solver, or GPU ray-marched volume renderer.
- The Field Stack is a Kinetix-native, Cinema 4D-style layered field evaluator with JSON preset persistence; it does not load or save proprietary `.c4d` Field Layer assets or Cinema 4D plugin binaries.
- The mask engine is native Kinetix functionality and does not imply compatibility with proprietary third-party mask formats or plug-ins.

## Verification

The engine tests cover mask setting persistence, mesh generator variants, projected line/curve splits, UV bitmap masking, color-ID masking, face sets and mask operations. GitHub Actions runs the project test, TypeScript check and production build for this branch.
