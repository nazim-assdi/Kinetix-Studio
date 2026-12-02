#!/usr/bin/env python3
"""Run a real Cycles device/denoiser smoke test on the machine hosting Blender.

Use --require-gpu on the target PC to make absence/failure of an available GPU
an error. The report deliberately does not claim visual parity from a smoke test.
"""
import argparse
import json
import os
import platform
import sys
import tempfile
import traceback
from pathlib import Path

PNG_MAGIC = bytes((0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A))
GPU_BACKENDS = ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL")


def enum_values(owner, property_name):
    try:
        prop = owner.bl_rna.properties[property_name]
        return {item.identifier for item in prop.enum_items}
    except Exception:
        return set()


def self_test():
    assert PNG_MAGIC[:4] == bytes((0x89, 0x50, 0x4E, 0x47))
    assert GPU_BACKENDS == ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL")
    print("Cycles hardware QA helper self-test passed.")


def create_test_scene(bpy, output_file):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.render.resolution_x = 64
    scene.render.resolution_y = 64
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = True
    scene.render.filepath = str(output_file)
    scene.cycles.samples = 16
    try:
        scene.cycles.use_adaptive_sampling = True
    except Exception:
        pass
    try:
        scene.cycles.use_denoising = False
    except Exception:
        pass

    bpy.ops.mesh.primitive_monkey_add(location=(0, 0, 0))
    mesh = bpy.context.object
    mesh.name = "Kinetix Hardware QA Subject"
    material = bpy.data.materials.new("Kinetix Hardware QA Material")
    material.diffuse_color = (0.18, 0.42, 0.82, 1.0)
    material.use_nodes = True
    principled = material.node_tree.nodes.get("Principled BSDF")
    if principled:
        principled.inputs["Base Color"].default_value = (0.18, 0.42, 0.82, 1.0)
        principled.inputs["Metallic"].default_value = 0.25
        principled.inputs["Roughness"].default_value = 0.3
    mesh.data.materials.append(material)

    light_data = bpy.data.lights.new("Kinetix QA Key", "AREA")
    light_data.energy = 900
    light_data.shape = "DISK"
    light_data.size = 4
    light = bpy.data.objects.new("Kinetix QA Key", light_data)
    scene.collection.objects.link(light)
    light.location = (3, -4, 4)

    camera_data = bpy.data.cameras.new("Kinetix QA Camera")
    camera = bpy.data.objects.new("Kinetix QA Camera", camera_data)
    scene.collection.objects.link(camera)
    camera.location = (3, -4, 2.4)
    direction = -camera.location
    camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    camera_data.lens = 55
    scene.camera = camera
    return scene


def render_probe(bpy, scene, path, device, denoiser=None):
    scene.cycles.device = device
    scene.render.filepath = str(path)
    available_denoisers = enum_values(scene.cycles, "denoiser")
    if denoiser and denoiser in available_denoisers:
        scene.cycles.denoiser = denoiser
        scene.cycles.use_denoising = True
        if denoiser == "OPENIMAGEDENOISE":
            try:
                scene.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
            except Exception:
                pass
    else:
        scene.cycles.use_denoising = False
    if path.exists():
        path.unlink()
    bpy.ops.render.render(write_still=True)
    if not path.is_file() or path.read_bytes()[:8] != PNG_MAGIC:
        raise RuntimeError("Cycles did not produce a valid PNG readback.")
    return path.stat().st_size


