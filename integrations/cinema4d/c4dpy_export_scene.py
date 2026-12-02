# -*- coding: utf-8 -*-
"""Export a Cinema 4D project through the installed c4dpy host into Kinetix scene JSON.

Usage:
    c4dpy.exe c4dpy_export_scene.py input.c4d output.k4dscene.json

The Cinema 4D runtime loads compatible installed plugins before this script starts.
The script evaluates objects with Current State to Object, then transfers evaluated
geometry, basic material color, UVs, cameras/lights metadata and sampled FieldLists.
No third-party plugin executable code is copied into Kinetix.
"""

import base64
import json
import math
import os
import sys
import tempfile
import traceback

import c4d


MAX_SOURCE_OBJECTS = 20000
MAX_MESHES = 12000
MAX_VERTICES_TOTAL = 8_000_000
MAX_VERTICES_PER_MESH = 2_000_000
MAX_FIELD_LISTS = 16
MAX_ANIMATION_SAMPLES = 120
MAX_ANIMATION_OBJECTS = 512
FIELD_RESOLUTION = (24, 24, 24)
FIELD_CHUNK_SIZE = 1024
MAX_BAKED_TEXTURE_BYTES = 1_400_000
MAX_TOTAL_BAKED_TEXTURE_BYTES = 16_000_000
MAX_BAKED_MATERIALS = 48
BAKED_TEXTURE_SIZE = 256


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


def _safe_material_param(material, key, fallback=None):
    try:
        param_id = getattr(c4d, key, None)
        if param_id is not None:
            value = material[param_id]
            return fallback if value is None else value
    except Exception:
        pass
    return fallback


def _color3(value, fallback=(0.72, 0.74, 0.78)):
    try:
        return [_float(value.x, fallback[0]), _float(value.y, fallback[1]), _float(value.z, fallback[2])]
    except Exception:
        return [float(v) for v in fallback]



def _node_graph_inventory(material, warning_list):
    """Record renderer node-space IDs and node types for preservation/diagnostics; does not translate graphs."""
    result = []
    try:
        import maxon
        node_material = material.GetNodeMaterialReference()
        if node_material is None:
            return result
        spaces = (
            "net.maxon.nodespace.standard",
            "com.redshift3d.redshift4c4d.class.nodespace",
        )
        for space_id in spaces:
            try:
                if not node_material.HasSpace(space_id):
                    continue
                graph = node_material.GetGraph(space_id)
                if graph is None or graph.IsNullValue():
                    warning_list.append(material.GetName() + ": empty node graph in " + space_id)
                    continue
                root = graph.GetViewRoot()
                nodes = []
                for node in root.GetInnerNodes(mask=maxon.NODE_KIND.NODE, includeThis=False):
                    if len(nodes) >= 512:
                        break
                    try:
                        node_id = str(node.GetId())
                    except Exception:
                        node_id = "unknown"
                    try:
                        node_path = str(node.GetPath())
                    except Exception:
                        node_path = ""
                    nodes.append({"id": node_id[:240], "path": node_path[:512]})
                result.append({
                    "space": space_id,
                    "nodeCount": len(nodes),
                    "nodes": nodes,
                    "truncated": len(nodes) >= 512,
                })
            except Exception as error:
                warning_list.append(material.GetName() + ": could not inspect node graph " + space_id + ": " + str(error))
    except Exception:
        # maxon is available in supported modern C4D hosts; legacy hosts can still export standard materials.
        pass
    return result


