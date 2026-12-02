#!/usr/bin/env python3
"""Kinetix Studio — offline Blender Cycles scene renderer.

Input: an embedded-asset GLB exported by Kinetix 3D Studio.
Output: one 16-bit multilayer OpenEXR frame plus a JSON render manifest.
"""

import json
import math
import os
import sys
import traceback

import bpy
from mathutils import Vector


def parse_args():
    if "--" not in sys.argv:
        raise RuntimeError("Expected GLB input, EXR output and render settings after --.")
    args = sys.argv[sys.argv.index("--") + 1:]
    if len(args) < 2:
        raise RuntimeError("Missing GLB input or OpenEXR output path.")
    settings = json.loads(args[2]) if len(args) > 2 else {}
    return os.path.abspath(args[0]), os.path.abspath(args[1]), settings


def safe_set(owner, name, value):
    if not hasattr(owner, name):
        return False
    try:
        setattr(owner, name, value)
        return True
    except Exception:
        return False


def enum_values(owner, property_name):
    try:
        prop = owner.bl_rna.properties[property_name]
        return {item.identifier for item in prop.enum_items}
    except Exception:
        return set()


def configure_colour_management(scene):
    view_settings = scene.view_settings
    available = enum_values(view_settings, "view_transform")
    ocio_path = os.environ.get("OCIO", "").strip()
    ocio_text = ""
    if ocio_path and os.path.isfile(ocio_path):
        try:
            with open(ocio_path, "r", encoding="utf-8", errors="ignore") as handle:
                ocio_text = handle.read(2_000_000)
        except OSError:
            ocio_text = ""

    # Only label the working space ACEScg when the OCIO config explicitly
    # assigns its scene_linear role to ACEScg. Merely listing a colour space
    # named ACEScg is not enough to prove the working-space role.
    role_match = None
    for line in ocio_text.splitlines():
        stripped = line.strip()
        if stripped.startswith("scene_linear:"):
            role_match = stripped.split(":", 1)[1].strip().strip("\"'")
            break
    is_aces_config = role_match is not None and "ACEScg" in role_match
    if is_aces_config:
        preferred = (
            "ACES 2.0 SDR-video",
            "ACES 1.0 SDR-video",
            "ACES 1.0 SDR-video (sRGB)",
        )
        selected = next((name for name in preferred if name in available), None)
        if selected:
            view_settings.view_transform = selected
            return "ACEScg scene-linear (external OCIO config)", selected

    if "AgX" in available:
        view_settings.view_transform = "AgX"
        return "Blender scene-linear (AgX display transform; not ACEScg)", "AgX"

    if available:
        selected = sorted(available)[0]
        view_settings.view_transform = selected
        return "Blender scene-linear (default OCIO display transform; not ACEScg)", selected

    return "Blender default colour management (not ACEScg)", "default"


def frame_scene_if_needed(scene):
    if scene.camera is not None:
        return "Imported camera"

    cameras = [obj for obj in scene.objects if obj.type == "CAMERA"]
    if cameras:
        scene.camera = cameras[0]
        return "Imported camera"

    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    renderable_types = {"MESH", "CURVE", "FONT", "META", "SURFACE"}
    for obj in scene.objects:
        if obj.type not in renderable_types:
            continue
        evaluated = obj.evaluated_get(depsgraph)
        try:
            points.extend(evaluated.matrix_world @ Vector(corner) for corner in evaluated.bound_box)
        except Exception:
            continue

    if points:
        minimum = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
        maximum = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
        center = (minimum + maximum) * 0.5
        radius = max((maximum - minimum).length * 0.5, 0.5)
    else:
        center = Vector((0.0, 0.0, 0.0))
        radius = 1.0

    camera_data = bpy.data.cameras.new("Kinetix Cycles Camera")
    camera = bpy.data.objects.new("Kinetix Cycles Camera", camera_data)
    scene.collection.objects.link(camera)
    camera_data.lens = 50
    camera_data.clip_start = max(0.001, radius / 10000.0)
    camera_data.clip_end = max(1000.0, radius * 100.0)
    camera.location = center + Vector((radius * 2.4, radius * 1.55, radius * 2.8))
    direction = center - camera.location
    camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = camera
    return "Auto-framed camera"


