# Kinetix Editor Effect System

## Searchable professional effect catalogue

Kinetix ships **253 searchable effects**:

- **57 native processors** across Blur & Sharpen, Color Correction, Channel, Distort, Generate, Keying, Matte, Perspective, Noise & Grain and Stylize.
- **196 bundled Kinetix plug-in processors** across 28 first-party suites.

The catalogue browser searches names, ids, categories and descriptions. Native and bundled plug-in effects use the same clip-local parameter keyframe curves. Numeric parameters can be animated, eased, copied and pasted with the timeline's normal keyframe workflow. Every effect remains reorderable, bypassable, resettable, removable and compatible with saved effect-stack templates.

## 2D and 3D browser separation

The Effect Controls inspector separates **2D Effects** from **3D Effects & Tools**:

- **2D Effects** contains the current clip-effect catalogue. These processors render through the canvas-based clip pipeline, so every item added to a clip is labelled 2D. The `3D Channel` category means depth/channel-aware image processing; it does not mean a native 3D scene shader.
- **3D Effects & Tools** is a capability browser for Kinetix 3D Studio. The current scene toolset includes PBR materials, lights/shadows, HDRI, gobo projection, camera/lens controls, procedural geometry and Cloner, BVH sculpt/masks, rigid bodies, cloth/soft bodies, SPH liquids, fire/smoke/explosion volumes, hair/fur guides, 3D particles, WebGPU path tracing, SSAO, light shafts, surface relief, mesh morphs, toon/low-poly shading and surface voxel mode.
- The browser marks the implementation scope as **Available** or **Limited**. Limited means a real, usable feature exists but it is not a production-equivalent substitute for a dedicated solver or render system. Examples include position-based cloth/soft-body simulation, bounded SPH fluids, particle-based pyro, screen-space AO/light shafts, 2.5D depth of field and temporal-sample motion blur.

The 3D tab is a status/reference view, not a native 3D effect-stack editor. Use **View → Open Kinetix 3D Studio** for scene tools. 3D viewport-only effects are separate from the 2D clip-effect stack and are not automatically baked into 2D clip exports.


## 3D viewport post-effects and mesh looks

The Native 3D Studio viewport now includes optional GPU post-processing and selected-mesh looks:

- **Screen-space ambient occlusion (SSAO):** Three.js SSAO pass for contact shading. This is a screen-space effect, not a ray-traced or multi-bounce AO solution.
- **God Rays:** key-light-positioned radial light shafts composite. This is a screen-space scattering approximation, not a true participating-media volume.
- **Bloom:** Unreal Bloom highlight extraction and soft glow with the Three.js post-processing pipeline.
- **Vignette:** radial lens-edge falloff.
- **Chromatic Aberration:** radial RGB channel separation.
- **Color Grade:** exposure, contrast, saturation and temperature finishing pass.
- **Procedural surface relief:** generated height texture drives bump and vertex displacement maps. Relief quality depends on the mesh UVs and tessellation density.
- **Mesh morphing:** selected meshes can morph toward sphere, cube or cylinder targets using a generated morph attribute. It is not a general topology-aware blend-shape authoring system.
- **Cel shading:** selected mesh materials can switch to a quantized toon-lighting ramp.
- **Low-poly shading:** selected mesh materials can use faceted flat shading.
- **Voxel surface mode:** a bounded sampler creates instanced cubes on sampled source triangles (up to 12,000 cells). It is surface sampling, not a watertight volumetric voxel remesher.

These controls are kept optional so lower-memory machines can leave expensive viewport passes disabled. They live in the 3D viewport toolbar, not in the 2D clip-effect stack. The effect browser reports them as Limited because their scope is deliberately narrower than dedicated production tools.

## Timeline, gradients and export finishing

The clip effect stack supports an optional **In / Out range** in clip-local seconds. If no range is set, the effect remains active for the whole clip. The renderer evaluates the effect only while the playhead is inside that range. Splitting a clip slices the In/Out range and rebases animated effect parameters on both resulting clips.

Text and vector shape layers support solid colors plus **linear or radial two-stop gradients** for fill and outline. The palette picker can apply coordinated text/shape colors; selecting a palette returns those layers to solid fill so the chosen colors are immediately visible. Path layers can also carry gradient data in saved projects.

The native video export dialog offers optional temporal **Export Motion Blur**. It renders 2, 4 or 8 sub-frame samples across the shutter interval and blends them into each output frame. More samples cost proportionally more render time. The preview workspace always retains the outside-frame pasteboard so off-frame layers stay visible; the frame boundary itself is still the export boundary.

## Bundled plug-in suites

The original first-party suites remain available:

- **Kinetix Optics Suite:** Anamorphic Bloom, Prism Bloom, Volumetric Rays and Lens Dirt.
- **Kinetix Analogue Suite:** Film Halation Pro, Gate Weave, Tape Tracking and Chroma Bleed.
- **Kinetix Design FX:** Neon Outline, Comic Ink, Print Dither and Spectral Split.

The first expansion added 48 working processors:

- **Kinetix Optics Pro:** Anamorphic Streak, Cinematic Diffusion, Bokeh Bloom, Light Wrap, Film Light Leak, Prism Fringe, Lens Vignette Glow and Optical Flare Orbs.
- **Kinetix Camera FX:** Camera Jitter, Radial Zoom Blur, Fisheye Projection, Pinch / Tunnel, Lens Ripple, Rolling Shutter, Lens Breathing and Heat Haze.
- **Kinetix Film Lab:** Cinema Grain, Exposure Flicker, Film Gate Jitter, Film Scratches & Dust, Red Halation, Print Emulsion, Soft Denoise and Detail Sharpen.
- **Kinetix Glitch Lab:** RGB Separation Pro, CRT Scanlines, Block Corruption, Signal Tear, Kaleidoscope Mirror, Comic Halftone, Edge Drawing, Neon Flicker, Color Posterize and Pixel Mosaic.
- **Kinetix Particle Studio:** Starfield Generator, Spark Particles, Snowfall, Rain Streaks, Floating Dust, Energy Rings, Radial Tech Grid and Gradient Ramp.
- **Kinetix Matte & Color:** Green Spill Suppressor, Luma to Alpha, Edge Preserve, Film Deband, Chroma Neutralizer and Shadow / Highlight Recovery.

