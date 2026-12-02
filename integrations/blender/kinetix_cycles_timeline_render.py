#!/usr/bin/env python3
"""Render a complete Kinetix-composited 2D/2.5D timeline through Cycles.

Kinetix Canvas renders each timeline frame (all active tracks, transforms,
masks, transitions and editor effects) to a full-frame PNG. Blender then maps
that PNG sequence onto a camera-facing emission surface and produces a
scene-linear multilayer EXR sequence with Cycles. This preserves the editor's
actual frame output; it does not claim that editor effects become Cycles nodes.
"""
import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
import traceback
from pathlib import Path

PNG_MAGIC = bytes((0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A))
EXR_MAGIC = bytes((0x76, 0x2F, 0x31, 0x01))
MAX_FRAMES = 200_000


def sha256_file(filename):
    digest = hashlib.sha256()
    with open(filename, "rb") as handle:
        for block in iter(lambda: handle.read(4 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def valid_png(filename):
    try:
        with open(filename, "rb") as handle:
            return handle.read(8) == PNG_MAGIC
    except OSError:
        return False


def valid_exr(filename):
    try:
        with open(filename, "rb") as handle:
            return handle.read(4) == EXR_MAGIC
    except OSError:
        return False


def atomic_json(filename, payload):
    filename = Path(filename)
    temporary = filename.with_name(filename.name + ".tmp")
    temporary.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.replace(temporary, filename)


def validate_settings(raw):
    if not isinstance(raw, dict):
        raise ValueError("Render settings must be a JSON object.")
    width = raw.get("width", 1920)
    height = raw.get("height", 1080)
    fps = raw.get("fps", 30)
    samples = raw.get("samples", 128)
    frame_count = raw.get("frameCount")
    if any(isinstance(v, bool) or not isinstance(v, int) for v in (width, height, fps, samples, frame_count)):
        raise ValueError("Width, height, FPS, samples and frameCount must be integers.")
    if width < 64 or height < 64 or width > 8192 or height > 8192 or width * height > 33_554_432:
        raise ValueError("Resolution must be 64..8192 and at most 32 megapixels.")
    if fps < 1 or fps > 120:
        raise ValueError("FPS must be 1..120.")
    if samples < 16 or samples > 4096:
        raise ValueError("Samples must be 16..4096.")
    if frame_count < 1 or frame_count > MAX_FRAMES:
        raise ValueError("Frame count must be 1..200,000.")
    return {"width": width, "height": height, "fps": fps, "samples": samples, "frameCount": frame_count}


def enum_values(owner, property_name):
    try:
        prop = owner.bl_rna.properties[property_name]
        return {item.identifier for item in prop.enum_items}
    except Exception:
        return set()


def configure_exr_output(scene):
    image_settings = scene.render.image_settings
    multi_layer_category = False
    if hasattr(image_settings, "media_type"):
        try:
            image_settings.media_type = "MULTI_LAYER_IMAGE"
            multi_layer_category = image_settings.media_type == "MULTI_LAYER_IMAGE"
        except Exception:
            multi_layer_category = False
    selected = None
    multilayer = False
    if multi_layer_category:
        # Blender 5 exposes OPEN_EXR for the multi-layer image category, but
        # some packaged builds reject it dynamically and still accept the legacy enum.
        try:
            image_settings.file_format = "OPEN_EXR"
            selected = "OPEN_EXR"
            multilayer = True
        except Exception:
            pass
    if selected is None:
        try:
            image_settings.file_format = "OPEN_EXR_MULTILAYER"
            selected = "OPEN_EXR_MULTILAYER"
            multilayer = True
        except Exception:
            pass
    if selected is None:
        try:
            image_settings.file_format = "OPEN_EXR"
            selected = "OPEN_EXR"
            multilayer = False
        except Exception as error:
            raise RuntimeError("This Blender build exposes no assignable OpenEXR output format.") from error
    image_settings.color_depth = "16"
    image_settings.color_mode = "RGBA"
    try:
        image_settings.exr_codec = "ZIP"
    except Exception:
        pass
    scene.render.use_file_extension = True
    return "OPEN_EXR multi-layer" if multilayer else "OPEN_EXR single-layer", multilayer


def choose_gpu_device(bpy, scene):
    addon = bpy.context.preferences.addons.get("cycles")
    if addon is None:
        scene.cycles.device = "CPU"
        return "CPU", "Cycles preferences are unavailable; using CPU."
    preferences = addon.preferences
    for backend in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"):
        try:
            preferences.compute_device_type = backend
            preferences.get_devices()
            devices = list(preferences.devices)
            selected = [device for device in devices if getattr(device, "type", "") == backend]
            if not selected:
                continue
            for device in devices:
                device.use = device in selected
            scene.cycles.device = "GPU"
            names = ", ".join(str(getattr(device, "name", backend)) for device in selected)
            return backend, names or backend
        except Exception:
            continue
    scene.cycles.device = "CPU"
    return "CPU", "No compatible Cycles GPU backend was detected; using CPU."


def render_with_device_fallback(bpy, scene, temporary_path, device):
    addon = bpy.context.preferences.addons.get("cycles")
    preferences = addon.preferences if addon is not None else None
    attempted = []
    if preferences is not None and device != "CPU":
        order = [device] + [backend for backend in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL") if backend != device]
        for backend in order:
            try:
                preferences.compute_device_type = backend
                preferences.get_devices()
                devices = list(preferences.devices)
                selected = [item for item in devices if getattr(item, "type", "") == backend]
                if not selected:
                    continue
                for item in devices:
                    item.use = item in selected
                scene.cycles.device = "GPU"
                attempted.append(backend)
                bpy.ops.render.render(write_still=True)
                if valid_exr(temporary_path):
                    names = ", ".join(str(getattr(item, "name", backend)) for item in selected)
                    return backend + " · " + (names or backend)
            except Exception as error:
                print("KINETIX_CYCLES_TIMELINE_GPU_FALLBACK:" + backend + ":" + str(error), flush=True)
            try:
                os.remove(temporary_path)
            except OSError:
                pass
    scene.cycles.device = "CPU"
    bpy.ops.render.render(write_still=True)
    if not valid_exr(temporary_path):
        raise RuntimeError("Cycles did not create a valid OpenEXR frame.")
    return "CPU (GPU fallback)" if attempted else "CPU"


def make_material(bpy, image):
    material = bpy.data.materials.new("Kinetix Timeline · Baked Canvas Frame")
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()
    texture = nodes.new("ShaderNodeTexImage")
    texture.name = "Kinetix Canvas Timeline Frame"
    texture.image = image
    texture.interpolation = "Linear"
    texture.extension = "CLIP"
    emission = nodes.new("ShaderNodeEmission")
    emission.inputs["Strength"].default_value = 1.0
    transparent = nodes.new("ShaderNodeBsdfTransparent")
    mix = nodes.new("ShaderNodeMixShader")
    output = nodes.new("ShaderNodeOutputMaterial")
    links.new(texture.outputs["Color"], emission.inputs["Color"])
    links.new(texture.outputs["Alpha"], mix.inputs[0])
    links.new(transparent.outputs["BSDF"], mix.inputs[1])
    links.new(emission.outputs["Emission"], mix.inputs[2])
    links.new(mix.outputs["Shader"], output.inputs["Surface"])
    return material


def make_scene(bpy, width, height, fps, samples):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.fps = fps
    scene.render.fps_base = 1.0
    scene.render.film_transparent = True
    output_format, multilayer = configure_exr_output(scene)
    scene.render.filepath = "//frame_000001.exr"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.005
    try:
        scene.cycles.use_denoising = False
    except Exception:
        pass
    try:
        scene.view_settings.view_transform = "Standard"
    except Exception:
        pass
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "METERS"
    scene.unit_settings.scale_length = 1.0

    aspect = width / float(height)
    half_height = 1.0
    half_width = aspect
    mesh = bpy.data.meshes.new("Kinetix Timeline Frame Mesh")
    mesh.from_pydata([
        (-half_width, -half_height, 0.0),
        (half_width, -half_height, 0.0),
        (half_width, half_height, 0.0),
        (-half_width, half_height, 0.0),
    ], [], [(0, 1, 2, 3)])
    mesh.update()
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for polygon in mesh.polygons:
        for loop_index, uv in zip(polygon.loop_indices, ((0, 0), (1, 0), (1, 1), (0, 1))):
            uv_layer.data[loop_index].uv = uv
    obj = bpy.data.objects.new("Kinetix Full Timeline Composite", mesh)
    scene.collection.objects.link(obj)

    camera_data = bpy.data.cameras.new("Kinetix Timeline Camera")
    camera_data.type = "ORTHO"
    camera_data.ortho_scale = half_width * 2.0
    camera = bpy.data.objects.new("Kinetix Timeline Camera", camera_data)
    scene.collection.objects.link(camera)
    camera.location = (0.0, 0.0, 3.0)
    camera.rotation_euler = (0.0, 0.0, 0.0)
    scene.camera = camera
    return scene, obj


def self_test():
    settings = validate_settings({"width": 128, "height": 72, "fps": 30, "samples": 16, "frameCount": 3})
    assert settings["frameCount"] == 3
    for payload in (
        {"width": 0, "height": 72, "fps": 30, "samples": 16, "frameCount": 3},
        {"width": 128, "height": 72, "fps": 30, "samples": 0, "frameCount": 3},
        {"width": 128, "height": 72, "fps": 30, "samples": 16, "frameCount": 0},
    ):
        try:
            validate_settings(payload)
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid timeline Cycles settings were accepted.")
    print("Cycles timeline renderer self-test passed.")


def render_timeline(bpy, input_dir, output_dir, settings):
    input_dir = Path(input_dir).resolve()
    output_dir = Path(output_dir).resolve()
    width, height = settings["width"], settings["height"]
    frame_count = settings["frameCount"]
    fps = settings["fps"]
    samples = settings["samples"]
    input_frames = [input_dir / ("frame_{:06d}.png".format(index)) for index in range(1, frame_count + 1)]
    missing = [str(item.name) for item in input_frames if not valid_png(item)]
    if missing:
        raise RuntimeError("Missing or invalid Canvas-rendered timeline PNG frame(s): " + ", ".join(missing[:12]))

    exr_dir = output_dir
    preview_dir = output_dir / "Preview-PNG"
    preview_dir.mkdir(parents=True, exist_ok=True)
    output_dir.mkdir(parents=True, exist_ok=True)

    input_hashes = [sha256_file(item) for item in input_frames]
    job_payload = {
        "inputFrameSha256": input_hashes,
        "resolution": [width, height],
        "fps": fps,
        "samples": samples,
        "frameCount": frame_count,
        "renderer": "Blender Cycles",
        "timelineBridge": "Kinetix Canvas 2D/2.5D full-frame composite baked to image sequence",
        "blenderVersion": bpy.app.version_string,
        "deviceBackend": selected_device,
        "deviceName": device_name,
        "outputFormat": output_format,
        "multiLayerExr": multilayer,
    }
    job_hash = hashlib.sha256(json.dumps(job_payload, sort_keys=True).encode("utf-8")).hexdigest()
    manifest_path = output_dir / "Kinetix-Cycles-Timeline-Manifest.json"
    previous = {}
    try:
        previous = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        previous = {}
    resume = previous.get("jobHash") == job_hash
    completed = set()
    frame_render_devices = {}
    if resume:
        previous_devices = previous.get("frameRenderDevices", {})
        for index in range(1, frame_count + 1):
            frame_path = exr_dir / ("frame_{:06d}.exr".format(index))
            if valid_exr(frame_path):
                completed.add(index)
                if isinstance(previous_devices, dict) and str(index) in previous_devices:
                    frame_render_devices[str(index)] = str(previous_devices[str(index)])

    scene, plane = make_scene(bpy, width, height, fps, samples)
    output_format, multilayer = configure_exr_output(scene)
    selected_device, device_name = choose_gpu_device(bpy, scene)
    image = bpy.data.images.load(str(input_frames[0]), check_existing=False)
    try:
        image.colorspace_settings.name = "sRGB"
    except Exception:
        pass
    plane.data.materials.append(make_material(bpy, image))
    scene.camera.data.lens = 50

    manifest = {
        "format": "KinetixCyclesTimelineSequence",
        "version": 1,
        "renderer": "Blender Cycles",
        "timelineBridge": "Kinetix Canvas 2D/2.5D composite → image emission surface → Cycles",
        "timelineContent": "All visible/unmuted tracks, clip transforms, keyframes, masks, native transitions and editor effects already evaluated by Kinetix Canvas for every frame",
        "effectsExecutedIn": "Kinetix native Canvas 2D/2.5D compositor before Cycles",
        "effectsTranslatedToCyclesNodes": False,
        "inputFrameCount": frame_count,
        "inputFrameSha256": input_hashes,
        "jobHash": job_hash,
        "resolution": [width, height],
        "fps": fps,
        "samples": samples,
        "frameStart": 1,
        "frameEnd": frame_count,
        "totalFrames": frame_count,
        "outputFormat": output_format + " · 16-bit RGBA ZIP",
        "multiLayerExr": multilayer,
        "blenderVersion": bpy.app.version_string,
        "denoiser": "Disabled for the baked Canvas-composite pass",
        "denoisingEnabled": False,
        "renderDevice": selected_device,
        "detectedDevice": device_name,
        "frameRenderDevices": frame_render_devices,
        "completedFrames": sorted(completed),
        "renderedThisRun": 0,
        "skippedFrames": len(completed),
        "complete": False,
        "previewDirectory": "Preview-PNG",
        "previewComplete": False,
        "note": "This is a Cycles-rendered master of the complete Kinetix Canvas composite. The Canvas image already contains the editor's 2D layers/effects/transitions; those operations are not reconstructed as native Cycles compositor nodes.",
    }
    atomic_json(manifest_path, manifest)
    print("KINETIX_CYCLES_TIMELINE_PROGRESS:" + json.dumps({
        "stage": "starting", "totalFrames": frame_count, "completedFrames": len(completed),
        "percent": int(len(completed) * 100 / max(1, frame_count)),
    }), flush=True)

    rendered_now = 0
    for index, input_path in enumerate(input_frames, 1):
        preview_path = preview_dir / input_path.name
        if not preview_path.exists() or sha256_file(preview_path) != input_hashes[index - 1]:
            shutil.copy2(input_path, preview_path)
        if index in completed:
            continue
        image.filepath = str(input_path)
        image.reload()
        scene.render.filepath = str(exr_dir / (".frame_{:06d}.tmp.exr".format(index)))
        temporary = Path(scene.render.filepath)
        render_device = render_with_device_fallback(bpy, scene, temporary, selected_device)
        frame_render_devices[str(index)] = render_device
        manifest["frameRenderDevices"] = frame_render_devices
        manifest["renderDevice"] = render_device
        manifest["detectedDevice"] = device_name
        if not valid_exr(temporary):
            raise RuntimeError("Cycles did not create a valid EXR for frame " + str(index))
        destination = exr_dir / ("frame_{:06d}.exr".format(index))
        os.replace(temporary, destination)
        completed.add(index)
        rendered_now += 1
        manifest["completedFrames"] = sorted(completed)
        manifest["renderedThisRun"] = rendered_now
        manifest["skippedFrames"] = len(completed) - rendered_now
        atomic_json(manifest_path, manifest)
        percent = int(len(completed) * 100 / max(1, frame_count))
        progress = {
            "stage": "frame", "frame": index, "frameStart": 1, "frameEnd": frame_count,
            "totalFrames": frame_count, "completedFrames": len(completed), "percent": percent,
        }
        print("KINETIX_CYCLES_TIMELINE_PROGRESS:" + json.dumps(progress), flush=True)

    manifest["complete"] = len(completed) == frame_count
    manifest["previewComplete"] = all(valid_png(preview_dir / item.name) for item in input_frames)
    manifest["completedFrames"] = sorted(completed)
    manifest["renderedThisRun"] = rendered_now
    manifest["skippedFrames"] = frame_count - rendered_now
    device_values = sorted(set(frame_render_devices.values()))
    manifest["renderDevices"] = device_values
    manifest["renderDevice"] = device_values[0] if len(device_values) == 1 else ("Mixed devices" if device_values else selected_device)
    manifest["deviceName"] = device_name
    atomic_json(manifest_path, manifest)
    print("KINETIX_CYCLES_TIMELINE_RESULT:" + json.dumps(manifest, separators=(",", ":")), flush=True)
    if not manifest["complete"] or not manifest["previewComplete"]:
        raise RuntimeError("Timeline Cycles render did not complete all frames and previews.")
    return manifest


def main():
    parser = argparse.ArgumentParser(description="Render Kinetix full-timeline composite frames through Blender Cycles.")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--input-dir")
    parser.add_argument("--output-dir")
    parser.add_argument("--settings")
    blender_args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    args = parser.parse_args(blender_args)
    if args.self_test:
        self_test()
        return
    if not args.input_dir or not args.output_dir or not args.settings:
        parser.error("--input-dir, --output-dir and --settings are required.")
    settings = validate_settings(json.loads(args.settings))
    try:
        import bpy
    except ImportError as error:
        raise RuntimeError("Run this bridge with Blender's Python executable.") from error
    render_timeline(bpy, args.input_dir, args.output_dir, settings)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("KINETIX_CYCLES_TIMELINE_ERROR:" + str(error), file=sys.stderr, flush=True)
        traceback.print_exc()
        sys.exit(1)
