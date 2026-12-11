# Kinetix Roto AI model notices

Kinetix downloads its selected Roto AI model on first use and lets Transformers.js cache the quantized ONNX weights locally. Model weights are not bundled in the installer.

| Mode | Model | Purpose | Published model licence | Quantized model size |
|---|---|---|---|---:|
| Person + Hair | [Xenova/modnet](https://huggingface.co/Xenova/modnet) | Portrait matting and soft human/hair edges | Apache-2.0 | about 6.6 MB |
| General Object | [Ko033/isnet-general-use-onnx](https://huggingface.co/Ko033/isnet-general-use-onnx) | Salient foreground object segmentation | Apache-2.0 | about 45.9 MB |

Both models run locally in the application after download. The inference runtime is [Transformers.js](https://github.com/huggingface/transformers.js), distributed under Apache-2.0. Kinetix uses WebGPU when available and retries with WASM CPU when a GPU driver cannot run the model.

The models produce frame mattes; Kinetix applies brush corrections and uses optical-flow tracking with AI re-anchoring on uncertain frames. They are not a temporally trained video-segmentation network, and difficult occlusions may still need manual correction.


## Optional Temporal Video mode — SAM 2.1 Tiny

The Roto Brush selector also offers **Temporal Video · SAM 2.1 Tiny**. Unlike the MODNet and ISNet still-image models, SAM 2.1 uses a streaming video-inference session with temporal memory. Kinetix feeds decoded frames one at a time, starts a second session for reverse propagation, and submits manually painted matte keys as correction prompts.

- Model: [facebook/sam2.1-hiera-tiny](https://huggingface.co/facebook/sam2.1-hiera-tiny), Apache-2.0, approximately 156 MB of safetensors weights.
- Runtime: optional local Python + Transformers + PyTorch worker. CPU is the default; CUDA is selected only when available.
- Install: select **Temporal Video · SAM 2.1 Tiny**, then click **Install SAM 2**. The optional Python environment and model cache are stored under the current user's Kinetix application-data folder. They are not bundled into the normal editor installer.
- Processing: input frames are downscaled to at most 640 pixels on the longest edge. A persistent worker processes them sequentially; video memory and processed input are configured for CPU storage. Source media is not uploaded to a cloud service.
- The normal MODNet and ISNet modes remain available and do not require Python.

SAM 2.1 improves identity propagation and memory-based tracking through motion and temporary occlusion, but cannot guarantee recovery while a subject is fully hidden or through abrupt scene cuts. A new manual seed may be required. CPU inference can be slow on lower-power systems, and the 156 MB checkpoint size is not a measure of total RAM use. Actual runtime tests on representative Windows hardware are still required before claiming real-time or fully automatic roto quality.
