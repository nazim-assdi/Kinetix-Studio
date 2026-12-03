# 3D Simulation and Rendering Notes

This document describes the current interactive implementations in Kinetix Editor's 3D Studio. They are practical viewport systems with explicit limits, not claims of parity with dedicated offline simulation packages.

## Cloth and soft body

- Cloth uses a Verlet position-based distance-constraint solver for structural, shear and bend links.
- Cloth uses a spatial-hash point self-collision pass to reduce vertex interpenetration.
- Deformable soft-body meshes add a closed-surface signed-volume projection to resist collapse while retaining spring constraints.
- Both solvers resolve contacts against the floor and visible scene mesh world-space axis-aligned bounds. These are broad-phase obstacle approximations, not exact triangle collision or continuous collision detection.
- Neither implementation is a tetrahedral FEM solver.

## Fluid

- SPH computes density, pressure and viscosity with a spatial hash.
- Marching Cubes reconstructs the visible liquid surface.
- A bounded secondary particle pool emits short-lived foam/spray particles following energetic motion and boundary impacts.
- External scene meshes are treated as expanded world-space AABB obstacles. Arbitrary triangle-level fluid coupling, foam advection/shading, meshing caches and production bake/retime workflows remain out of scope.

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
