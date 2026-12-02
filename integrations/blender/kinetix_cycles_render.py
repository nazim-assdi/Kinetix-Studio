#!/usr/bin/env python3
"""Kinetix Studio — offline Blender Cycles scene renderer.

Input: an embedded-asset GLB exported by Kinetix 3D Studio.
Output: a resumable sequence of 16-bit multilayer OpenEXR frames plus a JSON render manifest.
"""

import json
import math
import hashlib
import os
import re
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


def try_set_enum(owner, property_name, candidate):
    try:
        setattr(owner, property_name, candidate)
        return getattr(owner, property_name) == candidate
    except Exception:
        return False


def configure_colour_management(scene):
    view_settings = scene.view_settings
    ocio_path = os.environ.get("OCIO", "").strip()
    ocio_text = ""
    if ocio_path and os.path.isfile(ocio_path):
        try:
            with open(ocio_path, "r", encoding="utf-8", errors="ignore") as handle:
                ocio_text = handle.read(2_000_000)
        except OSError:
            ocio_text = ""

    # The working-space role, not the presence of a named colourspace, proves
    # ACEScg. The Blender 5.x view_transform enum is "ACES 2.0", while older
    # OCIO view-name strings are not valid enum identifiers in that API.
    role_pattern = re.search(
        r"(?m)^\s*scene_linear\s*:\s*[\"']?([^#\s\"']+)",
        ocio_text,
    )
    role_match = role_pattern.group(1).strip() if role_pattern else None
    is_aces_config = role_match is not None and role_match.lower() in ("acescg", "lin_ap1_scene", "lin_ap1")

    if is_aces_config:
        # OCIO 2.5 ACES configs use a full view name in Blender 5.x.
        # Keep the view that Blender selected when loading the config.
        try:
            current_transform = str(view_settings.view_transform)
        except Exception:
            current_transform = ""
        if current_transform.startswith("ACES 2.0") or current_transform.startswith("ACES 1.3"):
            return "ACEScg scene-linear (verified external OCIO config)", current_transform

        for transform in (
            "ACES 2.0 - SDR 100 nits (Rec.709)",
            "ACES 1.3 - SDR-video",
        ):
            if try_set_enum(view_settings, "view_transform", transform):
                actual_transform = str(view_settings.view_transform)
                return "ACEScg scene-linear (verified external OCIO config)", actual_transform

    if try_set_enum(view_settings, "view_transform", "AgX"):
        return "Blender scene-linear (AgX display transform; not ACEScg)", "AgX"
    if try_set_enum(view_settings, "view_transform", "Standard"):
        return "Blender scene-linear (Standard display transform; not ACEScg)", "Standard"

    # Do not guess an enum value. Retain Blender's already valid default.
    try:
        current = str(view_settings.view_transform)
    except Exception:
        current = "default"
    return "Blender scene-linear (installed OCIO default; not ACEScg)", current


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


def assign_object_and_material_ids(scene):
    objects = sorted(
        (obj for obj in scene.objects if obj.type not in {"CAMERA", "LIGHT"}),
        key=lambda obj: (obj.name_full, obj.type),
    )
    for index, obj in enumerate(objects, 1):
        safe_set(obj, "pass_index", min(index, 32767))

    materials = sorted(
        (material for material in bpy.data.materials if material.users > 0),
        key=lambda material: material.name_full,
    )
    for index, material in enumerate(materials, 1):
        safe_set(material, "pass_index", min(index, 32767))
    return len(objects), len(materials)


