# AI Person Segmentation and Temporal Matte Pipeline

Status: **on-device inference adapter and ordered frame-to-matte pipeline are added; no UI/timeline compositing integration or commercial-quality rotobrush claim yet.**

## Model and runtime

The first provider is MediaPipe Tasks Vision with the pinned Selfie Segmenter model. It outputs per-pixel background/person confidence and runs locally in the app using WebAssembly with GPU initialisation first and CPU fallback. No Gemini key or server upload is needed for inference. The default model and WASM URLs are defined in `src/engine/personSegmentation.ts`.

This model is intended for prominent people / portrait-style footage. It is not a general multi-person rotoscoping model and may include multiple people of similar scale or miss small/far-away people. Its output is a coarse person matte, not hair-perfect production roto.

## Processing pipeline

1. Decode the source video at the target sequence frame rate and preserve the exact source timestamp.
2. Seek frames in strictly increasing timestamp order. The MediaPipe VIDEO task rejects non-monotonic input timestamps.
3. Run person segmentation serially with backpressure; never queue an unbounded number of video frames.
4. Copy the person confidence mask while the MediaPipe callback is active. Convert confidence to a soft 8-bit alpha matte using adjustable low/high thresholds.
5. Stream each frame to a caller-owned `PersonMatteFrameSink`. Full-resolution sequences must be persisted to a disk/IndexedDB-backed store; do not keep long clips as arrays in renderer RAM.
6. Store source asset revision, dimensions, frame rate, model id/version, threshold settings and per-frame timestamps beside the matte cache. Rebuild when the source or model settings change.
7. Composite the matte as a foreground alpha layer. For text-behind-person, render background plate, text, then person foreground; do not approximate the person with the existing rectangular/elliptical mask.
8. Add manual matte correction (paint/remove strokes), edge decontamination, hole fill and temporal review before calling the feature production rotoscoping.

## Next implementation milestones

- Add an IndexedDB/Electron disk matte store with cancellation and resume.
- Add a dedicated AI Matte panel, preview overlay, threshold/feather/choke controls, and manual add/subtract brush.
- Add optical-flow-warped temporal propagation between model keyframes, with model refresh on scene cuts and low-confidence frames. Do not blend unwarped adjacent masks because this causes trailing/ghosting.
- Add a foreground composite node and text-behind-person preset to the sequence graph.
- Add reference-video QA for hair, fast motion, motion blur, occlusion, multiple people, low light and camera cuts.

The pipeline currently provides the model adapter and deterministic sequential matte generation. It is not yet wired to clip rendering, export, automatic roto UI or temporal propagation, so the application must not advertise finished AI Rotobrush yet.
