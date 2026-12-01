# AI Person Segmentation and Temporal Matte Pipeline

Status: **editor UI, on-device segmentation, IndexedDB matte storage and Program Monitor foreground-alpha compositing are implemented. Advanced roto refinement and export integration remain.**

## Model and runtime

MediaPipe Tasks Vision Selfie Segmenter runs locally in the desktop/browser process. GPU initialization is attempted first, then CPU fallback. No Gemini key or video upload is required. The model is optimized for prominent people/portrait footage and is not a general multi-person production rotoscoper.

## Editor workflow

1. Select a normal-speed video clip on the timeline.
2. Open Project dock → AI Matte.
3. Adjust low/high confidence thresholds and generate the matte.
4. The panel decodes frames in timeline order, maps the selected clip source in-point and constant speed, and displays progress/cancel.
5. Each 8-bit alpha matte frame is persisted separately in IndexedDB; clip metadata references the matte sequence.
6. Program Monitor requests the current and nearby frames from IndexedDB and applies the matte with destination-in compositing at the selected clip's fit position/scale.

Only a small playhead window is held in RAM. A failed or cancelled pass removes its partial matte sequence.

## Current constraints

- Reverse playback and speed-ramp clips are not accepted by the current sequential inference pass.
- No optical-flow temporal propagation or scene-cut reset is present; frames are segmented independently.
- No manual add/subtract roto brush, edge decontamination, hair detail, chatter reduction or occlusion correction.
- This matte path is used for Program Monitor preview. Export rendering does not yet hydrate the IndexedDB matte frames, so do not assume the exported file will contain the matte.
- Text-behind-person compositing has not been added; it needs a stable foreground/background/text layer order and export support.

The current feature is an editable person-mask generator, not an AI Rotobrush-equivalent.