def configure_light_groups(scene):
    created = set()
    assigned = []
    warnings = []
    try:
        for view_layer in scene.view_layers:
            collection = getattr(view_layer, "lightgroups", None)
            if collection is None:
                warnings.append("View layer {} does not expose Light Groups.".format(view_layer.name))
                continue

            existing = {item.name for item in collection}
            for obj in sorted((item for item in scene.objects if item.type == "LIGHT"), key=lambda item: item.name):
                group_name = "LG_" + obj.name.replace(" ", "_")[:48]
                if group_name not in existing:
                    added = False
                    try:
                        with bpy.context.temp_override(scene=scene, view_layer=view_layer):
                            result = bpy.ops.scene.view_layer_add_lightgroup(name=group_name)
                        added = "FINISHED" in result
                    except Exception as operator_error:
                        warnings.append("Light Group {} operator: {}".format(group_name, operator_error))
                    existing = {item.name for item in collection}
                    if not added and group_name not in existing:
                        add_method = getattr(collection, "add", None)
                        if callable(add_method):
                            try:
                                add_method(name=group_name)
                            except Exception as add_error:
                                warnings.append("Light Group {} collection add: {}".format(group_name, add_error))
                        existing = {item.name for item in collection}

                if group_name not in existing:
                    warnings.append("Light Group {} was not created in {}.".format(group_name, view_layer.name))
                    continue

                try:
                    # Blender's Light Group assignment lives on Object.lightgroup.
                    obj.lightgroup = group_name
                    assigned_value = str(obj.lightgroup)
                    if assigned_value == group_name:
                        created.add(group_name)
                        assigned.append({
                            "light": obj.name,
                            "lightGroup": group_name,
                            "viewLayer": view_layer.name,
                            "verified": True,
                        })
                    else:
                        warnings.append(
                            "Light {} assignment read back as {!r}, expected {!r}.".format(
                                obj.name, assigned_value, group_name
                            )
                        )
                except Exception as assignment_error:
                    warnings.append("Light {} assignment: {}".format(obj.name, assignment_error))

            if scene.world is not None:
                world_group = "LG_World"
                if world_group not in existing:
                    try:
                        with bpy.context.temp_override(scene=scene, view_layer=view_layer):
                            result = bpy.ops.scene.view_layer_add_lightgroup(name=world_group)
                        if "FINISHED" not in result:
                            raise RuntimeError("Light Group operator did not finish.")
                    except Exception as operator_error:
                        warnings.append("World Light Group operator: {}".format(operator_error))
                    existing = {item.name for item in collection}
                    if world_group not in existing:
                        add_method = getattr(collection, "add", None)
                        if callable(add_method):
                            try:
                                add_method(name=world_group)
                            except Exception as add_error:
                                warnings.append("World Light Group collection add: {}".format(add_error))
                        existing = {item.name for item in collection}
                if world_group in existing:
                    try:
                        scene.world.lightgroup = world_group
                        if str(scene.world.lightgroup) == world_group:
                            created.add(world_group)
                    except Exception as world_error:
                        warnings.append("World Light Group assignment: {}".format(world_error))
                update_passes = getattr(view_layer, "update_render_passes", None)
                if callable(update_passes):
                    try:
                        update_passes()
                    except Exception:
                        pass
    except Exception as error:
        warnings.append(str(error))
    return {
        "groups": sorted(created),
        "assignedLights": assigned,
        "warning": " | ".join(warnings) if warnings else None,
        "lightObjectCount": sum(1 for obj in scene.objects if obj.type == "LIGHT"),
    }


def configure_render_passes(scene):
    active = []
    flags = (
        "use_pass_z",
        "use_pass_position",
        "use_pass_uv",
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
        "use_pass_mist",
        "use_pass_vector",
        "use_pass_object_index",
        "use_pass_material_index",
        "use_pass_cryptomatte_object",
        "use_pass_cryptomatte_material",
        "use_pass_cryptomatte_asset",
    )
    for view_layer in scene.view_layers:
        for flag in flags:
            if safe_set(view_layer, flag, True):
                active.append(flag)
        safe_set(view_layer, "pass_cryptomatte_depth", 6)
        safe_set(view_layer, "pass_alpha_threshold", 0.0)
    return sorted(set(active))


