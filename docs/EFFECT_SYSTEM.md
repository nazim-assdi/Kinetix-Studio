# Kinetix Editor Effect System

## Native effect catalogue

Kinetix currently ships 57 native effects across Blur & Sharpen, Color Correction, Channel, Distort, Generate, Keying, Matte, Perspective, Noise & Grain and Stylize. Effects are processed in the canvas renderer and use the editor's clip-local parameter keyframe curves. Numeric controls can therefore be animated in the same way as transform properties.

The effect browser searches effect names, ids, categories and descriptions. Each effect remains reorderable, bypassable, resettable, removable and compatible with saved effect-stack templates.

## Bundled effect suites

The first-party Kinetix Effect Plug-in SDK currently bundles 12 additional effects in three suites:

- **Kinetix Optics Suite:** Anamorphic Bloom, Prism Bloom, Volumetric Rays and Lens Dirt.
- **Kinetix Analogue Suite:** Film Halation Pro, Gate Weave, Tape Tracking and Chroma Bleed.
- **Kinetix Design FX:** Neon Outline, Comic Ink, Print Dither and Spectral Split.

The bundled suites bring the searchable effect library to 69 effects. Every plug-in effect uses the same numeric parameter/keyframe workflow as native effects.

## Plug-in SDK

SDK entry point: `src/engine/effectPlugins.ts`.

A plug-in exports an `EffectPluginDefinition` and registers it with `registerEffectPlugin(plugin)`. Each effect declares:

- a stable effect id, name, category and description;
- numeric parameters with min/max/default/step metadata;
- a render function receiving an input canvas, output 2D context, frame information and validated parameters.

Registered effects are automatically exposed as entries in `EFFECT_LIBRARY`. `createEffectInstance` attaches the plugin id and effect id to the clip's effect item. The render pipeline dispatches the effect to the registered implementation. Numeric parameters are clamped to the declared schema and can be animated through the existing effect keyframe engine.

To bundle a new plug-in, add its TypeScript module to the desktop/web build, import it before the effect library is initialized, and call `registerEffectPlugin`. Keep plug-in ids and effect ids stable so saved projects continue to resolve the same processors.

## Security and compatibility boundary

The current host supports reviewed, compiled Kinetix TypeScript effect modules. It does **not** execute downloaded arbitrary scripts, native Adobe `.aex` binaries, OFX plug-ins, or proprietary Sapphire/Universe binaries. Those products use different host APIs and binary interfaces. Direct compatibility would require a separate native plug-in bridge, process isolation, licensing review and extensive compatibility testing; this SDK is the safe Kinetix-native extension point rather than a claim of drop-in compatibility.

## Performance guidance

CPU pixel-processing and coordinate-remap passes are downsampled to bounded preview resolutions before being composited back into the composition. The renderer uses cached scratch canvases for intermediate frames. For large stacks, prefer lower preview quality and render final output after checking the animation. Heavy processing still depends on source dimensions, number of stacked effects, frame rate and available RAM/GPU.