def add_studio_lights_if_needed(scene):
    existing_lights = [obj for obj in scene.objects if obj.type == "LIGHT"]
    if len(existing_lights) >= 2:
        return "Imported lights"

    # GLB exports from Kinetix commonly contain its default directional key
    # light. Add broad fill/rim area lights rather than treating that single
    # key as a complete studio rig.
    light_specs = (
        ("Kinetix Fill", (-4.0, 2.5, 2.0), (0.56, 0.72, 1.0), 620.0, 4.0),
        ("Kinetix Rim", (1.0, 4.0, -5.0), (0.76, 0.86, 1.0), 1050.0, 3.0),
    )
    existing_names = {obj.name for obj in existing_lights}
    for name, location, colour, energy, size in light_specs:
        if name in existing_names:
            continue
        data = bpy.data.lights.new(name, "AREA")
        data.energy = energy
        data.shape = "DISK"
        data.size = size
        data.color = colour
        obj = bpy.data.objects.new(name, data)
        scene.collection.objects.link(obj)
        obj.location = location
        obj.rotation_euler = (Vector((0.0, 0.5, 0.0)) - obj.location).to_track_quat("-Z", "Y").to_euler()

    if scene.world is None:
        scene.world = bpy.data.worlds.new("Kinetix Studio World")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get("Background") if scene.world.node_tree else None
    if background:
        background.inputs["Color"].default_value = (0.12, 0.14, 0.18, 1.0)
        background.inputs["Strength"].default_value = 0.22
    return "Imported key light with generated fill/rim lighting"


def configure_render_passes(scene):
    active = []
    for view_layer in scene.view_layers:
        flags = (
            "use_pass_z",
            "use_pass_normal",
            "use_pass_diffuse_color",
            "use_pass_diffuse_direct",
            "use_pass_diffuse_indirect",
            "use_pass_glossy_color",
            "use_pass_glossy_direct",
            "use_pass_glossy_indirect",
            "use_pass_transmission_color",
            "use_pass_transmission_direct",
            "use_pass_transmission_indirect",
            "use_pass_emit",
            "use_pass_environment",
            "use_pass_shadow",
            "use_pass_ambient_occlusion",
            "use_pass_vector",
            "use_pass_cryptomatte_object",
            "use_pass_cryptomatte_material",
            "use_pass_cryptomatte_asset",
        )
        for flag in flags:
            if safe_set(view_layer, flag, True):
                active.append(flag)
        safe_set(view_layer, "pass_cryptomatte_depth", 6)
    return sorted(set(active))


def configure_cycles(scene, width, height, samples):
    scene.render.engine = "CYCLES"
    cycles = scene.cycles
    cycles.samples = max(32, min(int(samples), 4096))
    safe_set(cycles, "use_adaptive_sampling", True)
    safe_set(cycles, "adaptive_threshold", 0.005)
    safe_set(cycles, "use_light_tree", True)
    safe_set(cycles, "adaptive_min_samples", 16)
    safe_set(cycles, "max_bounces", 12)
    safe_set(cycles, "diffuse_bounces", 4)
    safe_set(cycles, "glossy_bounces", 4)
    safe_set(cycles, "transmission_bounces", 8)
    safe_set(cycles, "transparent_max_bounces", 8)
    safe_set(cycles, "use_denoising", True)
    safe_set(cycles, "denoiser", "OPENIMAGEDENOISE")
    safe_set(cycles, "denoising_input_passes", "RGB_ALBEDO_NORMAL")
    safe_set(cycles, "denoising_prefilter", "ACCURATE")
    safe_set(cycles, "denoising_use_gpu", False)

    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "OPEN_EXR_MULTILAYER"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "16"
    safe_set(scene.render.image_settings, "exr_codec", "ZIP")
    scene.render.use_file_extension = True
    scene.render.threads_mode = "AUTO"


def choose_gpu_device(scene):
    addon = bpy.context.preferences.addons.get("cycles")
    if addon is None:
        return "CPU", "Cycles preferences are unavailable; using CPU."

    preferences = addon.preferences
    backend_order = ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL")
    for backend in backend_order:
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
            names = ", ".join(getattr(device, "name", backend) for device in selected)
            return backend, names or backend
        except Exception:
            continue

    scene.cycles.device = "CPU"
    return "CPU", "No supported Cycles GPU device found; using CPU."