def configure_exr_multilayer_output(scene):
    image_settings = scene.render.image_settings
    has_media_type = hasattr(image_settings, "media_type")
    if has_media_type:
        # Blender 5.0+ has the new Multi-Layer Image category. Some distro
        # builds still dynamically expose only the legacy format enum even
        # after this category is selected, so assignment is capability-probed.
        try:
            image_settings.media_type = "MULTI_LAYER_IMAGE"
        except Exception:
            pass

    selected_format = None
    if has_media_type:
        try:
            image_settings.file_format = "OPEN_EXR"
            selected_format = "OPEN_EXR"
        except Exception:
            # Blender 5.0.1 distribution builds may keep the legacy identifier.
            try:
                image_settings.file_format = "OPEN_EXR_MULTILAYER"
                selected_format = "OPEN_EXR_MULTILAYER"
            except Exception as legacy_error:
                raise RuntimeError(
                    "This Blender build cannot select multilayer OpenEXR. "
                    "Modern OPEN_EXR and legacy OPEN_EXR_MULTILAYER were both rejected."
                ) from legacy_error
    else:
        try:
            image_settings.file_format = "OPEN_EXR_MULTILAYER"
            selected_format = "OPEN_EXR_MULTILAYER"
        except Exception as legacy_error:
            raise RuntimeError(
                "This Blender 4.x build cannot select OPEN_EXR_MULTILAYER."
            ) from legacy_error

    image_settings.color_mode = "RGBA"
    image_settings.color_depth = "16"
    safe_set(image_settings, "exr_codec", "ZIP")
    scene.render.use_file_extension = True
    return "OpenEXR Multi-Layer 16-bit ZIP (" + str(selected_format) + ")"


def configure_denoiser(cycles):
    available = enum_values(cycles, "denoiser")
    if "OPENIMAGEDENOISE" in available:
        cycles.denoiser = "OPENIMAGEDENOISE"
        safe_set(cycles, "denoising_input_passes", "RGB_ALBEDO_NORMAL")
        safe_set(cycles, "denoising_prefilter", "ACCURATE")
        safe_set(cycles, "denoising_quality", "HIGH")
        safe_set(cycles, "denoising_use_gpu", False)
        safe_set(cycles, "use_denoising", True)
        return "OpenImageDenoise", True
    if "OPTIX" in available:
        cycles.denoiser = "OPTIX"
        safe_set(cycles, "denoising_use_gpu", True)
        safe_set(cycles, "use_denoising", True)
        return "OptiX", True
    safe_set(cycles, "use_denoising", False)
    return "Unavailable in this Blender build", False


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
    denoiser_name, denoiser_enabled = configure_denoiser(cycles)

    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    output_format = configure_exr_multilayer_output(scene)
    scene.render.threads_mode = "AUTO"
    return output_format, denoiser_name, denoiser_enabled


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
    addon = bpy.context.preferences.addons.get("cycles")
    preferences = addon.preferences if addon is not None else None
    attempted = []
    backend_order = ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL")

    if preferences is not None and device != "CPU":
        candidates = ([device] if device in backend_order else []) + [
            backend for backend in backend_order if backend != device
        ]
        for backend in candidates:
            try:
                preferences.compute_device_type = backend
                preferences.get_devices()
                devices = list(preferences.devices)
                selected = [
                    item for item in devices
                    if getattr(item, "type", "") == backend
                ]
                if not selected:
                    continue

                for item in devices:
                    item.use = item in selected
                scene.cycles.device = "GPU"
                attempted.append(backend)
                names = ", ".join(getattr(item, "name", backend) for item in selected)
                print(
                    "KINETIX_CYCLES_GPU_ATTEMPT: " + backend + " · " + names,
                    flush=True,
                )
                bpy.ops.render.render(write_still=True)
                return backend + " · " + names
            except Exception as gpu_error:
                print(
                    "KINETIX_CYCLES_GPU_FALLBACK: " + backend + " · " + str(gpu_error),
                    flush=True,
                )
                # Remove a partial GPU output before trying another backend.
                for candidate in (scene.render.filepath, scene.render.filepath + ".exr"):
                    if os.path.isfile(candidate):
                        try:
                            os.remove(candidate)
                        except OSError:
                            pass

    scene.cycles.device = "CPU"
    try:
        bpy.ops.render.render(write_still=True)
    except Exception as cpu_error:
        raise RuntimeError(
            "All supported Cycles GPU backends failed and CPU rendering also failed: "
            + str(cpu_error)
        ) from cpu_error
    return "CPU (GPU fallback)" if attempted else "CPU"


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


def valid_exr(path):
    if not os.path.isfile(path) or os.path.getsize(path) < 128:
        return False
    try:
        with open(path, "rb") as handle:
            return handle.read(4) == b"\x76\x2f\x31\x01"
    except OSError:
        return False


