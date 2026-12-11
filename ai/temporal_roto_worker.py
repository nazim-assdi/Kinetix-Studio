from __future__ import annotations
import base64, json, logging, os, sys, traceback
from typing import Any

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
logging.basicConfig(stream=sys.stderr, level=logging.WARNING)
MODEL_ID = "facebook/sam2.1-hiera-tiny"
MAX_DIMENSION = 640
MODEL = PROCESSOR = SESSION = None
DEVICE = "cpu"
FRAME_INDEX = 0
FRAME_SIZE: tuple[int, int] | None = None

def emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, separators=(",", ":")) + "\n")
    sys.stdout.flush()

def load_model() -> None:
    global MODEL, PROCESSOR, DEVICE
    if MODEL is not None and PROCESSOR is not None: return
    import torch
    from transformers import Sam2VideoModel, Sam2VideoProcessor
    DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 2)))
    if hasattr(torch.backends, "mkldnn"): torch.backends.mkldnn.enabled = True
    PROCESSOR = Sam2VideoProcessor.from_pretrained(MODEL_ID)
    MODEL = Sam2VideoModel.from_pretrained(MODEL_ID, torch_dtype=torch.float32)
    MODEL.to(DEVICE)
    MODEL.eval()

def decode_payload(value: str, expected: int, label: str) -> bytes:
    if not isinstance(value, str) or len(value) > 8_000_000: raise ValueError(label + " payload is missing or too large.")
    try: decoded = base64.b64decode(value, validate=True)
    except Exception as error: raise ValueError(label + " payload is not valid base64.") from error
    if len(decoded) != expected: raise ValueError(label + " payload has " + str(len(decoded)) + " bytes; expected " + str(expected) + ".")
    return decoded

def prepare_frame(width: int, height: int, rgba_b64: str):
    import numpy as np
    from PIL import Image
    if width < 8 or height < 8 or width > MAX_DIMENSION or height > MAX_DIMENSION:
        raise ValueError("Temporal Roto frames must be between 8 and " + str(MAX_DIMENSION) + " pixels per edge.")
    rgba = np.frombuffer(decode_payload(rgba_b64, width * height * 4, "RGBA frame"), dtype=np.uint8).reshape((height, width, 4))
    return Image.fromarray(rgba[:, :, :3], mode="RGB")

def get_mask_alpha(outputs, original_size: tuple[int, int]):
    import numpy as np
    import torch
    masks = PROCESSOR.post_process_masks([outputs.pred_masks], original_sizes=[original_size], binarize=False)[0]
    if masks.ndim == 4: logits = masks[0, 0]
    elif masks.ndim == 3: logits = masks[0]
    else: raise RuntimeError("SAM 2 returned unexpected mask tensor shape " + str(tuple(masks.shape)))
    alpha = torch.sigmoid(logits.float() * 2.0).mul(255.0).clamp(0, 255)
    return np.asarray(alpha.to("cpu", dtype=torch.uint8).numpy(), dtype=np.uint8)

def begin_session(request: dict[str, Any]) -> dict[str, Any]:
    global SESSION, FRAME_INDEX, FRAME_SIZE
    import numpy as np
    import torch
    load_model()
    width, height = int(request.get("width", 0)), int(request.get("height", 0))
    image = prepare_frame(width, height, request.get("rgba", ""))
    seed = np.frombuffer(decode_payload(request.get("alpha", ""), width * height, "Seed matte"), dtype=np.uint8).reshape((height, width))
    FRAME_SIZE, FRAME_INDEX = (height, width), 0
    SESSION = PROCESSOR.init_video_session(
        inference_device=DEVICE, inference_state_device="cpu", processing_device=DEVICE,
        video_storage_device="cpu", dtype=torch.float32, max_vision_features_cache_size=1,
    )
    inputs = PROCESSOR(images=image, device=DEVICE, return_tensors="pt").to(DEVICE)
    original_size = tuple(int(value) for value in inputs.original_sizes[0])
    PROCESSOR.add_inputs_to_inference_session(
        inference_session=SESSION, frame_idx=0, obj_ids=1,
        input_masks=(seed[None, :, :] > 127), original_size=original_size,
    )
    with torch.inference_mode():
        outputs = MODEL(inference_session=SESSION, frame=inputs.pixel_values[0])
    alpha = get_mask_alpha(outputs, original_size)
    return {"ok": True, "width": width, "height": height, "alpha": base64.b64encode(alpha.tobytes()).decode("ascii"), "device": DEVICE, "frameIndex": 0}

def step_session(request: dict[str, Any]) -> dict[str, Any]:
    global FRAME_INDEX
    import numpy as np
    import torch
    if SESSION is None or FRAME_SIZE is None: raise RuntimeError("Temporal Roto has no active tracking session.")
    width, height = int(request.get("width", 0)), int(request.get("height", 0))
    if (height, width) != FRAME_SIZE: raise ValueError("Frame dimensions changed during Temporal Roto tracking.")
    image = prepare_frame(width, height, request.get("rgba", ""))
    inputs = PROCESSOR(images=image, device=DEVICE, return_tensors="pt").to(DEVICE)
    original_size = tuple(int(value) for value in inputs.original_sizes[0])
    frame_index = FRAME_INDEX + 1
    anchor = request.get("alpha")
    if anchor is not None:
        anchor_mask = np.frombuffer(decode_payload(anchor, width * height, "Correction matte"), dtype=np.uint8).reshape((height, width))
        PROCESSOR.add_inputs_to_inference_session(
            inference_session=SESSION, frame_idx=frame_index, obj_ids=1,
            input_masks=(anchor_mask[None, :, :] > 127), original_size=original_size,
        )
    with torch.inference_mode():
        outputs = MODEL(inference_session=SESSION, frame=inputs.pixel_values[0])
    FRAME_INDEX = frame_index
    alpha = get_mask_alpha(outputs, original_size)
    return {"ok": True, "width": width, "height": height, "alpha": base64.b64encode(alpha.tobytes()).decode("ascii"), "device": DEVICE, "frameIndex": FRAME_INDEX}

def close_session() -> dict[str, Any]:
    global SESSION, FRAME_INDEX, FRAME_SIZE
    if SESSION is not None:
        try: SESSION.reset_inference_session()
        finally: SESSION = None
    FRAME_INDEX, FRAME_SIZE = 0, None
    return {"ok": True, "closed": True}

def handle(request: dict[str, Any]) -> dict[str, Any]:
    command = request.get("cmd")
    if command == "begin": return begin_session(request)
    if command == "step": return step_session(request)
    if command == "close": return close_session()
    if command == "check":
        load_model()
        return {"ok": True, "ready": True, "device": DEVICE, "model": MODEL_ID}
    raise ValueError("Unknown Temporal Roto worker command.")

def main() -> int:
    if "--check" in sys.argv:
        try: emit(handle({"cmd": "check"})); return 0
        except Exception as error:
            print("Temporal Roto model check failed: " + str(error), file=sys.stderr)
            traceback.print_exc(file=sys.stderr)
            return 1
    for line in sys.stdin:
        if not line.strip(): continue
        try:
            request = json.loads(line)
            if not isinstance(request, dict): raise ValueError("Worker request must be a JSON object.")
            emit(handle(request))
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            emit({"ok": False, "error": str(error)[:1200]})
    close_session()
    return 0

if __name__ == "__main__": raise SystemExit(main())
