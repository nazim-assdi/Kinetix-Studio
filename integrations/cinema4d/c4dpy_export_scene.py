# -*- coding: utf-8 -*-
"""Export a Cinema 4D project through the installed c4dpy host into Kinetix scene JSON.

Usage:
    c4dpy.exe c4dpy_export_scene.py input.c4d output.k4dscene.json

The Cinema 4D runtime loads compatible installed plugins before this script starts.
The script evaluates objects with Current State to Object, then transfers evaluated
geometry, basic material color, UVs, cameras/lights metadata and sampled FieldLists.
No third-party plugin executable code is copied into Kinetix.
"""

import json
import math
import os
import sys
import traceback

import c4d


MAX_SOURCE_OBJECTS = 20000
MAX_MESHES = 12000
MAX_VERTICES_TOTAL = 8_000_000
MAX_VERTICES_PER_MESH = 2_000_000
MAX_FIELD_LISTS = 16
FIELD_RESOLUTION = (24, 24, 24)
FIELD_CHUNK_SIZE = 1024


def _float(value, fallback=0.0):
    try:
        result = float(value)
        if math.isfinite(result):
            return result
    except Exception:
        pass
    return float(fallback)


def _matrix_to_three(matrix):
    # Three.js Matrix4.fromArray consumes column-major matrix elements.
    return [
        _float(matrix.v1.x), _float(matrix.v1.y), _float(matrix.v1.z), 0.0,
        _float(matrix.v2.x), _float(matrix.v2.y), _float(matrix.v2.z), 0.0,
        _float(matrix.v3.x), _float(matrix.v3.y), _float(matrix.v3.z), 0.0,
        _float(matrix.off.x), _float(matrix.off.y), _float(matrix.off.z), 1.0,
    ]


def _walk(root):
    node = root
    while node:
        yield node
        child = node.GetDown()
        if child:
            for item in _walk(child):
                yield item
        node = node.GetNext()


def _find_material(obj):
    try:
        tag = obj.GetTag(c4d.Ttexture)
        material = tag.GetMaterial() if tag else None
        if material:
            color = material[c4d.MATERIAL_COLOR]
            return {
                "name": material.GetName(),
                "color": [_float(color.x, 0.8), _float(color.y, 0.8), _float(color.z, 0.8)],
                "roughness": 0.72,
                "metalness": 0.0,
            }
    except Exception:
        pass
    return {"name": "Default", "color": [0.72, 0.74, 0.78], "roughness": 0.72, "metalness": 0.0}