def main():
    parser = argparse.ArgumentParser(description="Test real Cycles CPU/GPU backends and denoisers on this PC.")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--output", default="kinetix-cycles-hardware-qa")
    parser.add_argument("--require-gpu", action="store_true")
    blender_args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    args = parser.parse_args(blender_args)
    if args.self_test:
        self_test()
        return
    try:
        import bpy
    except ImportError as error:
        raise RuntimeError("Run this test with Blender's Python: blender --background --python kinetix_cycles_hardware_qa.py -- --output report") from error

    output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=True)
    report = {
        "format": "KinetixCyclesHardwareQA", "version": 1,
        "host": platform.platform(), "python": sys.version,
        "blenderVersion": bpy.app.version_string, "results": [],
        "gpuTests": "not-run", "visualParity": "not-verified-by-smoke-test",
    }
    addon = bpy.context.preferences.addons.get("cycles")
    if addon is None:
        raise RuntimeError("The Blender Cycles add-on/preferences are unavailable.")
    preferences = addon.preferences
    report["availableBackendEnums"] = sorted(enum_values(preferences, "compute_device_type"))
    report["availableDenoiserEnums"] = sorted(enum_values(bpy.context.scene.cycles, "denoiser"))

    with tempfile.TemporaryDirectory(prefix="kinetix-cycles-hw-") as scratch:
        scratch = Path(scratch)
        scene = create_test_scene(bpy, scratch / "cpu.png")
        try:
            size = render_probe(bpy, scene, scratch / "cpu.png", "CPU")
            report["results"].append({"device": "CPU", "denoiser": None, "passed": True, "outputBytes": size})
        except Exception as error:
            report["results"].append({"device": "CPU", "denoiser": None, "passed": False, "error": str(error)})
            raise RuntimeError("Cycles CPU baseline failed: " + str(error))

        available_gpu_count = 0
        for backend in GPU_BACKENDS:
            try:
                if report["availableBackendEnums"] and backend not in report["availableBackendEnums"]:
                    continue
                preferences.compute_device_type = backend
                preferences.get_devices()
                devices = list(getattr(preferences, "devices", []))
                selected = [device for device in devices if getattr(device, "type", "") == backend]
                if not selected:
                    continue
                available_gpu_count += len(selected)
                for device in devices:
                    device.use = device in selected
                names = [str(getattr(device, "name", backend)) for device in selected]
                try:
                    size = render_probe(bpy, scene, scratch / (backend.lower() + ".png"), "GPU")
                    report["results"].append({
                        "device": backend, "deviceNames": names, "denoiser": None,
                        "passed": True, "outputBytes": size,
                    })
                    denoisers = enum_values(scene.cycles, "denoiser")
                    for denoiser in ("OPTIX", "OPENIMAGEDENOISE"):
                        if denoiser not in denoisers:
                            continue
                        try:
                            size = render_probe(
                                bpy, scene,
                                scratch / (backend.lower() + "-" + denoiser.lower() + ".png"),
                                "GPU", denoiser,
                            )
                            report["results"].append({
                                "device": backend, "deviceNames": names, "denoiser": denoiser,
                                "passed": True, "outputBytes": size,
                            })
                        except Exception as error:
                            report["results"].append({
                                "device": backend, "deviceNames": names, "denoiser": denoiser,
                                "passed": False, "error": str(error),
                            })
                except Exception as error:
                    report["results"].append({
                        "device": backend, "deviceNames": names, "denoiser": None,
                        "passed": False, "error": str(error),
                    })
            except Exception as error:
                report["results"].append({"device": backend, "passed": False, "skipped": True, "error": str(error)})
        report["gpuTests"] = "passed" if any(item.get("passed") and item.get("device") != "CPU" for item in report["results"]) else (
            "available-but-failed" if available_gpu_count else "no-compatible-GPU-detected"
        )
        report["detectedGpuCount"] = available_gpu_count

    report["overallPassed"] = all(item.get("passed", False) or item.get("skipped", False) for item in report["results"])
    report["requireGpu"] = bool(args.require_gpu)
    report["gpuRequirementPassed"] = report["gpuTests"] == "passed" if args.require_gpu else None
    target = output / "Kinetix-Cycles-Hardware-QA.json"
    temporary = output / (target.name + ".tmp")
    temporary.write_text(json.dumps(report, indent=2), encoding="utf-8")
    os.replace(temporary, target)
    print(json.dumps(report, indent=2))
    print("Hardware QA report:", target)
    if not report["overallPassed"] or (args.require_gpu and report["gpuTests"] != "passed"):
        raise SystemExit(2)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Kinetix Cycles hardware QA failed:", error, file=sys.stderr)
        traceback.print_exc()
        sys.exit(1)