def atomic_write_json(path, value):
    temporary = path + ".writing"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(value, handle, indent=2)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temporary, path)


def render_single_frame(scene, device, destination):
    temporary = destination + ".partial.exr"
    if os.path.exists(temporary):
        os.remove(temporary)
    previous_extension_setting = scene.render.use_file_extension
    scene.render.use_file_extension = False
    scene.render.filepath = temporary
    try:
        actual = render_with_device_fallback(scene, device)
    except Exception:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
    finally:
        scene.render.use_file_extension = previous_extension_setting
    if not valid_exr(temporary):
        if os.path.exists(temporary):
            os.remove(temporary)
        raise RuntimeError("Cycles did not produce a valid OpenEXR frame: " + os.path.basename(destination))
    os.replace(temporary, destination)
    return actual


def valid_png(path):
    if not os.path.isfile(path) or os.path.getsize(path) < 32:
        return False
    try:
        with open(path, "rb") as handle:
            return handle.read(8) == b"\x89PNG\r\n\x1a\n"
    except OSError:
        return False


def save_display_png_from_exr(exr_path, png_path, scene):
    temporary = png_path + ".partial.png"
    if os.path.exists(temporary):
        os.remove(temporary)
    image = None
    settings = scene.render.image_settings
    previous = {
        "file_format": settings.file_format,
        "media_type": getattr(settings, "media_type", None),
        "color_mode": settings.color_mode,
        "color_depth": settings.color_depth,
        "compression": getattr(settings, "compression", None),
        "use_file_extension": scene.render.use_file_extension,
    }
    try:
        image = bpy.data.images.load(exr_path, check_existing=False)
        if hasattr(settings, "media_type"):
            settings.media_type = "IMAGE"
        settings.file_format = "PNG"
        settings.color_mode = "RGBA"
        settings.color_depth = "8"
        safe_set(settings, "compression", 15)
        scene.render.use_file_extension = False
        image.save_render(filepath=temporary, scene=scene)
        if not valid_png(temporary):
            raise RuntimeError("Blender did not produce a valid display-referred PNG preview.")
        os.replace(temporary, png_path)
    finally:
        if previous["media_type"] is not None:
            settings.media_type = previous["media_type"]
        settings.file_format = previous["file_format"]
        settings.color_mode = previous["color_mode"]
        settings.color_depth = previous["color_depth"]
        if previous["compression"] is not None:
            safe_set(settings, "compression", previous["compression"])
        scene.render.use_file_extension = previous["use_file_extension"]
        if image is not None:
            try:
                bpy.data.images.remove(image)
            except Exception:
                pass
        if os.path.exists(temporary):
            try:
                os.remove(temporary)
            except OSError:
                pass