def _bake_material_texture(doc, obj, texture_tag, material, warning_list, budget):
    """Bake the host-evaluated surface appearance to a bounded PNG data URI."""
    cache = budget.setdefault("material_cache", {})
    key = (id(obj), id(material))
    if key in cache:
        return cache[key]
    if budget.get("baked_material_count", 0) >= MAX_BAKED_MATERIALS:
        warning_list.append(material.GetName() + ": texture bake skipped after the material limit.")
        cache[key] = None
        return None
    bake_doc = None
    try:
        uvw_tag = obj.GetTag(c4d.Tuvw)
        settings = c4d.BaseContainer()
        settings[c4d.BAKE_TEX_WIDTH] = BAKED_TEXTURE_SIZE
        settings[c4d.BAKE_TEX_HEIGHT] = BAKED_TEXTURE_SIZE
        settings[c4d.BAKE_TEX_PIXELBORDER] = 4
        settings[c4d.BAKE_TEX_SURFACECOLOR] = True
        settings[c4d.BAKE_TEX_COLOR] = True
        settings[c4d.BAKE_TEX_LUMINANCE] = True
        settings[c4d.BAKE_TEX_ALPHA] = True
        settings[c4d.BAKE_TEX_TRANSPARENCY] = True
        settings[c4d.BAKE_TEX_NO_GI] = True
        settings[c4d.BAKE_TEX_SHOW_STATUS] = False
        bake_doc, init_error = c4d.utils.InitBakeTexture(
            doc, [texture_tag], [uvw_tag], None, settings, None
        )
        if bake_doc is None or init_error != c4d.utils.BAKE_TEX_ERR_NONE:
            raise RuntimeError("InitBakeTexture failed with code " + str(init_error))
        bitmap = c4d.bitmaps.BaseBitmap()
        bitmap.Init(BAKED_TEXTURE_SIZE, BAKED_TEXTURE_SIZE, 32)
        bake_error = c4d.utils.BakeTexture(bake_doc, settings, bitmap, None, None)
        if bake_error != c4d.utils.BAKE_TEX_ERR_NONE:
            raise RuntimeError("BakeTexture failed with code " + str(bake_error))
        fd, image_path = tempfile.mkstemp(prefix="kinetix-c4d-bake-", suffix=".png")
        os.close(fd)
        try:
            bitmap.Save(image_path, c4d.FILTER_PNG, None, c4d.SAVEBIT_ALPHA)
            if not os.path.isfile(image_path):
                raise RuntimeError("Cinema 4D did not write the baked PNG.")
            with open(image_path, "rb") as image_file:
                payload = image_file.read()
        finally:
            try:
                os.remove(image_path)
            except Exception:
                pass
        if not payload or len(payload) > MAX_BAKED_TEXTURE_BYTES:
            raise RuntimeError("Baked texture is empty or exceeds the per-material transfer limit.")
        if budget.get("baked_texture_bytes", 0) + len(payload) > MAX_TOTAL_BAKED_TEXTURE_BYTES:
            raise RuntimeError("Baked textures exceed the total scene transfer limit.")
        budget["baked_texture_bytes"] = budget.get("baked_texture_bytes", 0) + len(payload)
        budget["baked_material_count"] = budget.get("baked_material_count", 0) + 1
        asset_id = "c4d-bake-" + str(len(budget.setdefault("baked_textures", {})) + 1).zfill(3)
        result = "data:image/png;base64," + base64.b64encode(payload).decode("ascii")
        budget["baked_textures"][asset_id] = {
            "id": asset_id,
            "dataUrl": result,
            "width": BAKED_TEXTURE_SIZE,
            "height": BAKED_TEXTURE_SIZE,
            "source": "Cinema 4D native BakeTexture surface appearance",
        }
        cache[key] = asset_id
        return asset_id
    except Exception as error:
        warning_list.append(material.GetName() + ": native texture bake was unavailable: " + str(error))
        cache[key] = None
        return None
    finally:
        if bake_doc is not None:
            try:
                c4d.documents.KillDocument(bake_doc)
            except Exception:
                pass



