# Cinema 4D Integration for Kinetix Studio

## 1. Open a Cinema 4D project in Kinetix

The Kinetix Windows desktop build provides **Scene 3D Studio → Open .c4d Scene**.

Requirements:
- A licensed Cinema 4D installation that matches the source project's version.
- The matching `c4dpy.exe` runtime, normally beside the Cinema 4D executable.
- The plug-ins used by the .c4d project installed and compatible with that Cinema 4D version.
- UVW coordinates and a bakeable texture tag for material appearance baking. Projection modes and renderer plug-ins may affect bake support.

Kinetix searches common install directories and the PATH. You can also set `C4DPY_PATH` to the absolute c4dpy executable path. Kinetix shows a trust confirmation before launching the Cinema 4D runtime because third-party plug-ins can execute code in that process.

The source project is opened read-only by the headless Cinema 4D host. `c4dpy_export_scene.py` evaluates object/generator geometry, exports polygon meshes and UVs, hierarchy IDs/transforms, sampled object transform animation, common material values, camera/light metadata, timing/render metadata, loaded plug-in inventory and evaluated native FieldList grids.

## 2. Material and node graph transfer

For node-based materials, the exporter inspects the Standard and Redshift node spaces when available. It stores node-space IDs, node IDs/paths and bounded node counts as source metadata.

For materials on Cinema 4D texture tags, the exporter also attempts a bounded native `c4d.utils.InitBakeTexture` / `c4d.utils.BakeTexture` bake at 256×256. A successful PNG bake is sent as a deduplicated scene-level asset and applied to imported meshes using their exported UVs. The import process caps individual and total texture transfer sizes.

The bake is an evaluated bitmap snapshot, not an editable reconstruction of the original node graph. Node inventory is provenance/diagnostic metadata; Kinetix does not execute arbitrary Redshift, Octane, or third-party shader nodes and does not port their proprietary plug-in binaries or node implementations. Bakes can fail when the texture tag, UVW data, renderer context, plug-in or headless host does not support the requested operation; the importer records a warning and falls back to the common material values.

## 3. Run the exporter manually

From the Cinema 4D installation folder:

~~~powershell
.\c4dpy.exe C:\path\to\c4dpy_export_scene.py C:\path\to\source.c4d C:\path\to\scene.k4dscene.json
~~~

The script uses the same Cinema 4D SDK runtime that opens the project. It does not parse .c4d binary internals itself.

## 4. Run the Script Manager bridges

### Export C4D FieldList values
1. Open the source project in Cinema 4D.
2. Select an object/effector with a FieldList parameter.
3. Run `kinetix_field_bake_bridge.py` in Script Manager.
4. Set bounds and resolution near the top of the script, then export a `.kfield-bake.json` file.
5. In Kinetix, select a mesh/volume and use Import C4D Bake.

### Create native Cinema 4D fields from a Kinetix preset
1. Export a `.kfield.json` file from Kinetix.
2. Run `kinetix_import_field_stack.py` in the Cinema 4D Script Manager.
3. Pick the preset and save the resulting .c4d project.

## 5. Run the local runtime + bake QA

In the installed Kinetix desktop application, open **Scene 3D Studio** and click **Test C4D + Bake**. After the trust confirmation, the app launches the installed `c4dpy` host and tests:

1. Headless startup and plug-in discovery.
2. Current State to Object geometry evaluation.
3. A temporary standard material and UVW-mapped texture tag.
4. Native `c4d.utils.InitBakeTexture` and `c4d.utils.BakeTexture`.
5. PNG signature and payload validation.

The button only reports success when the host, geometry evaluation and native material bake all pass. It does not modify a source project. Then use **Open .c4d Scene** to run a representative real project through the import path. The final report records mesh/vertex counts, hierarchy, animation, FieldLists, baked material assets, node graph metadata and exporter warnings.

## 6. Plug-in execution boundary

Third-party Cinema 4D plug-ins are loaded by Cinema 4D itself in the c4dpy child process. Kinetix imports evaluated geometry, field values, node graph inventory and baked material images; it does not load or reverse-engineer plug-in binaries in its own process. Plug-ins that require an interactive GUI, a viewport, proprietary render context or unavailable external assets may be unavailable in headless mode.

## 7. Current conversion coverage and limitations

Kinetix imports evaluated polygon geometry, UVs, hierarchy and sampled transform animation, common material values, baked material appearance where supported, basic lights/cameras and renderer/timing metadata. Lights and cameras are approximations; render settings are metadata rather than a recreation of the source renderer's pipeline.

Full editable material/node networks, all node parameters and connections, XPresso graphs, dynamics/pyro caches, every constraint/plugin object, renderer-specific output and proprietary plug-in binary execution are not losslessly reconstructed. A baked bitmap preserves the host-evaluated look at bake time, not the original procedural editability. Run the importer on a real Cinema 4D installation and inspect its warnings and output scene before using it in production.