def main():
    input_path, output_directory, settings = parse_args()
    if not os.path.isfile(input_path):
        raise RuntimeError("The Kinetix GLB scene file does not exist.")
    if os.path.getsize(input_path) < 20:
        raise RuntimeError("The Kinetix GLB scene file is empty or incomplete.")
    if not os.path.isdir(output_directory):
        os.makedirs(output_directory, exist_ok=True)

    width = int(settings.get("width", 1920))
    height = int(settings.get("height", 1080))
    samples = int(settings.get("samples", 512))
    fps = int(settings.get("fps", 24))
    requested_start = settings.get("frameStart")
    requested_end = settings.get("frameEnd")
    if width < 64 or height < 64 or width > 8192 or height > 8192:
        raise RuntimeError("Render dimensions must be between 64 and 8192 pixels.")
    if width * height > 33_554_432:
        raise RuntimeError("The requested render exceeds the 32-megapixel safety limit.")
    if samples < 32 or samples > 4096:
        raise RuntimeError("Cycles samples must be between 32 and 4096.")
    if fps < 1 or fps > 120:
        raise RuntimeError("Render FPS must be between 1 and 120.")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    # GLB animation times are mapped to Blender frame numbers during import.
    # Set the requested FPS first so 24/30/60 FPS exports preserve timing.
    scene.render.fps = fps
    scene.render.fps_base = 1.0
    enable_gltf_importer()
    bpy.ops.import_scene.gltf(filepath=input_path)
    scene = bpy.context.scene
    # glTF 2.0 scene coordinates are meters. Keep all imported and generated
    # geometry in one explicit metric unit system without rescaling transforms.
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "METERS"
    scene.unit_settings.scale_length = 1.0
    object_id_count, material_id_count = assign_object_and_material_ids(scene)
    camera_status = frame_scene_if_needed(scene)
    lighting_status = add_studio_lights_if_needed(scene)
    light_group_report = configure_light_groups(scene)
    output_format, denoiser_name, denoiser_enabled = configure_cycles(scene, width, height, samples)
    active_passes = configure_render_passes(scene)
    colour_pipeline, display_transform = configure_colour_management(scene)

    # Determine the complete imported GLB animation span. Kinetix key times are
    # in seconds; the glTF importer maps them to Blender frame coordinates.
    animation_ranges = []
    for action in bpy.data.actions:
        try:
            begin, finish = action.frame_range
            if math.isfinite(begin) and math.isfinite(finish) and finish >= begin:
                animation_ranges.append((float(begin), float(finish)))
        except Exception:
            continue

    if requested_start is not None:
        frame_start = int(requested_start)
    elif animation_ranges:
        frame_start = max(1, int(math.floor(min(item[0] for item in animation_ranges))))
    else:
        frame_start = 1

    if requested_end is not None:
        frame_end = int(requested_end)
    elif animation_ranges:
        frame_end = max(frame_start, int(math.ceil(max(item[1] for item in animation_ranges))))
    else:
        frame_end = frame_start

    if frame_start < 1 or frame_end < frame_start:
        raise RuntimeError("Invalid Cycles frame range.")
    total_frames = frame_end - frame_start + 1
    if total_frames > 200_000:
        raise RuntimeError("Cycles animation exceeds the 200,000-frame safety limit.")

    scene.render.fps = fps
    scene.render.fps_base = 1.0
    scene.frame_start = frame_start
    scene.frame_end = frame_end
    scene.render.filepath = ""

    selected_device, device_name = choose_gpu_device(scene)
    current_device = selected_device

    # Fingerprint the source scene and all quality-critical render parameters.
    # Completed frames are reusable only when this identity matches exactly.
    digest = hashlib.sha256()
    with open(input_path, "rb") as source:
        for chunk in iter(lambda: source.read(4 * 1024 * 1024), b""):
            digest.update(chunk)
    ocio_config_sha256 = None
    ocio_config_path = os.environ.get("OCIO", "").strip()
    if ocio_config_path and os.path.isfile(ocio_config_path):
        ocio_digest = hashlib.sha256()
        with open(ocio_config_path, "rb") as ocio_file:
            for chunk in iter(lambda: ocio_file.read(1024 * 1024), b""):
                ocio_digest.update(chunk)
        ocio_config_sha256 = ocio_digest.hexdigest()

    try:
        view_exposure = float(scene.view_settings.exposure)
        view_gamma = float(scene.view_settings.gamma)
        view_look = str(scene.view_settings.look)
    except Exception:
        view_exposure, view_gamma, view_look = 0.0, 1.0, "default"

    output_root = os.path.abspath(output_directory)
    input_absolute = os.path.abspath(input_path)
    source_asset = None
    try:
        if os.path.commonpath((output_root, input_absolute)) == output_root:
            source_asset = os.path.relpath(input_absolute, output_root).replace(os.sep, "/")
    except ValueError:
        source_asset = None

    job_payload = {
        "sourceSha256": digest.hexdigest(),
        "sourceAsset": source_asset,
        "assetPackaging": "Embedded GLB scene assets" if source_asset else "External GLB input",
        "resolution": [width, height],
        "fps": fps,
        "frameStart": frame_start,
        "frameEnd": frame_end,
        "samples": samples,
        "engine": "CYCLES",
        "adaptiveThreshold": 0.005,
        "denoiser": denoiser_name,
        "denoisingEnabled": denoiser_enabled,
        "exrFormat": output_format,
        "deviceBackend": selected_device,
        "deviceName": device_name,
        "colourConfigSha256": ocio_config_sha256,
        "viewExposure": view_exposure,
        "viewGamma": view_gamma,
        "viewLook": view_look,
        "passes": active_passes,
        "lightGroups": light_group_report,
        "objectIdCount": object_id_count,
        "materialIdCount": material_id_count,
        "sceneUnits": {"system": "METRIC", "lengthUnit": "METERS", "metersPerUnit": 1.0},
        "colourPipeline": colour_pipeline,
        "displayTransform": display_transform,
        "blenderVersion": bpy.app.version_string,
    }
    job_hash = hashlib.sha256(json.dumps(job_payload, sort_keys=True).encode("utf-8")).hexdigest()
    manifest_path = os.path.join(output_directory, "Kinetix-Cycles-Manifest.json")
    previous = {}
    try:
        with open(manifest_path, "r", encoding="utf-8") as handle:
            previous = json.load(handle)
    except (OSError, ValueError):
        previous = {}

    matching_job = previous.get("jobHash") == job_hash
    completed_frames = set()
    if matching_job:
        for frame_value in previous.get("completedFrames", []):
            try:
                frame_number = int(frame_value)
                if frame_start <= frame_number <= frame_end:
                    frame_path = os.path.join(output_directory, "frame_{:06d}.exr".format(frame_number))
                    if valid_exr(frame_path):
                        completed_frames.add(frame_number)
            except (TypeError, ValueError):
                continue

    preview_directory = os.path.join(output_directory, "Preview-PNG")
    os.makedirs(preview_directory, exist_ok=True)
    preview_warnings = []

    manifest = {
        "format": "KinetixCyclesSequence",
        "version": 2,
        "jobHash": job_hash,
        "renderer": "Blender Cycles path tracer",
        "sourceSha256": digest.hexdigest(),
        "sourceAsset": source_asset,
        "assetPackaging": "Embedded GLB scene assets" if source_asset else "External GLB input",
        "blenderVersion": bpy.app.version_string,
        "renderDevice": selected_device,
        "detectedDevice": device_name,
        "resolution": [width, height],
        "fps": fps,
        "frameStart": frame_start,
        "frameEnd": frame_end,
        "totalFrames": total_frames,
        "samples": samples,
        "adaptiveSampling": bool(getattr(scene.cycles, "use_adaptive_sampling", False)),
        "adaptiveThreshold": 0.005,
        "denoiser": denoiser_name,
        "denoisingEnabled": denoiser_enabled,
        "denoisingPrefilter": "Accurate" if denoiser_enabled and denoiser_name == "OpenImageDenoise" else None,
        "outputDirectory": os.path.basename(output_directory),
        "deviceBackend": selected_device,
        "deviceName": device_name,
        "colourConfigSha256": ocio_config_sha256,
        "viewExposure": view_exposure,
        "viewGamma": view_gamma,
        "viewLook": view_look,
        "outputFormat": output_format + " per frame",
        "colourPipeline": colour_pipeline,
        "displayTransform": display_transform,
        "camera": camera_status,
        "lighting": lighting_status,
        "lightGroups": light_group_report,
        "objectIdCount": object_id_count,
        "materialIdCount": material_id_count,
        "sceneUnits": {
            "system": str(scene.unit_settings.system),
            "lengthUnit": str(scene.unit_settings.length_unit),
            "metersPerUnit": float(scene.unit_settings.scale_length),
        },
        "transparentFilm": bool(scene.render.film_transparent),
        "passes": active_passes,
        "completedFrames": sorted(completed_frames),
        "skippedFrames": 0,
        "failedFrame": None,
        "complete": False,
        "note": "Cycles-rendered 3D Studio animation sequence. This remains a 3D scene render, not a render of the complete Kinetix 2D video timeline.",
    }
    atomic_write_json(manifest_path, manifest)

    print("KINETIX_CYCLES_PROGRESS:" + json.dumps({
        "stage": "starting", "frameStart": frame_start, "frameEnd": frame_end,
        "totalFrames": total_frames, "completedFrames": len(completed_frames),
        "percent": int(len(completed_frames) * 100 / max(1, total_frames)),
        "outputDirectory": output_directory,
    }, separators=(",", ":")), flush=True)

    rendered_now = 0
    skipped_now = 0
    actual_devices = set()
    try:
        for frame_number in range(frame_start, frame_end + 1):
            frame_path = os.path.join(output_directory, "frame_{:06d}.exr".format(frame_number))
            if frame_number in completed_frames and valid_exr(frame_path):
                skipped_now += 1
                preview_path = os.path.join(preview_directory, "frame_{:06d}.png".format(frame_number))
                if not valid_png(preview_path):
                    try:
                        save_display_png_from_exr(frame_path, preview_path, scene)
                    except Exception as preview_error:
                        preview_warnings.append("Frame {} preview PNG: {}".format(frame_number, preview_error))
                print("KINETIX_CYCLES_PROGRESS:" + json.dumps({
                    "stage": "resume-skip", "frame": frame_number,
                    "frameStart": frame_start, "frameEnd": frame_end,
                    "totalFrames": total_frames,
                    "completedFrames": len(completed_frames),
                    "percent": int(len(completed_frames) * 100 / max(1, total_frames)),
                    "outputDirectory": output_directory,
                }, separators=(",", ":")), flush=True)
                continue

            scene.frame_set(frame_number)
            try:
                actual_device = render_single_frame(scene, current_device, frame_path)
                if actual_device.startswith("CPU"):
                    current_device = "CPU"
                else:
                    current_device = actual_device.split(" · ", 1)[0]
                actual_devices.add(actual_device)
            except Exception as render_error:
                manifest["failedFrame"] = frame_number
                atomic_write_json(manifest_path, manifest)
                raise RuntimeError("Cycles failed on frame {}: {}".format(frame_number, render_error))

            completed_frames.add(frame_number)
            rendered_now += 1
            preview_path = os.path.join(preview_directory, "frame_{:06d}.png".format(frame_number))
            try:
                save_display_png_from_exr(frame_path, preview_path, scene)
            except Exception as preview_error:
                preview_warnings.append("Frame {} preview PNG: {}".format(frame_number, preview_error))
            manifest["completedFrames"] = sorted(completed_frames)
            manifest["renderDevice"] = sorted(actual_devices)[-1] if actual_devices else current_device
            manifest["skippedFrames"] = skipped_now
            atomic_write_json(manifest_path, manifest)

            print("KINETIX_CYCLES_PROGRESS:" + json.dumps({
                "stage": "frame", "frame": frame_number,
                "frameStart": frame_start, "frameEnd": frame_end,
                "totalFrames": total_frames,
                "completedFrames": len(completed_frames),
                "percent": int(len(completed_frames) * 100 / max(1, total_frames)),
                "renderDevice": actual_device,
                "outputDirectory": output_directory,
            }, separators=(",", ":")), flush=True)

    except Exception:
        manifest["completedFrames"] = sorted(completed_frames)
        manifest["complete"] = False
        atomic_write_json(manifest_path, manifest)
        raise

    manifest["completedFrames"] = sorted(completed_frames)
    manifest["renderedThisRun"] = rendered_now
    manifest["skippedFrames"] = skipped_now
    manifest["renderDevice"] = (
        "Mixed: " + ", ".join(sorted(actual_devices)) if len(actual_devices) > 1
        else next(iter(actual_devices)) if actual_devices
        else "Reused validated frames"
    )
    manifest["complete"] = len(completed_frames) == total_frames and all(
        valid_exr(os.path.join(output_directory, "frame_{:06d}.exr".format(frame_number)))
        for frame_number in range(frame_start, frame_end + 1)
    )
    manifest["previewDirectory"] = os.path.basename(preview_directory)
    manifest["previewComplete"] = all(
        valid_png(os.path.join(preview_directory, "frame_{:06d}.png".format(frame_number)))
        for frame_number in range(frame_start, frame_end + 1)
    )
    manifest["previewWarnings"] = preview_warnings[-100:]
    if not manifest["complete"]:
        raise RuntimeError("Cycles sequence ended with missing or invalid frames.")
    atomic_write_json(manifest_path, manifest)

    print("KINETIX_CYCLES_RESULT:" + json.dumps(manifest, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("KINETIX_CYCLES_ERROR:" + str(error), flush=True)
        traceback.print_exc()
        sys.exit(1)
