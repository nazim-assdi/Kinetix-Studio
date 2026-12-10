# Kinetix Roto AI model notices

Kinetix downloads its selected Roto AI model on first use and lets Transformers.js cache the quantized ONNX weights locally. Model weights are not bundled in the installer.

| Mode | Model | Purpose | Published model licence | Quantized model size |
|---|---|---|---|---:|
| Person + Hair | [Xenova/modnet](https://huggingface.co/Xenova/modnet) | Portrait matting and soft human/hair edges | Apache-2.0 | about 6.6 MB |
| General Object | [Ko033/isnet-general-use-onnx](https://huggingface.co/Ko033/isnet-general-use-onnx) | Salient foreground object segmentation | Apache-2.0 | about 45.9 MB |

Both models run locally in the application after download. The inference runtime is [Transformers.js](https://github.com/huggingface/transformers.js), distributed under Apache-2.0. Kinetix uses WebGPU when available and retries with WASM CPU when a GPU driver cannot run the model.

The models produce frame mattes; Kinetix applies brush corrections and uses optical-flow tracking with AI re-anchoring on uncertain frames. They are not a temporally trained video-segmentation network, and difficult occlusions may still need manual correction.
