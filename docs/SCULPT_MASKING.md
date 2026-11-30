# 3D Sculpt Mask Tools

Kinetix 3D Studio now has a dedicated **Mask** mode for a selected mesh. Mask values are stored per vertex in the `kinetixMask` geometry attribute, previewed as a red vertex-colour overlay, and respected by the Inflate, Deflate, Smooth, Flatten and Grab sculpt brushes.

## Painting and selection

- **Mask Pen / Brush** paints a soft falloff mask on the mesh using BVH-assisted surface hits.
- **Erase Mask**, **Blur Brush** and **Smudge Brush** edit the existing vertex weights.
- **Rectangle**, **Ellipse**, **Lasso** and **Curve** select projected vertices from the active viewport.
- **Line / Half-plane** masks one side of a drawn screen-space line.
- **PolyGroup / Face Set / Polygon Fill** masks the clicked face or its containing geometry group when the mesh has groups.
- **Backface** skips vertices whose normals face away from the active camera during brush/shape masking.

Shape selections are vertex-based. Dense meshes give more precise selection edges; on low-poly objects, subdivide first for finer mask boundaries. Polygon groups only exist when supplied by the geometry/importer.

## Procedural and source-driven masks

- **Cavity / Curvature** use local changes in vertex normals as a geometry curvature estimate.
- **Ambient Occlusion (approx.)** combines the curvature estimate with a downward-facing normal bias. It is a fast preview heuristic, not a ray-traced AO bake.
- **Topology / Valence** selects unusual vertex connection counts.
- **Normal / Slope** selects vertices according to their normal direction relative to the local Y axis.
- **Noise / Alpha Pattern** generates a deterministic procedural pattern.
- **Attribute / Vertex Color** reads source vertex-colour luminance, falling back to the U coordinate if present.
- **Radial Field Mask** applies a spherical falloff around the mesh-local origin.
- **Bitmap / Image Mask** samples grayscale image values using mesh UV coordinates.
- **Color ID Mask** selects source vertex colours near the chosen RGB target.

Image masks require UV coordinates. Color-ID masks require source vertex colours (including imported or baked color-ID data); the mask preview temporarily preserves the source colors so the ID selection still samples the original data.

## Mask operations

- **Invert**, **Black Mask** (clear to unmasked), **White Mask** (fill/mask all vertices), and **Clear**.
- **Blur / Smooth**, **Sharpen**, **Grow** and **Shrink** operate across connected mesh vertices.

## Current scope

This is a mesh vertex-mask workflow for sculpting and mesh selection. It is not yet a full Substance Painter layer-mask stack: UV-island polygon fill, texture-layer smart generators for rust/dirt/scratches, arbitrary shader graph mask stacks, and baked texture export are not implemented. Attribute masks currently use source vertex colors or U coordinates; field masks are spherical mesh-local fields, not Cinema 4D's complete field list. Volume/particle simulation attribute masks are not available because the app does not yet include a VDB or particle-simulation mask pipeline.
