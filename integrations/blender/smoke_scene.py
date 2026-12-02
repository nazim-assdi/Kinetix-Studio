#!/usr/bin/env python3
"""Create a tiny animated, PBR-lit GLB for the Cycles bridge CI smoke test."""

import os
import sys
import traceback

import bpy
from mathutils import Vector


def enable_gltf_exporter():
    try:
        import addon_utils
        for addon_name in ("io_scene_gltf2", "bl_ext.blender_org.io_scene_gltf2"):
            try:
                addon_utils.enable(addon_name, default_set=False, persistent=True)
            except Exception:
                continue
    except Exception:
        pass
    if not hasattr(bpy.ops.export_scene, "gltf"):
        raise RuntimeError("The Blender glTF 2.0 exporter is unavailable.")


def main():
    if "--" not in sys.argv:
        raise RuntimeError("Expected a GLB output path after --.")
    args = sys.argv[sys.argv.index("--") + 1:]
    if not args:
        raise RuntimeError("Missing GLB output path.")
    output_path = os.path.abspath(args[0])
    os.makedirs(os.path.dirname(output_path), exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    enable_gltf_exporter()
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "METERS"
    scene.unit_settings.scale_length = 1.0
    scene.render.fps = 24
    scene.frame_start = 1
    scene.frame_end = 2

    bpy.ops.mesh.primitive_cube_add(size=1.5, location=(0, 0, 0))
    cube = bpy.context.object
    cube.name = "Kinetix Cycles Smoke Cube"
    material = bpy.data.materials.new("Kinetix Cycles PBR Gold")
    material.diffuse_color = (0.72, 0.28, 0.06, 1.0)
    material.use_nodes = True
    principled = material.node_tree.nodes.get("Principled BSDF")
    if principled:
        principled.inputs["Base Color"].default_value = (0.72, 0.28, 0.06, 1.0)
        principled.inputs["Metallic"].default_value = 0.65
        principled.inputs["Roughness"].default_value = 0.24
    cube.data.materials.append(material)
    cube.location = (-0.2, 0, 0)
    cube.keyframe_insert(data_path="location", frame=1)
    cube.location = (0.2, 0, 0)
    cube.keyframe_insert(data_path="location", frame=2)

    camera_data = bpy.data.cameras.new("Kinetix Smoke Camera")
    camera = bpy.data.objects.new("Kinetix Smoke Camera", camera_data)
    scene.collection.objects.link(camera)
    camera.location = (3.5, -5.0, 3.0)
    camera.rotation_euler = (Vector((0, 0, 0)) - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera_data.lens = 50
    scene.camera = camera

    light_data = bpy.data.lights.new("Kinetix Smoke Key", "AREA")
    light_data.energy = 900
    light_data.shape = "DISK"
    light_data.size = 4
    light = bpy.data.objects.new("Kinetix Smoke Key", light_data)
    scene.collection.objects.link(light)
    light.location = (2.5, -3.5, 4.5)
    light.rotation_euler = (Vector((0, 0, 0)) - light.location).to_track_quat("-Z", "Y").to_euler()

    scene.world = bpy.data.worlds.new("Kinetix Smoke World")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get("Background")
    if background:
        background.inputs["Color"].default_value = (0.18, 0.21, 0.28, 1.0)
        background.inputs["Strength"].default_value = 0.3

    scene.frame_set(1)
    result = bpy.ops.export_scene.gltf(
        filepath=output_path,
        export_format="GLB",
        export_animations=True,
        export_lights=True,
        export_cameras=True,
    )
    if "FINISHED" not in result or not os.path.isfile(output_path) or os.path.getsize(output_path) < 128:
        raise RuntimeError("Blender did not produce the animated GLB smoke scene.")
    print("KINETIX_CYCLES_SMOKE_GLB:" + output_path, flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("KINETIX_CYCLES_SMOKE_ERROR:" + str(error), flush=True)
        traceback.print_exc()
        sys.exit(1)
