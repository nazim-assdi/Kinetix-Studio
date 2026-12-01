# AI Person Segmentation and Temporal Matte Pipeline

Status: **local segmentation, confidence-edge optical-flow warping with scene-cut reset, per-frame manual roto editing, Program Monitor compositing and offline export hydration are implemented. Professional edge refinement remains.**

## Model and runtime

MediaPipe Tasks Vision Selfie Segmenter runs locally in the desktop/browser process. GPU initialization is attempted first, then CPU fallback. No Gemini key or server upload is required. The model targets prominent people/portrait footage and is not a general multi-person production rotoscoper.

## Generation workflow

1. Select a normal-speed video clip on the timeline.
2. Open Project dock → AI Matte.
3. Adjust low/high confidence thresholds and temporal edge stability, then generate the matte.
4. The panel decodes frames in timeline order and maps the selected clip source in-point/constant playback rate.
5. Each 8-bit alpha matte frame and sequence metadata are persisted separately in IndexedDB. A failed or cancelled generation deletes the incomplete sequence.

Temporal edge stabilisation first estimates a coarse local motion field from reduced-resolution grayscale frames using normalized cross-correlation. The prior alpha is backward-warped into the current frame, then blended only at pixels whose confidence sits between the low/high thresholds. Confident foreground/background pixels are not blended. A low mean correlation is treated as a scene cut and resets propagation rather than carrying a stale matte. This is a bounded CPU block-matching approximation, not a dense learned optical-flow model; fast/deforming motion can still fail.

## Manual Roto Brush

- Move the Program Monitor playhead inside the matte clip.
- The AI Matte panel loads the matching source video frame and alpha matte.
- Keep subject paints foreground alpha; Remove background erases it. Brush size is adjustable.
- Each edited frame is saved back to IndexedDB and increments the matte sequence revision, invalidating the Program Monitor cache.

Brush edits are per-frame. They are not propagated automatically to neighbouring frames.

## Preview and export

Program Monitor loads the current and nearby matte frames from IndexedDB and composites the foreground alpha onto the video layer.

The shared awaitMediaReadyForFrame path also loads the exact matte frame before still snapshot and offline video export. If the referenced matte frame is missing, export stops with an explicit message instead of silently rendering the original unmasked clip.

## Current constraints

- Reverse playback and speed-ramp clips are not accepted by the sequential inference pass.
- No hair detail refinement, edge decontamination, hole repair, chatter reduction or occlusion-specific correction.
- Model quality is coarse for small/far-away people, motion blur, rapid movement and complex multi-person scenes.
- No dedicated text-behind-person layer-order preset or automatic background-plate workflow.

The current feature is a useful local person matte generator with per-frame manual correction, not an AI Rotobrush-equivalent.