def _find_material(obj, doc, warning_list, budget):
    try:
        tag = obj.GetTag(c4d.Ttexture)
        material = tag.GetMaterial() if tag else None
        if material:
            color_value = _safe_material_param(material, "MATERIAL_COLOR_COLOR",
                           _safe_material_param(material, "MATERIAL_COLOR", c4d.Vector(0.8)))
            color = _color3(color_value, (0.8, 0.8, 0.8))
            roughness = _float(_safe_material_param(material, "MATERIAL_COLOR_ROUGHNESS", 0.72), 0.72)
            luminance_enabled = bool(_safe_material_param(material, "MATERIAL_USE_LUMINANCE", False))
            luminance_color = _color3(
                _safe_material_param(material, "MATERIAL_LUMINANCE_COLOR", c4d.Vector(0.0)),
                (0.0, 0.0, 0.0)
            )
            luminance_strength = _float(
                _safe_material_param(material, "MATERIAL_LUMINANCE_BRIGHTNESS", 0.0), 0.0
            ) if luminance_enabled else 0.0
            transparency_enabled = bool(_safe_material_param(material, "MATERIAL_USE_TRANSPARENCY", False))
            transparency = _float(
                _safe_material_param(material, "MATERIAL_TRANSPARENCY_BRIGHTNESS", 0.0), 0.0
            ) if transparency_enabled else 0.0
            reflection_enabled = bool(_safe_material_param(material, "MATERIAL_USE_REFLECTION", False))
            reflection_color = _color3(
                _safe_material_param(material, "MATERIAL_REFLECTION_COLOR", c4d.Vector(1.0)),
                (1.0, 1.0, 1.0)
            )
            reflection_strength = _float(
                _safe_material_param(material, "MATERIAL_REFLECTION_BRIGHTNESS", 0.0), 0.0
            ) if reflection_enabled else 0.0
            channel_states = {}
            for channel_name, parameter in (
                ("color", "MATERIAL_USE_COLOR"), ("luminance", "MATERIAL_USE_LUMINANCE"),
                ("transparency", "MATERIAL_USE_TRANSPARENCY"), ("reflection", "MATERIAL_USE_REFLECTION"),
                ("bump", "MATERIAL_USE_BUMP"), ("normal", "MATERIAL_USE_NORMAL"),
                ("alpha", "MATERIAL_USE_ALPHA"), ("displacement", "MATERIAL_USE_DISPLACEMENT"),
            ):
                channel_states[channel_name] = bool(_safe_material_param(material, parameter, False))
            shaders = []
            try:
                shader = material.GetFirstShader()
                visited = 0
                while shader and visited < 256:
                    shaders.append({"name": str(shader.GetName())[:160], "type": int(shader.GetType())})
                    visited += 1
                    shader = shader.GetNext()
            except Exception:
                pass
            try:
                node_based = bool(material.IsNodeBased())
            except Exception:
                node_based = False
            node_graph_inventory = _node_graph_inventory(material, warning_list) if node_based else []
            baked_color_map = _bake_material_texture(doc, obj, tag, material, warning_list, budget)
            return {
                "name": str(material.GetName())[:160],
                "color": color,
                "roughness": max(0.02, min(1.0, roughness)),
                "metalness": 0.0,
                "emissive": luminance_color,
                "emissiveIntensity": max(0.0, min(20.0, luminance_strength / 100.0 if luminance_strength > 1 else luminance_strength)),
                "opacity": max(0.0, min(1.0, 1.0 - transparency)),
                "transparent": transparency_enabled and transparency > 0.001,
                "reflectanceColor": reflection_color,
                "reflectanceIntensity": max(0.0, min(2.0, reflection_strength / 100.0 if reflection_strength > 1 else reflection_strength)),
                "channelStates": channel_states,
                "nodeBased": node_based,
                "shaderInventory": shaders,
                "nodeGraphInventory": node_graph_inventory,
                "bakedColorMapId": baked_color_map,
                "bakedColorMapResolution": BAKED_TEXTURE_SIZE if baked_color_map else None,
                "bakeSource": "Cinema 4D native BakeTexture surface appearance" if baked_color_map else None,
            }
    except Exception:
        pass
    return {
        "name": "Default", "color": [0.72, 0.74, 0.78],
        "roughness": 0.72, "metalness": 0.0,
        "emissive": [0.0, 0.0, 0.0], "emissiveIntensity": 0.0,
        "opacity": 1.0, "transparent": False,
        "reflectanceColor": [1.0, 1.0, 1.0], "reflectanceIntensity": 0.0,
        "channelStates": {}, "nodeBased": False, "shaderInventory": [],
    }