def _polygon_meshes(obj, source_name, warning_list, budget):
    """Return evaluated polygon meshes from one original object."""
    meshes = []
    try:
        settings = c4d.BaseContainer()
        settings[c4d.MDATA_CURRENTSTATETOOBJECT_BUILDFLAGS] = c4d.BUILDFLAGS_EXPORTONLY
        evaluated = c4d.utils.SendModelingCommand(
            command=c4d.MCOMMAND_CURRENTSTATETOOBJECT,
            list=[obj],
            mode=c4d.MODELINGCOMMANDMODE_ALL,
            bc=settings,
            doc=budget["doc"],
            flags=c4d.MODELINGCOMMANDFLAGS_NONE
        )
    except Exception as error:
        warning_list.append(source_name + ": Current State to Object failed: " + str(error))
        return meshes

    if not evaluated:
        # Existing editable polygon objects can be exported without a conversion.
        if obj.CheckType(c4d.Opolygon):
            evaluated = [obj]
        else:
            return meshes

    def visit(node, suffix):
        if len(meshes) >= MAX_MESHES:
            raise RuntimeError("Cinema 4D scene exceeds the Kinetix mesh safety limit.")
        if not node.CheckType(c4d.Opolygon):
            child = node.GetDown()
            while child:
                visit(child, suffix + "/" + child.GetName())
                child = child.GetNext()
            return

        point_count = node.GetPointCount()
        polygon_count = node.GetPolygonCount()
        if point_count < 3 or polygon_count < 1:
            return
        if point_count > MAX_VERTICES_PER_MESH:
            warning_list.append(source_name + ": skipped mesh over 2 million source points.")
            return

        mg = node.GetMg()
        points = node.GetAllPoints()
        polygons = node.GetAllPolygons()
        uv_tag = node.GetTag(c4d.Tuvw)
        uv_samples = []
        if uv_tag:
            for polygon_index in range(polygon_count):
                try:
                    uv_samples.append(uv_tag.GetSlow(polygon_index))
                except Exception:
                    uv_samples.append(None)
        else:
            uv_samples = [None] * polygon_count

        output_positions = []
        output_uvs = []
        output_indices = []
        vertex_index = 0
        for polygon_index, polygon in enumerate(polygons):
            source_indices = [polygon.a, polygon.b, polygon.c]
            uv_data = uv_samples[polygon_index]
            if polygon.d != polygon.c:
                source_indices.append(polygon.d)
            triangles = [(0, 1, 2)] if len(source_indices) == 3 else [(0, 1, 2), (0, 2, 3)]
            for triangle in triangles:
                for corner in triangle:
                    source_index = source_indices[corner]
                    world_point = mg.Mul(points[source_index])
                    output_positions.extend([
                        _float(world_point.x), _float(world_point.y), _float(world_point.z)
                    ])
                    uv = None
                    if uv_data:
                        key = ("a", "b", "c", "d")[corner]
                        try:
                            uv = uv_data[key]
                        except Exception:
                            uv = None
                    if uv is None:
                        output_uvs.extend([0.0, 0.0])
                    else:
                        output_uvs.extend([_float(uv.x), 1.0 - _float(uv.y)])
                    output_indices.append(vertex_index)
                    vertex_index += 1

        if vertex_index < 3:
            return
        if budget["vertices"] + vertex_index > MAX_VERTICES_TOTAL:
            raise RuntimeError("Cinema 4D scene exceeds the 8-million imported vertex safety limit.")
        budget["vertices"] += vertex_index
        material = _find_material(obj)
        meshes.append({
            "name": (source_name + ((" / " + suffix) if suffix else ""))[:240],
            "positions": output_positions,
            "uvs": output_uvs,
            "indices": output_indices,
            "material": material,
            "sourceType": "Cinema 4D evaluated polygon mesh",
            "sourceMatrix": _matrix_to_three(node.GetMg()),
        })

    for index, item in enumerate(evaluated):
        visit(item, "evaluated" if len(evaluated) > 1 else "")
    return meshes


def _iter_scene_objects(doc):
    root = doc.GetFirstObject()
    if root is None:
        return
    visited = 0
    # _walk already traverses each sibling chain and its descendants.
    for item in _walk(root):
        visited += 1
        if visited > MAX_SOURCE_OBJECTS:
            raise RuntimeError("Cinema 4D scene exceeds the 20,000 object safety limit.")
        yield item


def _bounds_from_meshes(meshes):
    values = [position for mesh in meshes for position in mesh["positions"]]
    if not values:
        return [-100.0, -100.0, -100.0], [100.0, 100.0, 100.0]
    mins = [min(values[axis::3]) for axis in range(3)]
    maxs = [max(values[axis::3]) for axis in range(3)]
    for axis in range(3):
        if maxs[axis] - mins[axis] < 0.001:
            mins[axis] -= 0.5
            maxs[axis] += 0.5
        padding = (maxs[axis] - mins[axis]) * 0.04
        mins[axis] -= padding
        maxs[axis] += padding
    return mins, maxs


def _find_field_lists(objects, warning_list):
    found = []
    for obj in objects:
        if len(found) >= MAX_FIELD_LISTS:
            warning_list.append("Only the first 16 native FieldList parameters were sampled.")
            break
        try:
            description = obj.GetDescription(c4d.DESCFLAGS_DESC_0)
            for desc_bc, desc_id, _group_id in description:
                try:
                    if desc_bc.GetInt32(c4d.DESC_DATATYPE) != c4d.CUSTOMDATATYPE_FIELDLIST:
                        continue
                    field_list = obj[desc_id]
                    if isinstance(field_list, c4d.FieldList):
                        name = desc_bc.GetString(c4d.DESC_NAME) or str(desc_id)
                        found.append((obj, name, field_list))
                        if len(found) >= MAX_FIELD_LISTS:
                            break
                except Exception:
                    continue
        except Exception:
            continue
    return found


