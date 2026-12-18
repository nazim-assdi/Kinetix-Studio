# N Motion

N Motion is Kinetix Studio's built-in motion-library extension. Open it from **Extensions → N Motion** in the editor menu.

## Library

- Browse native animation, transition, effect, title/graphics and 3D/camera presets.
- Search by preset name, category, vendor or description.
- Sort by featured order, recently used or name.
- Save favorites and custom presets locally.
- Preview selected presets through the Program Monitor preview hook.
- Drag presets onto compatible timeline clips using the native Kinetix preset drag payload.
- Apply presets to one or multiple selected layers.

## Motion controls

For animation and transition presets, set direction, easing, duration and intensity before previewing, applying or dragging. Animation presets write Kinetix keyframes; transitions use the native transition engine. Effect presets attach native effect instances. Title and graphic packs create editable Kinetix layers where the catalog item provides layer templates.

## Preset packs

Import .kxtpack, ZIP packs containing manifest.json / preset-pack.json, or JSON manifests. Export the current filtered results to a .kxtpack. Packs use Kinetix's JSON-only preset format and are stored in the same local preset-pack library used by the Project Bin Presets manager.

Imported preset data is sanitized by the native pack parser. The panel does not execute scripts from packs and does not import proprietary Motion Bro assets or bypass third-party licenses.

## Notes

N Motion is a native Kinetix editor panel, not an Adobe CEP/UXP runtime or an After Effects extension. It uses Kinetix's own animation, transition, effects, keyframe, timeline and preset-pack engines.