def _polygon_meshes(obj, source_name, source_id, warning_list, budget):
    """Return evaluated polygon meshes in the source object's local space."""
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
        if obj.CheckType(c4d.Opolygon):
            evaluated = [obj]
        else:
            return meshes
    try:
        source_inverse = ~obj.GetMg()
    except Exception:
        warning_list.append(source_name + ": could not invert object transform; geometry will stay in world space.")
        source_inverse = None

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
        bounds_min = [float("inf"), float("inf"), float("inf")]
        bounds_max = [float("-inf"), float("-inf"), float("-inf")]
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
                    world_values = [world_point.x, world_point.y, world_point.z]
                    for axis in range(3):
                        world_value = _float(world_values[axis])
                        bounds_min[axis] = min(bounds_min[axis], world_value)
                        bounds_max[axis] = max(bounds_max[axis], world_value)
                    local_point = source_inverse.Mul(world_point) if source_inverse is not None else world_point
                    output_positions.extend([
                        _float(local_point.x), _float(local_point.y), _float(local_point.z)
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
        meshes.append({
            "name": (source_name + ((" / " + suffix) if suffix else ""))[:240],
            "sourceId": source_id,
            "positions": output_positions,
            "uvs": output_uvs,
            "indices": output_indices,
            "material": _find_material(obj, budget["doc"], warning_list, budget),
            "sourceType": "Cinema 4D evaluated polygon mesh",
            "sourceMatrix": _matrix_to_three(obj.GetMg()),
            "boundsMin": bounds_min,
            "boundsMax": bounds_max,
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
    bounds = [mesh for mesh in meshes if mesh.get("boundsMin") and mesh.get("boundsMax")]
    if not bounds:
        return [-100.0, -100.0, -100.0], [100.0, 100.0, 100.0]
    mins = [min(mesh["boundsMin"][axis] for mesh in bounds) for axis in range(3)]
    maxs = [max(mesh["boundsMax"][axis] for mesh in bounds) for axis in range(3)]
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


def _scene_object_metadata(objects, object_ids):
    """Transfer common C4D nodes, light/camera data, and hierarchy metadata."""
    output = []
    for obj in objects:
        try:
            source_id = object_ids.get(id(obj))
            parent = obj.GetUp()
            parent_id = object_ids.get(id(parent)) if parent else None
            matrix = _matrix_to_three(obj.GetMl())
            name = (obj.GetName() or "Cinema 4D Object")[:240]
            item = {
                "sourceId": source_id, "parentId": parent_id,
                "name": name, "kind": "group", "matrix": matrix,
                "sourceType": "Cinema 4D " + str(obj.GetType()),
            }
            if obj.CheckType(c4d.Olight):
                color = _safe_material_param(obj, "LIGHT_COLOR", c4d.Vector(1.0))
                intensity = _float(_safe_material_param(obj, "LIGHT_BRIGHTNESS", 1.0), 1.0)
                light_type = int(_safe_material_param(obj, "LIGHT_TYPE", 0) or 0)
                kind = "point"
                if light_type == getattr(c4d, "LIGHT_TYPE_DIST", -999):
                    kind = "directional"
                elif light_type == getattr(c4d, "LIGHT_TYPE_SPOT", -998):
                    kind = "spot"
                outer_angle = _float(
                    _safe_material_param(obj, "LIGHT_DETAILS_OUTERANGLE", math.radians(45)),
                    math.radians(45)
                )
                item.update({
                    "kind": "light", "lightType": kind,
                    "color": _color3(color, (1.0, 1.0, 1.0)),
                    "intensity": max(0.0, min(10000.0, intensity)),
                    "coneAngle": max(1.0, min(179.0, math.degrees(outer_angle) if outer_angle <= math.pi * 2 else outer_angle)),
                })
            elif obj.CheckType(c4d.Ocamera):
                raw_fov = _float(
                    _safe_material_param(obj, "CAMERAOBJECT_FOV", math.radians(50)),
                    math.radians(50)
                )
                fov = math.degrees(raw_fov) if raw_fov <= math.pi * 2 else raw_fov
                item.update({
                    "kind": "camera",
                    "fov": max(1.0, min(150.0, fov)),
                    "sensorWidth": max(1.0, _float(_safe_material_param(obj, "CAMERAOBJECT_APERTURE", 36.0), 36.0)),
                    "focalLength": max(1.0, _float(_safe_material_param(obj, "CAMERA_FOCUS", 36.0), 36.0)),
                    "nearClip": max(0.001, _float(_safe_material_param(obj, "CAMERAOBJECT_NEAR_CLIPPING", 0.1), 0.1)),
                    "farClip": max(1.0, _float(_safe_material_param(obj, "CAMERAOBJECT_FAR_CLIPPING", 10000.0), 10000.0)),
                })
            output.append(item)
        except Exception:
            continue
    return output


def _sample_animation_tracks(doc, objects, object_ids, fps, start_frame, end_frame, warning_list):
    """Sample evaluated world transforms with bounded frame and object counts."""
    animated_objects = objects[:MAX_ANIMATION_OBJECTS]
    if len(objects) > MAX_ANIMATION_OBJECTS:
        warning_list.append("Transform animation sampling is limited to the first 512 scene objects.")
    frame_span = max(0, end_frame - start_frame)
    stride = max(1, int(math.ceil((frame_span + 1) / float(MAX_ANIMATION_SAMPLES))))
    frames = list(range(start_frame, end_frame + 1, stride))
    if not frames or frames[-1] != end_frame:
        frames.append(end_frame)
    original_time = doc.GetTime()
    tracks = {object_ids[id(obj)]: [] for obj in animated_objects if id(obj) in object_ids}
    try:
        for frame in frames:
            doc.SetTime(c4d.BaseTime(frame, max(1, fps)))
            if not doc.ExecutePasses(None, True, True, True, c4d.BUILDFLAGS_EXPORTONLY):
                warning_list.append("Cinema 4D ExecutePasses reported an incomplete update at frame " + str(frame) + ".")
            for obj in animated_objects:
                source_id = object_ids.get(id(obj))
                if source_id is None:
                    continue
                try:
                    tracks[source_id].append({
                        "frame": int(frame),
                        "time": max(0.0, (frame - start_frame) / float(max(1, fps))),
                        "matrix": _matrix_to_three(obj.GetMl()),
                    })
                except Exception:
                    continue
    except Exception as error:
        warning_list.append("Transform animation sampling failed: " + str(error))
    finally:
        try:
            doc.SetTime(original_time)
            doc.ExecutePasses(None, True, True, True, c4d.BUILDFLAGS_EXPORTONLY)
        except Exception:
            pass
    output = []
    for obj in animated_objects:
        source_id = object_ids.get(id(obj))
        samples = tracks.get(source_id, [])
        if len(samples) < 2:
            continue
        first = samples[0]["matrix"]
        moving = any(
            any(abs(a - b) > 1e-4 for a, b in zip(first, sample_item["matrix"]))
            for sample_item in samples[1:]
        )
        if moving:
            output.append({
                "sourceId": source_id,
                "name": (obj.GetName() or "Cinema 4D Object")[:160],
                "samples": samples,
            })
    return output


def _render_settings(doc):
    """Read common active RenderData values without assuming a renderer."""
    result = {}
    try:
        render_data = doc.GetActiveRenderData()
        data = render_data.GetData() if render_data else None
        if data is None:
            return result
        for output_key, constant_name in (
            ("width", "RDATA_XRES"), ("height", "RDATA_YRES"),
            ("fps", "RDATA_FRAME_RATE"), ("format", "RDATA_FORMAT"),
            ("rendererId", "RDATA_RENDERENGINE"), ("antiAliasing", "RDATA_ANTIALIASING"),
        ):
            parameter = getattr(c4d, constant_name, None)
            if parameter is None:
                continue
            try:
                value = data.GetInt32(parameter)
                if output_key == "width" or output_key == "height":
                    value = max(1, min(16384, int(value)))
                elif output_key == "fps":
                    value = max(1, min(240, int(value)))
                else:
                    value = int(value)
                result[output_key] = value
            except Exception:
                continue
    except Exception:
        pass
    return result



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
        object_ids = {id(obj): "c4d-" + str(index + 1).zfill(6) for index, obj in enumerate(objects)}
        budget = {"doc": doc, "vertices": 0}
        fps = max(1, int(doc.GetFps()))
        start_frame = int(doc.GetMinTime().GetFrame(fps))
        end_frame = int(doc.GetMaxTime().GetFrame(fps))
        doc.SetTime(c4d.BaseTime(start_frame, fps))
        doc.ExecutePasses(None, True, True, True, c4d.BUILDFLAGS_EXPORTONLY)
        for obj in objects:
            if len(meshes) >= MAX_MESHES:
                raise RuntimeError("Cinema 4D scene exceeds the 12,000 mesh safety limit.")
            name = obj.GetName() or "Cinema 4D Object"
            try:
                meshes.extend(_polygon_meshes(obj, name, object_ids.get(id(obj)), warning_list, budget))
            except Exception as error:
                warning_list.append(name + ": " + str(error))
        minimum, maximum = _bounds_from_meshes(meshes)
        field_lists = _find_field_lists(objects, warning_list)
        field_bakes = _sample_field_lists(field_lists, (minimum, maximum), warning_list)
        scene_objects = _scene_object_metadata(objects, object_ids)
        animation_tracks = _sample_animation_tracks(
            doc, objects, object_ids, fps, start_frame, end_frame, warning_list
        )
        render_settings = _render_settings(doc)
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
            "animationTracks": animation_tracks,
            "renderSettings": render_settings,
            "fieldBakes": field_bakes,
            "materialBakes": list(budget.get("baked_textures", {}).values()),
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
    """Exercise c4dpy startup, evaluated geometry, UVW generation and native material baking."""
    document = c4d.documents.BaseDocument()
    cube = c4d.BaseObject(c4d.Ocube)
    cube.SetName("Kinetix c4dpy QA Cube")
    document.InsertObject(cube)
    settings = c4d.BaseContainer()
    warnings = []
    bake_report = {
        "attempted": False,
        "succeeded": False,
        "assetId": None,
        "resolution": BAKED_TEXTURE_SIZE,
        "bytes": 0,
        "nodeGraphSpaces": [],
        "nodeCount": 0,
    }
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
        polygon = evaluated[0]
        if int(polygon.GetPolygonCount()) < 1:
            raise RuntimeError("The test cube contains no polygons after evaluation.")
        document.InsertObject(polygon)

        # Build a known standard material + UVW texture tag, then run the exact
        # exporter material path instead of treating successful host startup as a bake test.
        material = c4d.BaseMaterial(c4d.Mmaterial)
        if material is None:
            raise RuntimeError("Cinema 4D could not allocate the QA standard material.")
        material.SetName("Kinetix QA Standard Material")
        try:
            material[c4d.MATERIAL_COLOR_COLOR] = c4d.Vector(0.15, 0.42, 0.82)
            material[c4d.MATERIAL_COLOR_ROUGHNESS] = 0.37
        except Exception as error:
            warnings.append("Standard material parameters could not all be assigned: " + str(error))
        document.InsertMaterial(material)
        texture_tag = polygon.MakeTag(c4d.Ttexture)
        if texture_tag is None:
            raise RuntimeError("Cinema 4D could not create the QA texture tag.")
        texture_tag[c4d.TEXTURETAG_MATERIAL] = material
        texture_tag[c4d.TEXTURETAG_PROJECTION] = c4d.TEXTURETAG_PROJECTION_CUBIC
        uvw = c4d.utils.GenerateUVW(polygon, polygon.GetMg(), texture_tag, polygon.GetMg())
        if uvw is None:
            uvw = polygon.GetTag(c4d.Tuvw)
        if uvw is None:
            raise RuntimeError("Cinema 4D could not generate UVW coordinates for the QA cube.")
        texture_tag[c4d.TEXTURETAG_PROJECTION] = c4d.TEXTURETAG_PROJECTION_UVW

        bake_report["attempted"] = True
        budget = {"doc": document, "vertices": 0}
        baked_material = _find_material(polygon, document, warnings, budget)
        asset_id = baked_material.get("bakedColorMapId") if isinstance(baked_material, dict) else None
        baked_asset = budget.get("baked_textures", {}).get(asset_id) if asset_id else None
        if baked_asset:
            data_url = baked_asset.get("dataUrl", "")
            prefix = "data:image/png;base64,"
            if not data_url.startswith(prefix):
                raise RuntimeError("Cinema 4D bake returned an invalid PNG data URL.")
            encoded = data_url[len(prefix):]
            try:
                import base64
                payload = base64.b64decode(encoded, validate=True)
            except Exception as error:
                raise RuntimeError("Cinema 4D bake returned an invalid base64 PNG: " + str(error))
            png_signature = bytes((137, 80, 78, 71, 13, 10, 26, 10))
            if len(payload) < 64 or not payload.startswith(png_signature):
                raise RuntimeError("Cinema 4D bake output is not a valid PNG image.")
            bake_report.update({
                "succeeded": True,
                "assetId": asset_id,
                "bytes": len(payload),
            })
        else:
            bake_warnings = [item for item in warnings if "bake" in item.lower()]
            raise RuntimeError(
                "Cinema 4D host ran, but native material BakeTexture did not produce a PNG. " +
                (" ".join(bake_warnings[:3]) if bake_warnings else "No UVW-compatible baked material asset was returned.")
            )

        graph_inventory = _node_graph_inventory(material, warnings)
        bake_report["nodeGraphSpaces"] = [item.get("space", "") for item in graph_inventory]
        bake_report["nodeCount"] = sum(int(item.get("nodeCount", 0)) for item in graph_inventory)
        return {
            "ok": True,
            "hostVersion": int(c4d.GetC4DVersion()),
            "pluginCount": len(_plugin_inventory()),
            "testPolygonCount": int(polygon.GetPolygonCount()),
            "pluginNames": [item["name"] for item in _plugin_inventory()[:128]],
            "materialBake": bake_report,
            "warnings": warnings[:40],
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
