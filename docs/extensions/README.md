# Kinetix Extensions

Kinetix also includes the native **N Motion** motion-library panel. Open it from **Extensions → N Motion**; it connects directly to the editor's preset, keyframe and timeline systems. See [N Motion documentation](../N_MOTION.md).

Kinetix supports installable HTML panel extensions packaged as **.kxp** files (ZIP containers). A .kxp contains a manifest.json, one HTML panel entrypoint, and optional local JavaScript, CSS, image and font assets. Zip the contents of the extension folder so manifest.json is at the archive root.

## Minimal manifest

~~~json
{
  "id": "ntech-hello-panel",
  "name": "Hello Kinetix",
  "version": "1.0.0",
  "author": "NTech",
  "description": "A sample panel.",
  "host": "kinetix",
  "kinetixExtension": true,
  "entrypoints": [
    { "id": "main-panel", "type": "panel", "label": "Hello Kinetix", "mainPath": "index.html" }
  ],
  "permissions": [
    "project:read",
    "timeline:read",
    "timeline:seek",
    "layer:create",
    "ui:notify"
  ]
}
~~~

## Host API

A Kinetix panel runs in a sandboxed iframe without Node.js access or a same-origin grant. Remote network access is blocked. Use the injected **window.kinetix** API:

- **project.getInfo()** — project name, dimensions, frame rate and duration.
- **timeline.getState()** — playhead, duration, FPS, track/clip counts and selected-clip summary.
- **timeline.seek(seconds)** — seek the editor playhead.
- **layers.add("text")** — create a supported layer.
- **ui.notify("Done")** — show a brief Kinetix notification.

Every method requires the matching permission in the manifest and explicit user approval in Extensions Manager. Unknown permissions are discarded. Available permissions are project:read, timeline:read, timeline:seek, layer:create and ui:notify.

Bundle scripts and styles locally. Local external JS/MJS and CSS files referenced by the entry HTML are inlined at load time; local images and fonts are embedded. Remote scripts, styles, images and network connections are blocked. Bundle module imports into one panel script for reliable loading.

## Importing Adobe extensions

The installer can inspect Adobe CEP packages containing CSXS/manifest.xml and UXP packages containing manifest.json (including ZIP-based .ccx / .zxp containers when their manifests are present). These appear in the inventory as **metadata detected / Adobe host required**. They are not enabled or executed by Kinetix.

Premiere Pro and After Effects CEP/UXP extensions depend on Adobe's host-specific object models, event lifecycle, permissions and application modules. Kinetix does not currently emulate those full Adobe APIs. A detected manifest is not a claim of runtime compatibility. Native OpenFX plug-ins remain managed through Kinetix's separate OpenFX host.

## Package safety limits

Extension packages are limited to 32 MB compressed, 48 MB expanded and 300 archive entries. Only HTML, JavaScript, CSS, JSON, XML, image, font and text assets are retained. Native binaries and executable installer payloads are not run by the extension manager.
