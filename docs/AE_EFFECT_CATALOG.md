# Kinetix Editor — After Effects-style Effect Catalogue

The effect dropdown is ordered as requested: 3D Channel, Blur & Sharpen, Color Correction, Distort, Generate, Perspective, Simulation, Stylize, Keying, Matte, Noise & Grain, Time, Transition, Audio.

The first thirteen groups are canvas effects. They are implemented as NTech's bundled effect plug-ins and are previewable/animatable in the normal effect stack. Their algorithms are real-time approximations for an editor preview; they are not Adobe After Effects' proprietary plug-ins and do not claim identical pixel output.

## Newly added effects

- **3D Channel:** 3D Channel Extract, Depth Matte, ExtractoR, ID Matte / IDentifier, Depth of Field. Existing Depth / Channel Extract, Depth Fog, Depth Colorize, Normal Map Relight and focus-plane defocus remain available.
- **Blur & Sharpen:** Bilateral Blur, Camera Lens Blur, Camera Shake Blur, Compound Blur, Smart Blur. Gaussian, Fast Box, Directional, Channel, Radial, Cross Blur and Unsharp Mask already existed.
- **Color Correction:** Brightness & Contrast, Auto Color, Auto Contrast, Auto Levels, Change to Color, Color Balance, Color Stabilizer, Colorama, Color Link, Equalize, Photo Filter, Shadow / Highlight. Lumetri, Hue/Saturation, Black & White, Exposure, Vibrance and other existing grade tools remain.
- **Distort:** Bezier Warp, Corner Pin, Displacement Map, Liquify, Magnify, Mesh Warp and Polar Coordinates. Existing Bulge, Spherize, Twirl, Ripple, Wave Warp, Mirror, Offset and Turbulent Displace remain.
- **Generate:** Advanced Lightning, Beam, Cell Pattern, Circle / Ellipse, Eyedropper Fill, Fill, Paint Bucket, Radio Waves, Scribble, Stroke and Vegas / Write-on. Existing 4-Color Gradient, Checkerboard, Grid and Lens Flare remain.
- **Perspective:** 3D Glasses, Bevel Edges, CC Cylinder, CC Sphere, CC Spotlight and Radial Shadow. Existing Bevel Alpha and Drop Shadow remain.
- **Simulation:** CC Ball Action, CC Bubbles, CC Drizzle, CC Rainfall, CC Snow, CC Particle Systems II, CC Particle World, CC Particle Spray, Card Dance, Foam, Particle Playground, Scatter, Shatter and Wave World.
- **Stylize:** Brush Strokes, Cartoon, Color Emboss, Motion Tile, Neon Glow, Oil Paint, Roughen Edges, Strobe Light and Texturize. Existing Glow, Emboss, Find Edges, Mosaic, Posterize, Halftone and other looks remain.
- **Keying:** Color Key, Color Difference Key, Difference Matte, Extract, Inner / Outer Key, Keylight (1.2) and Luma Key. Existing Chroma Key and spill suppression remain.
- **Matte:** Simple Choker, Refine Edge Matte, Refine Hard Matte and Refine Soft Matte. Existing Matte Choker remains.
- **Noise & Grain:** Add Grain, Dust & Scratches, Fume Noise, Match Grain, Noise Alpha and Noise HLS. Existing Noise, Fractal Noise, Film Grain, Film Damage and VHS Damage remain.
- **Time:** Echo, Posterize Time, Time Difference, Timewarp and CC Wide Time. Existing Frame Strobe, Temporal Smear, Offset Echo Trails and native timeline remapping remain.
- **Transition:** Block Dissolve, Card Wipe, Center Wipe, Linear Wipe, Radial Wipe and Venetian Blinds. Existing Luma, Iris, Radial Clock, Shutter and other wipes remain.

### 3D Channel signal handling

The 3D Channel processors operate on the current clip image. Depth Matte and Depth of Field can derive a normalized depth proxy from luminance or a selected R/G/B/A channel; 3D Channel Extract and ExtractoR route explicit source channels, while ID Matte compares RGB values against a target identifier colour. Depth of Field now computes a per-pixel circle-of-confusion blend against a blurred image, with an additional soft highlight blend for a bokeh-like look.

These are image-space tools, not a scene depth-buffer renderer. They do not automatically ingest multilayer EXR/AOV metadata, a separate depth-map clip, or object-ID metadata from a 3D scene. For best results, use a supplied grayscale depth pass or a consistently encoded channel. The bokeh control is a highlight-bloom approximation, not a physically accurate aperture simulation.

## Fairlight Audio Effects

Audio effects live in the **Fairlight Audio Console**, not the visual 2D image-effect selector. The mixer now provides live Web Audio controls for:
- Bass and Treble using the existing low/high shelving filters.
- Delay with wet level and feedback.
- Flange / Chorus with an LFO-modulated short delay.
- High Pass and Low Pass filters.
- Modulator using an oscillator-controlled gain stage.
- Parametric EQ with gain and frequency controls.
- Reverb using a generated convolution impulse.
- Stereo Mixer through the existing stereo balance/pan control.
- Backwards playback by decoding the clip audio, reversing each PCM channel and scheduling it through the same track FX chain. This is audio-only and requires the source URL to be fetch/decode accessible.
- Tone Preview as a one-shot sine reference tone with an adjustable frequency.

Backwards playback is audio-only; it does not reverse video frames. Cross-origin sources that do not permit fetching/decoding cannot be reversed and continue to use the normal forward media path.

## Current limitations

Depth and ID mattes operate on image channels or encoded colours supplied to the effect; they do not load multilayer EXR/AOV metadata or scene object IDs automatically. Some 3D geometry and depth effects are image-space approximations. The blur, keying, simulation, transition and stylize tools run on the canvas preview path and can be CPU intensive at high resolutions. Audio FX apply to live track playback; offline audio export integration and per-effect automation lanes remain separate work.
