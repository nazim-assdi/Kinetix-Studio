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

The Scene 3D Studio mesh workflow uses per-vertex `kinetixMask` weights:

- Brush/pen, blur brush, smudge brush, rectangle, pen polygon, lasso, ellipse, curve split, line half-plane and polygon-group/face-set selection.
- Backface filtering for brush and projected shape selections.
- Geometry generators: cavity/curvature, approximate ambient occlusion, topology/valence, normal/slope, noise, vertex attribute and spherical/radial or linear fields.
- UV bitmap import and vertex-color Color-ID selection.
- Black/white mask (clear/fill), invert, blur, sharpen, grow and shrink.
- Mesh masks can be previewed on the model and are used by the sculpt workflow to protect masked vertices.

## Important scope notes

- 2D procedural generators analyze raster pixels (luminance, alpha, gradients or deterministic fields). They are not true mesh curvature, ray-traced AO, tangent-space normal, or topology bakes.
- 3D AO is a geometry-derived approximation, not a ray-traced bake.
- Polygon groups/face sets operate on mesh geometry group metadata. Color-ID requires imported/baked vertex colors. Bitmap masks require UV coordinates.
- Volume/particle simulation attribute masks and native Cinema 4D field stacks are not implemented by this timeline-mask change.
- The mask engine is native Kinetix functionality. It does not imply compatibility with proprietary third-party mask formats or plug-ins.

## Verification

The engine tests cover mask setting persistence, mesh generator variants, projected line/curve splits, UV bitmap masking, color-ID masking, face sets and mask operations. GitHub Actions runs the project test, TypeScript check and production build for this branch.
