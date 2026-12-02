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

## On-device QA and evidence export

Open **Scene 3D Studio** in the installed Kinetix desktop build. Run these tests on the same PC and GPU/driver that will be used for production:

1. **GPU Visual QA** performs a real WebGPU compute dispatch, pressure step and CPU readback against the current adapter. If WebGPU is unavailable, the report records that failure but still attempts the CPU sparse Pyro and MAC/APIC paths.
2. The test also runs three sparse-brick CPU Pyro steps and three staggered MAC/APIC FLIP steps, verifies finite simulation buffers and creates side-by-side WebGPU, sparse-atlas and MAC/APIC raymarch previews in the viewport.
3. Inspect the three previews for missing/black volumes, flicker, holes, unexpected orientation or device loss. The WebGPU display is a readback-to-WebGL preview, not zero-copy WebGPU rendering.
4. **Test C4D + Bake** starts the installed `c4dpy` host after a warning/consent prompt. It creates a temporary cube, evaluates it to polygons, creates a standard material and UVW texture tag, runs the native `InitBakeTexture` / `BakeTexture` operation, validates the returned PNG signature and reports the installed host version, plugin inventory, polygon count and bake size. A successful host launch without a successful material bake is a failed QA result.
5. **Open .c4d Scene** runs the real project importer against a user-selected project. The resulting QA report records source file name, mesh/vertex/hierarchy counts, animation tracks, FieldLists, node graph inventory, native-baked material assets/assignments and importer warnings. Inspect the imported scene visually; a temporary cube test alone does not certify a real project.

Use **Export QA Report + PNG** to save `Kinetix-Runtime-QA-Report.json` and a screenshot of the current 3D viewport. Run the GPU test, C4D runtime+bake test, and open a representative real `.c4d` project before exporting the final report. The JSON distinguishes passed, failed and not-yet-run tests.

CI validates Python syntax, the OpenVDB cache codec, engine tests, TypeScript and the production bundle. It cannot execute a licensed local Cinema 4D runtime or inspect your GPU's actual rendered output. Do not mark the hardware/runtime QA as passed until the tests have been run locally and the exported screenshot has been visually inspected.
