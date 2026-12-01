
# Pyro, OpenVDB and Cinema 4D bridge

## Pyro solver and shading

Scene 3D Studio exposes two selectable volume solvers:

- **Eulerian Dense Grid** uses the existing dense-grid CPU reference solver or the WebGPU compute path when available.
- **CPU FLIP / PIC Hybrid** transfers bounded particles to a cell-centred velocity grid, projects pressure with Jacobi iterations, and blends PIC velocity with the FLIP velocity delta. The particle budget defaults to 2,048 and is adjustable in the UI.

The controls panel exposes buoyancy, smoke weight, cooling, dissipation, burn rate, ignition threshold, heat/soot yield, velocity damping, vorticity, pressure iterations, source rate, mask influence and FLIP/PIC blend.

The raymarcher adds smoke tint, a hot-fire colour ramp, density-gradient lighting, short self-shadow sampling, scattering, ambient light, anisotropy and emission controls. These are artist controls over a compact renderer, not a deep multiple-scattering volume renderer.

The FLIP solver is an experimental bounded CPU hybrid. It is not a production staggered-MAC FLIP implementation, APIC, an adaptive sparse solver, or a full fluid/combustion package. Its grid is dense. It deliberately seeds particles from an existing volume cache when switching solvers so a loaded smoke/fire state is not replaced by a fresh burner.

## OpenVDB interchange

The desktop **Import OpenVDB** and **Export OpenVDB** buttons call the OpenVDB bridge script at integrations/openvdb/kinetix_openvdb_bridge.py.

A separate Python 3 runtime with an OpenVDB Python module exposing pyopenvdb is required. Set OPENVDB_PYTHON_PATH to the Python executable that can import that module. The bridge is shipped as a script; the OpenVDB library itself is not silently bundled.

Export writes scalar grids named density, temperature, fuel, flame, and mask, plus a vector grid named velocity. Import looks for density/smoke/fog, optional scalar channels, and velocity/vel/v. It resamples the active density bounds into the current Kinetix cache limit of at most 64 voxels per axis. This is a sparse OpenVDB cache interchange path; the live Kinetix solver remains dense-grid based.

Run the bridge codec test without an OpenVDB dependency:

~~~bash
python integrations/openvdb/kinetix_openvdb_bridge.py --self-test
python -m py_compile integrations/openvdb/kinetix_openvdb_bridge.py
~~~

## Cinema 4D scene import

Kinetix uses the installed Cinema 4D c4dpy host process. Set C4DPY_PATH or choose the executable when prompted. The .c4d source project is read-only; plugins installed in that Cinema 4D host may execute, so the app asks for confirmation before starting the host.

The bridge now exports:

- Evaluated polygon geometry with UVs in source-object local coordinates.
- Object IDs, parent IDs and local transforms for a reconstructed scene hierarchy.
- Evaluated object transform animation tracks, sampled at up to 120 time samples per track and up to 512 objects.
- Common standard-material channel values (base colour, roughness, luminance/emission, transparency/opacity and legacy reflectance) plus a shader inventory.
- Camera FOV and common lens/clip metadata; point, directional and spot lights are approximated with the closest Kinetix/Three.js light.
- Active render output width/height, render FPS, format, renderer ID and anti-aliasing setting as metadata.
- FieldList samples and an inventory of loaded Cinema 4D plugins.

Animation is converted into Kinetix/Three.js transform tracks and follows the Scene 3D Studio play control. Render settings are preserved as metadata for inspection; they do not replace Kinetix's renderer or reproduce the original renderer's output pipeline.

The importer does **not** rebuild arbitrary Cinema 4D node-material graphs, Redshift/Octane/third-party shader graphs, XPresso graphs, dynamics/pyro caches, render-engine plugins, all constraints, or every object/plugin type losslessly. Standard material values are approximations; material shader inventory is descriptive only. Plugin discovery is not proof that each installed plugin was executed or imported correctly.

## On-device QA

- **GPU Visual QA** creates a small Pyro volume, dispatches the actual WebGPU compute/pressure step on the current adapter, reads its result back and displays that result in the 3D viewport with the volume raymarch shader. Inspect the preview visually on the target GPU. The compute backend is WebGPU; the existing volume display is still the WebGL/Three.js raymarch material through a readback bridge, not zero-copy WebGPU rendering.
- **Test C4D Runtime** starts the installed c4dpy host after a warning/consent prompt, creates a temporary cube, runs Current State to Object, and reports the host version, discovered plugin count and resulting polygon count. It does not run every plugin or certify every project.

These diagnostic buttons must be run on the target machine to obtain hardware/runtime evidence. CI validates Python syntax, the OpenVDB cache codec, engine tests, TypeScript and the production bundle; it cannot substitute for testing a locally licensed Cinema 4D installation or the user's actual GPU driver.
