# Cinema 4D Bridge

These scripts run inside the Cinema 4D Script Manager. They are not standalone parsers for .c4d files.

## Import a Kinetix Field Stack into Cinema 4D

1. In Kinetix Scene 3D Studio, use Export Preset to create a .kfield.json file.
2. Open the target Cinema 4D project.
3. Open Script Manager, load integrations/cinema4d/kinetix_import_field_stack.py and execute it.
4. Select the .kfield.json file. The script creates a Null group, supported native Field objects, a native FieldList and a Plain Effector.
5. Save the Cinema 4D scene as .c4d.

Sphere, linear, box, cylinder, cone, capsule and torus field objects are attempted using the native object identifiers exposed by the installed Cinema 4D build. Unknown or unsupported Kinetix layers are listed instead of silently discarded. Their evaluated result can be transferred through the bake bridge.

## Export a Cinema 4D Field Stack (including evaluated plugin layers)

1. Open the .c4d project in Cinema 4D.
2. Select an object or effector whose parameters contain a FieldList.
3. Open and execute integrations/cinema4d/kinetix_field_bake_bridge.py in Script Manager.
4. Set BOUNDS_MIN, BOUNDS_MAX and RESOLUTION near the top of the script before running for a different sampling region or quality.
5. Save the generated .kfield-bake.json file.
6. In Kinetix Scene 3D Studio, set Field Target to Mesh or Volume, select a mesh / create a Pyro Volume, and use Import C4D Bake.

The bridge samples via FieldList.SampleListSimple in Cinema 4D. Third-party Field Layer plugins can contribute their evaluated values if installed and working in that Cinema 4D session. Kinetix receives baked scalar field values; the original third-party plugin code remains inside Cinema 4D. The bake is a finite 3D grid (2–64 samples per axis), not a lossless editable representation of all C4D remappers, links, expressions or plugin settings.

## Limits

- No arbitrary .c4d parsing is performed by Kinetix.
- No Cinema 4D plugin binary is loaded into Kinetix.
- Native C4D layers without matching Kinetix shapes must be baked in the C4D host.
- Verify object scale, axis convention and sample bounds for the project before relying on the bake in a final render.
