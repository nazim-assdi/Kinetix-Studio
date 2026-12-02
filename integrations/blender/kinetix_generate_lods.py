#!/usr/bin/env python3
"""Create deterministic, separate GLB mesh LOD files with Blender's Decimate modifier.

LOD0 is copied byte-for-byte. Lower levels are generated from temporary mesh
copies, so source files and imported original mesh datablocks are not overwritten.
"""
import argparse
import hashlib
import json
import os
import shutil
import sys
import traceback
from pathlib import Path


def parse_ratios(value):
    try:
        ratios = [float(item.strip()) for item in value.split(",") if item.strip()]
    except ValueError as error:
        raise ValueError("LOD ratios must be comma-separated numbers.") from error
    if not ratios or any(not 0.01 <= ratio < 1.0 for ratio in ratios):
        raise ValueError("Every LOD ratio must be in the range 0.01..0.99.")
    if len(set(ratios)) != len(ratios):
        raise ValueError("LOD ratios must be unique.")
    return ratios


def self_test():
    assert parse_ratios("0.5, 0.25,0.125") == [0.5, 0.25, 0.125]
    for invalid in ("", "1", "0", "-0.2", "0.5,0.5", "hello"):
        try:
            parse_ratios(invalid)
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid LOD ratio list was accepted: " + invalid)
    print("Blender LOD generator self-test passed.")


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(4 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def triangle_count(mesh):
    try:
        mesh.calc_loop_triangles()
        return len(mesh.loop_triangles)
    except Exception:
        return 0


def export_scene(bpy, destination):
    operator = bpy.ops.export_scene.gltf
    supported = operator.get_rna_type().properties.keys()
    options = {
        "filepath": str(destination), "export_format": "GLB",
        "export_animations": True, "export_extras": True, "export_apply": True,
        "export_texcoords": True, "export_normals": True, "export_materials": "EXPORT",
        "use_selection": False,
    }
    operator(**{key: value for key, value in options.items() if key in supported})


def build_lod(bpy, mesh_objects, ratio, destination):
    original_meshes = []
    temporary_meshes = []
    before_triangles = 0
    after_triangles = 0
    try:
        for obj in mesh_objects:
            original = obj.data
            original_meshes.append((obj, original))
            original_triangles = triangle_count(original)
            before_triangles += original_triangles
            if original_triangles < 8:
                after_triangles += original_triangles
                continue
            working = original.copy()
            obj.data = working
            temporary_meshes.append(working)
            modifier = obj.modifiers.new(name="Kinetix LOD Decimate", type="DECIMATE")
            modifier.decimate_type = "COLLAPSE"
            modifier.ratio = ratio
            modifier.use_collapse_triangulate = False
            bpy.context.view_layer.objects.active = obj
            obj.select_set(True)
            with bpy.context.temp_override(
                object=obj, active_object=obj,
                selected_objects=[obj], selected_editable_objects=[obj],
            ):
                bpy.ops.object.modifier_apply(modifier=modifier.name)
            after_triangles += triangle_count(obj.data)
        export_scene(bpy, destination)
        return before_triangles, after_triangles
    finally:
        for obj, original in original_meshes:
            obj.data = original
            obj.select_set(False)
        for mesh in temporary_meshes:
            if mesh.users == 0:
                bpy.data.meshes.remove(mesh)


def main():
    parser = argparse.ArgumentParser(description="Generate separate, non-destructive GLB mesh LOD levels.")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--input")
    parser.add_argument("--output", help="Output directory.")
    parser.add_argument("--ratios", default="0.5,0.25,0.125")
    blender_args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    args = parser.parse_args(blender_args)
    if args.self_test:
        self_test()
        return
    if not args.input or not args.output:
        parser.error("--input and --output are required.")
    source = Path(args.input).resolve()
    output = Path(args.output).resolve()
    if not source.is_file() or source.suffix.lower() != ".glb":
        parser.error("Input must be an existing binary .glb file.")
    ratios = parse_ratios(args.ratios)
    if source == output or source in output.parents:
        raise ValueError("Output directory must not contain or overwrite the source GLB.")
    output.mkdir(parents=True, exist_ok=True)
    lod0 = output / "LOD0.glb"
    shutil.copy2(source, lod0)
    try:
        import bpy
    except ImportError as error:
        raise RuntimeError("Run this script with Blender: blender --background --python kinetix_generate_lods.py -- --input scene.glb --output lods") from error

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    mesh_objects = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    if not mesh_objects:
        raise RuntimeError("The input GLB contains no mesh objects to decimate.")
    levels = [{
        "level": 0, "file": "LOD0.glb", "ratio": 1.0,
        "triangles": sum(triangle_count(obj.data) for obj in mesh_objects),
        "sha256": sha256_file(lod0), "bytes": lod0.stat().st_size,
        "sourcePreservedByteForByte": True,
    }]
    for index, ratio in enumerate(ratios, 1):
        target = output / ("LOD{}.glb".format(index))
        original_count, result_count = build_lod(bpy, mesh_objects, ratio, target)
        if not target.is_file() or target.stat().st_size < 20:
            raise RuntimeError("Blender did not create a valid LOD GLB: " + target.name)
        levels.append({
            "level": index, "file": target.name, "ratio": ratio,
            "sourceTriangles": original_count, "triangles": result_count,
            "sha256": sha256_file(target), "bytes": target.stat().st_size,
            "method": "Blender Decimate COLLAPSE modifier on copied mesh datablocks",
        })
    manifest = {
        "format": "KinetixGLBLODSet", "version": 1,
        "sourceFile": source.name, "sourceSha256": sha256_file(source),
        "blenderVersion": bpy.app.version_string, "levels": levels,
        "note": "LOD levels are separate GLBs with a manifest. Runtime distance-based LOD switching is not included by this generator.",
    }
    temporary = output / "Kinetix-LOD-Manifest.json.tmp"
    temporary.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    os.replace(temporary, output / "Kinetix-LOD-Manifest.json")
    print("Generated {} GLB LOD levels in {}.".format(len(levels), output))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Kinetix LOD generation failed:", error, file=sys.stderr)
        traceback.print_exc()
        sys.exit(1)
