# 3D Simulation and Rendering Notes

This document describes the current interactive implementations in Kinetix Editor's 3D Studio. They are practical viewport systems with explicit limits, not claims of parity with dedicated offline simulation packages.

## Cloth and soft body

- Cloth uses a Verlet position-based distance-constraint solver for structural, shear and bend links.
- Cloth uses a spatial-hash point self-collision pass to reduce vertex interpenetration.
- Deformable soft-body meshes add a closed-surface signed-volume projection to resist collapse while retaining spring constraints.
- Both solvers resolve contacts against the floor and visible scene mesh world-space axis-aligned bounds. These are broad-phase obstacle approximations, not exact triangle collision or continuous collision detection.
- Neither implementation is a tetrahedral FEM solver.

## Liquid, smoke and fire volumes

- Liquid uses 3D Smoothed Particle Hydrodynamics (SPH) for density, pressure and viscosity; Marching Cubes reconstructs the liquid surface. Secondary foam/spray particles are emitted by energetic motion and boundary impacts.
- Fire and smoke use a separate bounded 3D stable-fluids grid. The solver advects velocity, density, temperature and fuel with semi-Lagrangian transport, projects velocity toward an incompressible field with a pressure solve, and applies buoyancy, vorticity confinement, fuel combustion and dissipative cooling.
- The solver uploads its RGBA density/temperature/fuel field to a WebGL 3D texture. A volume-raymarch shader integrates absorption and emission through the actual 3D box instead of moving decorative point sprites.
- A separate secondary particle system emits embers, ash motes and explosion debris. Each particle is integrated independently with velocity, gravity or thermal buoyancy, drag, turbulent wind, lifetime/fade and floor bounce for burst debris.
- The timeline text presets **Fire & Flame Combustion Text** and **Smoke & Fog Morph** now seed that same 3D solver from the glyph alpha mask, then project the simulated volume back over the text for compositing. The preview cache advances in timeline time and resets/replays when the playhead is scrubbed backward.
- Timeline particle layers (sparks, snow, matrix, confetti and bokeh) use deterministic, time-evaluable particle kinematics: ballistic gravity for sparks/confetti, drag-limited drift for bokeh and velocity-driven fall for snow/matrix. Their motion is seek-safe, rather than depending on frame-history integration.
- The grid is intentionally modest (18 × 32 × 18 by default) for interactive CPU use on ordinary desktops. It is a real-time reduced-grid fluid simulation, not a validated combustion-chemistry model or an offline production pyro solver. It does not yet provide obstacle-coupled triangle collision, adaptive grids, multi-emitter mixing, simulation baking/retiming or physically calibrated temperature units.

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