def _sample_field_lists(field_lists, bounds, warning_list):
    if not field_lists:
        return []
    try:
        mograph = c4d.modules.mograph
        nx, ny, nz = FIELD_RESOLUTION
        total = nx * ny * nz
        minimum, maximum = bounds
        positions = []
        for index in range(total):
            x = index % nx
            y = (index // nx) % ny
            z = index // (nx * ny)
            positions.append(c4d.Vector(
                minimum[0] + (maximum[0] - minimum[0]) * x / float(nx - 1),
                minimum[1] + (maximum[1] - minimum[1]) * y / float(ny - 1),
                minimum[2] + (maximum[2] - minimum[2]) * z / float(nz - 1)
            ))
        output_bakes = []
        for owner, field_name, field_list in field_lists:
            values_out = [0.0] * total
            try:
                for start in range(0, total, FIELD_CHUNK_SIZE):
                    block_positions = positions[start:min(total, start + FIELD_CHUNK_SIZE)]
                    inputs = mograph.FieldInput(block_positions, len(block_positions))
                    output = field_list.SampleListSimple(owner, inputs, c4d.FIELDSAMPLE_FLAG_VALUE)
                    block = output.GetBlock()
                    values = block._value
                    if values is None or len(values) != len(block_positions):
                        raise RuntimeError("Invalid FieldOutput value block.")
                    for offset, value in enumerate(values):
                        values_out[start + offset] = max(0.0, min(1.0, _float(value)))
                output_bakes.append({
                    "format": "kinetix-cinema4d-field-bake",
                    "version": 1,
                    "source": "Cinema 4D c4dpy FieldList.SampleListSimple",
                    "objectName": owner.GetName(),
                    "fieldListName": field_name,
                    "dimensions": [nx, ny, nz],
                    "bounds": {"min": minimum, "max": maximum},
                    "values": values_out,
                })
            except Exception as error:
                warning_list.append(owner.GetName() + " / " + field_name + ": FieldList sampling failed: " + str(error))
        return output_bakes
    except Exception as error:
        warning_list.append("Cinema 4D Field sampling is unavailable: " + str(error))
        return []


def _plugin_inventory():
    inventory = []
    try:
        plugins = c4d.plugins.FilterPluginList(c4d.PLUGINTYPE_ANY, True) or []
        for plugin in plugins[:512]:
            try:
                inventory.append({
                    "id": int(plugin.GetID()),
                    "name": str(plugin.GetName())[:160],
                })
            except Exception:
                continue
    except Exception:
        pass
    return inventory


def _scene_object_metadata(objects):
    """Transfer common non-mesh scene objects with their evaluated world transforms."""
    output = []
    for obj in objects:
        try:
            matrix = _matrix_to_three(obj.GetMg())
            name = (obj.GetName() or "Cinema 4D Object")[:240]
            if obj.CheckType(c4d.Olight):
                color = obj[c4d.LIGHT_COLOR]
                intensity = _float(obj[c4d.LIGHT_BRIGHTNESS], 1.0)
                output.append({
                    "name": name,
                    "kind": "light",
                    "matrix": matrix,
                    "color": [_float(color.x, 1.0), _float(color.y, 1.0), _float(color.z, 1.0)],
                    "intensity": max(0.0, min(10000.0, intensity)),
                    "sourceType": "Cinema 4D Light (point approximation)",
                })
            elif obj.CheckType(c4d.Ocamera):
                output.append({
                    "name": name,
                    "kind": "camera",
                    "matrix": matrix,
                    "fov": 50.0,
                    "sourceType": "Cinema 4D Camera (perspective approximation)",
                })
            elif obj.CheckType(c4d.Onull):
                output.append({
                    "name": name,
                    "kind": "group",
                    "matrix": matrix,
                    "sourceType": "Cinema 4D Null / Group",
                })
        except Exception:
            continue
    return output


def _export(source_path, output_path):
    warning_list = []
    doc = None
    try:
        flags = c4d.SCENEFILTER_OBJECTS | c4d.SCENEFILTER_MATERIALS
        doc = c4d.documents.LoadDocument(source_path, flags, None)
        if doc is None:
            raise RuntimeError("Cinema 4D could not load this project. Check file integrity, missing plug-ins and version compatibility.")

        meshes = []
        objects = list(_iter_scene_objects(doc))
        budget = {"doc": doc, "vertices": 0}
        for obj in objects:
            if len(meshes) >= MAX_MESHES:
                raise RuntimeError("Cinema 4D scene exceeds the 12,000 mesh safety limit.")
            name = obj.GetName() or "Cinema 4D Object"
            try:
                meshes.extend(_polygon_meshes(obj, name, warning_list, budget))
            except Exception as error:
                warning_list.append(name + ": " + str(error))
        minimum, maximum = _bounds_from_meshes(meshes)
        field_lists = _find_field_lists(objects, warning_list)
        field_bakes = _sample_field_lists(field_lists, (minimum, maximum), warning_list)
        scene_objects = _scene_object_metadata(objects)

        fps = int(doc.GetFps())
        start_frame = int(doc.GetMinTime().GetFrame(fps))
        end_frame = int(doc.GetMaxTime().GetFrame(fps))
        document_name = doc.GetDocumentName() or os.path.basename(source_path)
        result = {
            "format": "kinetix-cinema4d-scene",
            "version": 1,
            "sourceFile": os.path.basename(source_path),
            "documentName": document_name,
            "host": "Cinema 4D c4dpy",
            "hostVersion": int(c4d.GetC4DVersion()),
            "fps": max(1, fps),
            "startFrame": start_frame,
            "endFrame": max(start_frame, end_frame),
            "objectCount": len(objects),
            "meshCount": len(meshes),
            "vertexCount": budget["vertices"],
            "pluginRuntime": "Cinema 4D c4dpy process",
            "loadedPlugins": _plugin_inventory(),
            "meshes": meshes,
            "sceneObjects": scene_objects,
            "fieldBakes": field_bakes,
            "warnings": warning_list[:200],
        }
        with open(output_path, "w", encoding="utf-8") as output_file:
            json.dump(result, output_file, separators=(",", ":"), allow_nan=False)
        return result
    finally:
        if doc is not None:
            try:
                c4d.documents.KillDocument(doc)
            except Exception:
                pass


def _probe_runtime():
    """Exercise headless startup, native plugin discovery and polygon evaluation."""
    document = c4d.documents.BaseDocument()
    cube = c4d.BaseObject(c4d.Ocube)
    cube.SetName("Kinetix c4dpy QA Cube")
    document.InsertObject(cube)
    settings = c4d.BaseContainer()
    try:
        settings[c4d.MDATA_CURRENTSTATETOOBJECT_BUILDFLAGS] = c4d.BUILDFLAGS_EXPORTONLY
        evaluated = c4d.utils.SendModelingCommand(
            command=c4d.MCOMMAND_CURRENTSTATETOOBJECT,
            list=[cube],
            mode=c4d.MODELINGCOMMANDMODE_ALL,
            bc=settings,
            doc=document,
            flags=c4d.MODELINGCOMMANDFLAGS_NONE
        )
        if not evaluated or not evaluated[0].CheckType(c4d.Opolygon):
            raise RuntimeError("Headless Current State to Object did not produce polygon geometry.")
        polygon_count = int(evaluated[0].GetPolygonCount())
        if polygon_count < 1:
            raise RuntimeError("The test cube contains no polygons after evaluation.")
        return {
            "ok": True,
            "hostVersion": int(c4d.GetC4DVersion()),
            "pluginCount": len(_plugin_inventory()),
            "testPolygonCount": polygon_count,
            "pluginNames": [item["name"] for item in _plugin_inventory()[:128]],
        }
    finally:
        try:
            c4d.documents.KillDocument(document)
        except Exception:
            pass


if __name__ == "__main__":
    try:
        if len(sys.argv) == 2 and sys.argv[-1] == "--probe":
            print("KINETIX_C4D_PROBE:" + json.dumps(_probe_runtime(), separators=(",", ":")))
            sys.exit(0)
        if len(sys.argv) < 3:
            raise RuntimeError("Usage: c4dpy_export_scene.py input.c4d output.k4dscene.json | --probe")
        source_path = os.path.abspath(sys.argv[-2])
        output_path = os.path.abspath(sys.argv[-1])
        if not os.path.isfile(source_path):
            raise RuntimeError("The selected Cinema 4D project file does not exist.")
        _export(source_path, output_path)
        print("KINETIX_C4D_IMPORT_OK")
    except Exception as error:
        print("KINETIX_C4D_IMPORT_ERROR: " + str(error))
        traceback.print_exc()
        sys.exit(2)