The second expansion adds 39 more processors across the remaining major visual-effect categories:

- **Kinetix Time Studio:** Frame Strobe, Offset Echo Trails, Rolling Scan Slice, Temporal Smear, Time Warp Ripple and Frame Flicker.
- **Kinetix Transition Lab:** Luma Wipe, Iris Reveal, Radial Clock Wipe, Shutter Reveal, Pixel Dissolve, Checkerboard Reveal, Film Burn Transition and Zoom Flash Transition.
- **Kinetix Depth Studio:** Depth / Channel Extract, Depth Fog, Depth Colorize, Normal Map Relight, Depth Edge Relief, Focus Plane Defocus and Depth Highlight Map.
- **Kinetix Immersive 360:** 360° Equirectangular Pan, 360° Equirectangular Tilt, VR Horizon Level, VR Seam Softener, VR Spherical Vignette and VR Stereo Offset.
- **Kinetix Utility Pack:** Alpha Channel View, Broadcast Legalizer, Gamma Correction, RGB Channel Isolate, Luma Range Compressor and Chroma Gamut Compress.
- **Kinetix Text Motion:** Type Reveal Matte, Text Caret Pulse, Text Outline Matte, Text Bevel Light, Kinetic Tracking Pulse and Title Shadow Extrude.

The effect browser now exposes dedicated **3D Channel, Text, Time and Transition** categories, alongside the existing Immersive Video, Simulation, Utility, colour, blur, distortion and keying categories. The suite count displayed by Effect Controls is derived from the actual registered catalogue.

All 99 bundled processors are Kinetix-authored implementations with their own numeric controls; they are not copies of proprietary plug-ins. Some advanced looks are deliberately marked by their implementation: the depth tools derive an image-space depth proxy from luminance or a selected RGBA channel, and require supplied depth passes for reliable scene separation; the 360 tools expect equirectangular source footage. Depth of Field uses a per-pixel blur blend and a soft highlight-bloom approximation rather than a physical camera aperture model. Some processors are procedural or CPU canvas implementations; render quality and performance depend on resolution, stacked effects, frame rate and available hardware.

## Plug-in SDK

SDK entry point: `src/engine/effectPlugins.ts`.

A plug-in exports an `EffectPluginDefinition` and registers it with `registerEffectPlugin(plugin)`. Each effect declares:

- a stable effect id, name, category and description;
- numeric parameters with min/max/default/step metadata;
- a render function receiving an input canvas, output 2D context, frame information and validated parameters.

Effects registered before `timelineOps` initializes are automatically exposed as entries in `EFFECT_LIBRARY`. The expanded built-in suites are imported before the effect library is constructed. A runtime-registered effect can be resolved and rendered through the SDK immediately; to have a new module appear in the browser at startup, bundle and import it before the effect library initializes. `createEffectInstance` attaches the plug-in id and effect id to the clip's effect item. The render pipeline dispatches the effect to the registered implementation. Numeric parameters are clamped to the declared schema and can be animated through the existing effect keyframe engine.

To bundle a new plug-in, add its TypeScript module to the desktop/web build, import it before the effect library is initialized, and call `registerEffectPlugin`. Keep plug-in ids and effect ids stable so saved projects continue to resolve the same processors.

### Minimal extension example

```ts
import { registerEffectPlugin } from './engine/effectPlugins';

registerEffectPlugin({
  id: 'studio-custom-fx',
  name: 'Studio Custom FX',
  version: '1.0.0',
  author: 'Your Studio',
  description: 'Custom production effects.',
  effects: [{
    id: 'soft-bloom',
    name: 'Soft Bloom',
    category: 'Stylize',
    description: 'A soft animated bloom.',
    parameters: [
      { id: 'radius', label: 'Radius', min: 1, max: 80, step: 0.5, defaultValue: 18 },
      { id: 'intensity', label: 'Intensity', min: 0, max: 200, step: 1, defaultValue: 60 },
    ],
    render(input, output, frame, params) {
      output.drawImage(input, 0, 0);
      output.save();
      output.globalCompositeOperation = 'screen';
      output.globalAlpha = params.intensity / 200;
      output.filter = 'blur(' + params.radius + 'px)';
      output.drawImage(input, 0, 0);
      output.restore();
    },
  }],
});
```

## Security and compatibility boundary

The current host supports reviewed, compiled Kinetix TypeScript effect modules bundled with the application. It does **not** execute downloaded arbitrary scripts, native Adobe `.aex` binaries, OFX plug-ins, or proprietary Sapphire, Continuum, Universe or Element 3D binaries. Those products use different host APIs and binary interfaces. Direct compatibility would require a separate native plug-in bridge, process isolation, licensing review and extensive compatibility testing. This SDK is the safe Kinetix-native extension point, not a claim of drop-in compatibility.

## Performance guidance

Pixel-processing and coordinate-remap passes are downsampled to bounded preview resolutions before being composited back into the composition. Keep preview quality proportional to the machine, use fewer heavy effects on lower-memory PCs, and render final output after checking the animation. High-resolution stacks and particle-heavy comps can still require substantial CPU time and RAM.
