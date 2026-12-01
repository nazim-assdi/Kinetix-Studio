# Cinema 4D Integration for Kinetix Studio

## 1. Open a Cinema 4D project in Kinetix

The Kinetix Windows desktop build provides **Scene 3D Studio → Open .c4d Scene**.

Requirements:
- A licensed Cinema 4D installation that matches the source project's version.
- The matching `c4dpy.exe` runtime, normally beside the Cinema 4D executable.
- The plug-ins used by the .c4d project installed and compatible with that Cinema 4D version.

Kinetix searches common install directories and the PATH. You can also set `C4DPY_PATH` to the absolute c4dpy executable path. Kinetix shows a trust confirmation before launching the Cinema 4D runtime because third-party plug-ins can execute code in that process.

The source project is opened read-only by the headless Cinema 4D host. `c4dpy_export_scene.py` evaluates object/generator geometry, exports polygon meshes and UVs, basic material colors, basic camera/light/Null metadata, timing metadata, loaded plug-in inventory and evaluated native FieldList grids. The output is then imported into Kinetix's 3D scene.

## 2. Run the exporter manually

From the Cinema 4D installation folder:

```powershell
.\c4dpy.exe C:\path\to\c4dpy_export_scene.py C:\path\to\source.c4d C:\path\to\scene.k4dscene.json
```

The script uses the same Cinema 4D SDK runtime that opens the project. It does not parse .c4d binary internals itself.

## 3. Run the Script Manager bridges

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

## 4. Plug-in execution boundary

Third-party Cinema 4D plug-ins are loaded by Cinema 4D itself in the c4dpy child process. Kinetix imports evaluated geometry and field values; it does not load or reverse-engineer plug-in binaries in its own process. Plug-ins that require an interactive GUI, a viewport, proprietary render context or unavailable external assets may be unavailable in headless mode.

## 5. Current conversion coverage

Evaluated polygon geometry, UVs and basic material color transfer. Full material/node networks, object hierarchy/constraint semantics, animation tracks, XPresso, simulation cache formats, light type/shadow behavior, camera lens/film settings, render settings and proprietary renderer output are not yet losslessly reconstructed. Lights are imported as point-light approximations and cameras as perspective cameras. Unsupported components are reported as warnings when the host exporter can identify them.