def render_with_device_fallback(scene, device):
    if device == "CPU":
        scene.cycles.device = "CPU"
        bpy.ops.render.render(write_still=True)
        return "CPU"
    try:
        scene.cycles.device = "GPU"
        bpy.ops.render.render(write_still=True)
        return device
    except Exception as gpu_error:
        print("KINETIX_CYCLES_GPU_FALLBACK: " + str(gpu_error), flush=True)
        scene.cycles.device = "CPU"
        bpy.ops.render.render(write_still=True)
        return "CPU (GPU fallback)"


def enable_gltf_importer():
    try:
        import addon_utils
        addon_names = ("io_scene_gltf2", "bl_ext.blender_org.io_scene_gltf2")
        for addon_name in addon_names:
            try:
                addon_utils.enable(addon_name, default_set=False, persistent=True)
            except Exception:
                continue
    except Exception:
        pass
    if not hasattr(bpy.ops.import_scene, "gltf"):
        raise RuntimeError(
            "Blender's glTF 2.0 importer is unavailable. Enable/install the official glTF importer "
            "in Blender Preferences and try again."
        )


def main():
    input_path, output_path, settings = parse_args()
    if not os.path.isfile(input_path):
        raise RuntimeError("The Kinetix GLB scene file does not exist.")
    if os.path.getsize(input_path) < 20:
        raise RuntimeError("The Kinetix GLB scene file is empty or incomplete.")

    width = int(settings.get("width", 1920))
    height = int(settings.get("height", 1080))
    samples = int(settings.get("samples", 512))
    if width < 64 or height < 64 or width > 8192 or height > 8192:
        raise RuntimeError("Render dimensions must be between 64 and 8192 pixels.")
    if width * height > 33_554_432:
        raise RuntimeError("The requested render exceeds the 32-megapixel safety limit.")
    if samples < 32 or samples > 4096:
        raise RuntimeError("Cycles samples must be between 32 and 4096.")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    enable_gltf_importer()
    bpy.ops.import_scene.gltf(filepath=input_path)
    scene = bpy.context.scene
    camera_status = frame_scene_if_needed(scene)
    lighting_status = add_studio_lights_if_needed(scene)
    configure_cycles(scene, width, height, samples)
    active_passes = configure_render_passes(scene)
    colour_pipeline, display_transform = configure_colour_management(scene)
    scene.render.filepath = output_path
    scene.render.image_settings.file_format = "OPEN_EXR_MULTILAYER"
    scene.render.image_settings.color_depth = "16"
    scene.render.image_settings.color_mode = "RGBA"

    selected_device, device_name = choose_gpu_device(scene)
    actual_device = render_with_device_fallback(scene, selected_device)

    if not os.path.isfile(output_path):
        raise RuntimeError("Cycles exited without producing the requested EXR file.")
    if os.path.getsize(output_path) < 128:
        raise RuntimeError("Cycles produced an unexpectedly small OpenEXR file.")

    manifest = {
        "format": "KinetixCyclesRender",
        "version": 1,
        "renderer": "Blender Cycles path tracer",
        "blenderVersion": bpy.app.version_string,
        "renderDevice": actual_device,
        "detectedDevice": device_name,
        "resolution": [width, height],
        "samples": samples,
        "adaptiveSampling": bool(getattr(scene.cycles, "use_adaptive_sampling", False)),
        "denoiser": "OpenImageDenoise",
        "output": os.path.basename(output_path),
        "outputFormat": "OpenEXR Multilayer 16-bit ZIP",
        "colourPipeline": colour_pipeline,
        "displayTransform": display_transform,
        "camera": camera_status,
        "lighting": lighting_status,
        "passes": active_passes,
        "note": "This is a still-frame 3D scene render. It does not replace the 2D video timeline compositor.",
    }
    manifest_path = output_path + ".kinetix.json"
    with open(manifest_path, "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2)

    print("KINETIX_CYCLES_RESULT:" + json.dumps(manifest, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("KINETIX_CYCLES_ERROR:" + str(error), flush=True)
        traceback.print_exc()
        sys.exit(1)
