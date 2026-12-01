# Pyro, OpenVDB and Cinema 4D bridge

## Pyro solvers and rendering

Scene 3D Studio has two solver paths:

- **Eulerian** uses the existing dense WebGPU compute solver when an adapter is available. If WebGPU is unavailable or fails, Kinetix switches to a **sparse brick-backed CPU Eulerian solver**.
- **FLIP / APIC** uses a CPU particle transfer solver with staggered U/V/W face-velocity arrays, a cell pressure projection, per-particle affine velocity matrices, PIC/FLIP blending and combustion scalar transfer.

### Sparse CPU Eulerian mode

The CPU fallback stores density, temperature, fuel, flame, velocity, pressure, divergence, active state and masks in lazily allocated 3D bricks. Simulation visits allocated bricks and a one-brick halo for advection, combustion, buoyancy, divergence and pressure projection. The sparse raymarcher packs active bricks into a 3D texture atlas and resolves voxels through a 3D page table, so the viewport does not build a dense 3D texture in this mode.

The sparse CPU path retains two dense compatibility buffers for the volume Field Stack: density and mask. The other solver channels remain brick-backed. Cache save/export currently materializes a dense cache payload from the sparse state at the file boundary; it does not convert the live simulation into a dense solver.

Field Stack and Cinema 4D field-bake masks can activate bricks that were previously empty. The default source region remains addressable after an empty cache is loaded.

### MAC/APIC FLIP mode

The CPU FLIP path now uses staggered MAC face grids for U/V/W, particle-to-grid affine velocity transfer, pressure projection on cells, PIC/FLIP velocity blending and grid-to-particle updates. The current implementation is a bounded CPU/reference implementation, not a production-validated Houdini/FLIP solver. It does not yet include robust moving solid boundaries, full free-surface treatment, adaptive particle reseeding, high-resolution parallel execution, or all production stability controls. Test it at the intended resolution on the target machine.

### Shading

The raymarcher exposes smoke/fire colour, density/heat, scattering, ambient, emission, anisotropy and raymarch step controls, with density-gradient lighting and short self-shadow approximation. This is not deep multiple-scattering volume rendering.

## OpenVDB interchange

The desktop **Import OpenVDB** and **Export OpenVDB** buttons call the OpenVDB bridge script at `integrations/openvdb/kinetix_openvdb_bridge.py`.

A separate Python 3 runtime with an OpenVDB Python module exposing pyopenvdb is required. Set `OPENVDB_PYTHON_PATH` to the Python executable that can import that module. The bridge is shipped as a script; the OpenVDB library itself is not silently bundled.

Export writes scalar grids named density, temperature, fuel, flame and mask, plus a vector grid named velocity. Import looks for density/smoke/fog, optional scalar channels and velocity/vel/v. It resamples the active density bounds into the Kinetix cache limit of at most 64 voxels per axis. OpenVDB import/export is a cache interchange boundary; the live sparse CPU solver does not operate directly on OpenVDB tree nodes.

Run the bridge codec test without an OpenVDB dependency:

~~~bash
python integrations/openvdb/kinetix_openvdb_bridge.py --self-test
python -m py_compile integrations/openvdb/kinetix_openvdb_bridge.py
~~~

## Cinema 4D scene and material import

Kinetix uses the installed Cinema 4D `c4dpy` host process. Set `C4DPY_PATH` or choose the executable when prompted. The `.c4d` source project is read-only; plugins installed in that Cinema 4D host may execute, so the app asks for confirmation before starting the host.

The bridge exports evaluated polygon geometry with UVs, object IDs/parent IDs/local transforms, sampled object-transform animation, common material values, camera/light approximations, render output metadata, FieldList samples and an inventory of loaded plugins.

For materials, the host bridge now:
- Reads common standard-material channel values and shader inventory.
- Inspects standard and Redshift node spaces when present, recording node IDs/paths and graph counts for diagnostics and source provenance.
- Attempts a bounded 256×256 native Cinema 4D `BakeTexture` surface-appearance bake for materials attached to texture tags, transferring the PNG as a scene-level texture asset. The texture is applied to imported meshes using the exported UVs.
- Bounds the number and payload size of baked textures so large scenes cannot grow without limit.

A successful texture bake preserves the evaluated appearance as a bitmap, **not** the editable original node network. The graph inventory is descriptive metadata only: it does not serialize node parameters/connections as a Kinetix graph or provide native execution of Redshift/Octane/third-party shader plugins. Bake support depends on the installed Cinema 4D renderer, UVW/projection setup, plugins and host version.

The importer does **not** rebuild arbitrary Cinema 4D node-material graphs, XPresso graphs, dynamics/pyro caches, renderer-specific settings, all constraints, or every object/plugin type losslessly. Render settings are metadata; they do not reproduce the original renderer's pipeline. Plugin discovery is not proof that every plugin was executed or imported correctly.

## On-device QA

- **GPU Visual QA** dispatches the actual WebGPU compute/pressure step on the current adapter, reads its result back and displays it in the 3D viewport. Inspect the result on the target GPU. The readback preview is not zero-copy WebGPU rendering.
- **Test C4D Runtime** starts the installed `c4dpy` host after a warning/consent prompt, creates a temporary cube, runs Current State to Object, and reports host version, discovered plugin count and resulting polygon count. It does not run every plugin or certify every project.

These diagnostic buttons must be run on the target machine to obtain hardware/runtime evidence. CI validates Python syntax, the OpenVDB cache codec, engine tests, TypeScript and the production bundle; it cannot substitute for testing a locally licensed Cinema 4D installation or the user's actual GPU/driver.
