# Kinetix Editor Effect System

## Searchable professional effect catalogue

Kinetix ships **117 searchable effects**:

- **57 native processors** across Blur & Sharpen, Color Correction, Channel, Distort, Generate, Keying, Matte, Perspective, Noise & Grain and Stylize.
- **60 bundled Kinetix plug-in processors** across nine first-party suites.

The catalogue browser searches names, ids, categories and descriptions. Native and bundled plug-in effects use the same clip-local parameter keyframe curves. Numeric parameters can be animated, eased, copied and pasted with the timeline's normal keyframe workflow. Every effect remains reorderable, bypassable, resettable, removable and compatible with saved effect-stack templates.

## Bundled plug-in suites

The original first-party suites remain available:

- **Kinetix Optics Suite:** Anamorphic Bloom, Prism Bloom, Volumetric Rays and Lens Dirt.
- **Kinetix Analogue Suite:** Film Halation Pro, Gate Weave, Tape Tracking and Chroma Bleed.
- **Kinetix Design FX:** Neon Outline, Comic Ink, Print Dither and Spectral Split.

The expanded professional suites add 48 working processors:

- **Kinetix Optics Pro:** Anamorphic Streak, Cinematic Diffusion, Bokeh Bloom, Light Wrap, Film Light Leak, Prism Fringe, Lens Vignette Glow and Optical Flare Orbs.
- **Kinetix Camera FX:** Camera Jitter, Radial Zoom Blur, Fisheye Projection, Pinch / Tunnel, Lens Ripple, Rolling Shutter, Lens Breathing and Heat Haze.
- **Kinetix Film Lab:** Cinema Grain, Exposure Flicker, Film Gate Jitter, Film Scratches & Dust, Red Halation, Print Emulsion, Soft Denoise and Detail Sharpen.
- **Kinetix Glitch Lab:** RGB Separation Pro, CRT Scanlines, Block Corruption, Signal Tear, Kaleidoscope Mirror, Comic Halftone, Edge Drawing, Neon Flicker, Color Posterize and Pixel Mosaic.
- **Kinetix Particle Studio:** Starfield Generator, Spark Particles, Snowfall, Rain Streaks, Floating Dust, Energy Rings, Radial Tech Grid and Gradient Ramp.
- **Kinetix Matte & Color:** Green Spill Suppressor, Luma to Alpha, Edge Preserve, Film Deband, Chroma Neutralizer and Shadow / Highlight Recovery.

These are Kinetix-authored processors with their own controls and implementations, not copied proprietary plug-ins. Some are procedural or CPU canvas implementations; render quality and performance depend on resolution, stacked effects, frame rate and available hardware.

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
