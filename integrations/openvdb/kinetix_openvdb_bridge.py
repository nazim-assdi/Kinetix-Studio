#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Kinetix .kpyro <-> OpenVDB bridge.

Requires an OpenVDB Python package exposing the pyopenvdb module.
Usage:
  python kinetix_openvdb_bridge.py export input.kpyro output.vdb
  python kinetix_openvdb_bridge.py import input.vdb output.kpyro
  python kinetix_openvdb_bridge.py --self-test
"""
import json
import math
import os
import struct
import sys

MAGIC = b"KPYR"
VERSION = 1
BRICK = 8
CHANNELS = 8
FLOATS_PER_BRICK = BRICK * BRICK * BRICK * CHANNELS
BRICK_BYTES = 8 + FLOATS_PER_BRICK * 4
MAX_AXIS = 64
CHANNEL_NAMES = ("density", "temperature", "fuel", "flame",
                 "velocityX", "velocityY", "velocityZ", "mask")


def _fail(message):
    raise RuntimeError(message)


def _finite(value, fallback=0.0):
    try:
        result = float(value)
        return result if math.isfinite(result) else float(fallback)
    except Exception:
        return float(fallback)


def _index(x, y, z, nx, ny):
    return (z * ny + y) * nx + x


def read_kpyro(path):
    with open(path, "rb") as stream:
        data = stream.read()
    if len(data) < 16 or data[:4] != MAGIC:
        _fail("Input is not a Kinetix .kpyro cache.")
    version, brick_size, meta_length, brick_count = struct.unpack_from("<HHII", data, 4)
    if version != VERSION or brick_size != BRICK:
        _fail("Unsupported .kpyro version or brick size.")
    header = 16 + meta_length
    if meta_length <= 0 or meta_length > 1024 * 1024 or brick_count > 512:
        _fail("Invalid .kpyro header limits.")
    if header + brick_count * BRICK_BYTES != len(data):
        _fail("Truncated or malformed .kpyro brick table.")
    metadata = json.loads(data[16:header].decode("utf-8"))
    if metadata.get("format") != "kinetix-pyro-volume-cache" or metadata.get("version") != VERSION:
        _fail("Unsupported .kpyro metadata.")
    dims = metadata.get("dimensions")
    if not isinstance(dims, list) or len(dims) != 3 or any(not isinstance(v, int) or v < 4 or v > MAX_AXIS for v in dims):
        _fail("Unsupported .kpyro dimensions.")
    nx, ny, nz = dims
    voxel_count = nx * ny * nz
    channels = [[0.0] * voxel_count for _ in range(CHANNELS)]
    seen = set()
    offset = header
    for _ in range(brick_count):
        bx, by, bz, reserved = struct.unpack_from("<HHHH", data, offset)
        offset += 8
        if bx >= (nx + 7) // 8 or by >= (ny + 7) // 8 or bz >= (nz + 7) // 8:
            _fail("A .kpyro brick is outside its volume.")
        key = (bx, by, bz)
        if key in seen:
            _fail("Duplicate .kpyro brick.")
        seen.add(key)
        values = struct.unpack_from("<" + "f" * FLOATS_PER_BRICK, data, offset)
        offset += FLOATS_PER_BRICK * 4
        cursor = 0
        for z in range(BRICK):
            for y in range(BRICK):
                for x in range(BRICK):
                    gx, gy, gz = bx * BRICK + x, by * BRICK + y, bz * BRICK + z
                    voxel = values[cursor:cursor + CHANNELS]
                    cursor += CHANNELS
                    if gx >= nx or gy >= ny or gz >= nz:
                        continue
                    target = _index(gx, gy, gz, nx, ny)
                    for channel, value in enumerate(voxel):
                        if not math.isfinite(value):
                            _fail("Non-finite value in .kpyro cache.")
                        channels[channel][target] = float(value)
    origin = metadata.get("origin", [0.0, 0.0, 0.0])
    voxel_size = metadata.get("voxelSize", [1.0, 1.0, 1.0])
    if len(origin) != 3 or len(voxel_size) != 3 or any(not math.isfinite(float(v)) for v in origin + voxel_size):
        _fail("Invalid .kpyro spatial metadata.")
    if any(float(v) <= 0 for v in voxel_size):
        _fail("Invalid .kpyro voxel size.")
    return {
        "dimensions": dims, "origin": [float(v) for v in origin],
        "voxelSize": [float(v) for v in voxel_size],
        "elapsed": max(0.0, _finite(metadata.get("elapsed", 0.0))),
        "channels": channels,
    }


def write_kpyro(path, volume):
    dims = volume["dimensions"]
    nx, ny, nz = dims
    metadata = {
        "format": "kinetix-pyro-volume-cache",
        "version": VERSION,
        "dimensions": dims,
        "origin": volume["origin"],
        "voxelSize": volume["voxelSize"],
        "elapsed": volume.get("elapsed", 0.0),
        "channels": list(CHANNEL_NAMES),
    }
    meta = json.dumps(metadata, separators=(",", ":"), allow_nan=False).encode("utf-8")
    bricks = []
    for bz in range(0, nz, BRICK):
        for by in range(0, ny, BRICK):
            for bx in range(0, nx, BRICK):
                packed = [0.0] * FLOATS_PER_BRICK
                cursor = 0
                occupied = False
                for z in range(BRICK):
                    for y in range(BRICK):
                        for x in range(BRICK):
                            gx, gy, gz = bx + x, by + y, bz + z
                            if gx < nx and gy < ny and gz < nz:
                                source = _index(gx, gy, gz, nx, ny)
                                sample = [volume["channels"][c][source] for c in range(CHANNELS)]
                                if any(not math.isfinite(v) for v in sample):
                                    _fail("OpenVDB contains a non-finite voxel value.")
                                if any(abs(v) > 1e-5 for v in sample):
                                    occupied = True
                                packed[cursor:cursor + CHANNELS] = sample
                            cursor += CHANNELS
                if occupied:
                    bricks.append((bx // BRICK, by // BRICK, bz // BRICK, packed))
    with open(path, "wb") as stream:
        stream.write(MAGIC)
        stream.write(struct.pack("<HHII", VERSION, BRICK, len(meta), len(bricks)))
        stream.write(meta)
        for bx, by, bz, packed in bricks:
            stream.write(struct.pack("<HHHH", bx, by, bz, 0))
            stream.write(struct.pack("<" + "f" * FLOATS_PER_BRICK, *packed))


def _load_openvdb():
    try:
        import pyopenvdb as vdb
        return vdb
    except Exception as error:
        _fail("OpenVDB Python module pyopenvdb is unavailable. Install a compatible OpenVDB Python distribution or set OPENVDB_PYTHON_PATH. Details: " + str(error))


def _make_transform(vdb, voxel_size, origin):
    # pyopenvdb expects a 4x4 affine matrix; the final row carries translation.
    return vdb.createLinearTransform([
        [voxel_size[0], 0.0, 0.0, 0.0],
        [0.0, voxel_size[1], 0.0, 0.0],
        [0.0, 0.0, voxel_size[2], 0.0],
        [origin[0], origin[1], origin[2], 1.0],
    ])


def export_vdb(kpyro_path, vdb_path):
    vdb = _load_openvdb()
    volume = read_kpyro(kpyro_path)
    nx, ny, nz = volume["dimensions"]
    grids = []
    for channel_index, name in enumerate(CHANNEL_NAMES):
        if name in ("velocityX", "velocityY", "velocityZ"):
            continue
        grid = vdb.FloatGrid()
        grid.name = name
        grid.transform = _make_transform(vdb, volume["voxelSize"], volume["origin"])
        accessor = grid.getAccessor()
        values = volume["channels"][channel_index]
        for z in range(nz):
            for y in range(ny):
                for x in range(nx):
                    value = values[_index(x, y, z, nx, ny)]
                    if abs(value) > 1e-5:
                        accessor.setValueOn((x, y, z), float(value))
        grids.append(grid)
    velocity = vdb.Vec3SGrid()
    velocity.name = "velocity"
    velocity.transform = _make_transform(vdb, volume["voxelSize"], volume["origin"])
    velocity_accessor = velocity.getAccessor()
    vx, vy, vz = (volume["channels"][4], volume["channels"][5], volume["channels"][6])
    for z in range(nz):
        for y in range(ny):
            for x in range(nx):
                index = _index(x, y, z, nx, ny)
                vector = (float(vx[index]), float(vy[index]), float(vz[index]))
                if any(abs(v) > 1e-5 for v in vector):
                    velocity_accessor.setValueOn((x, y, z), vector)
    grids.append(velocity)
    vdb.write(vdb_path, grids=grids, metadata={
        "creator": "Kinetix Studio",
        "kinetixFormat": "KPYR-1",
        "elapsedSeconds": float(volume["elapsed"]),
        "gridDimensions": "%d,%d,%d" % (nx, ny, nz),
    })
    return {"grids": [grid.name for grid in grids], "dimensions": volume["dimensions"]}


def _active_bbox(grid):
    try:
        bounds = grid.evalActiveVoxelBoundingBox()
        if bounds and len(bounds) == 2:
            return tuple(int(v) for v in bounds[0]), tuple(int(v) for v in bounds[1])
    except Exception:
        pass
    minimum = [None, None, None]
    maximum = [None, None, None]
    for item in grid.iterOnValues():
        coord = item.min
        for axis in range(3):
            value = int(coord[axis])
            minimum[axis] = value if minimum[axis] is None else min(minimum[axis], value)
            maximum[axis] = value if maximum[axis] is None else max(maximum[axis], value)
    if minimum[0] is None:
        return (0, 0, 0), (3, 3, 3)
    return tuple(minimum), tuple(maximum)


def _sample_grid(grid, world, accessor=None):
    if grid is None:
        return 0.0
    try:
        index = grid.transform.worldToIndex(world)
        ijk = tuple(int(math.floor(float(v) + 0.5)) for v in index)
        read_accessor = accessor if accessor is not None else grid.getConstAccessor()
        value, active = read_accessor.probeValue(ijk)
        return value if active else 0.0
    except Exception:
        return 0.0


def import_vdb(vdb_path, kpyro_path):
    vdb = _load_openvdb()
    grids, file_metadata = vdb.readAll(vdb_path)
    if not grids:
        _fail("The OpenVDB file contains no grids.")
    by_name = {str(grid.name).strip().lower(): grid for grid in grids}
    density = by_name.get("density") or by_name.get("smoke") or by_name.get("fog")
    if density is None:
        for grid in grids:
            if grid.__class__.__name__ == "FloatGrid":
                density = grid
                break
    if density is None:
        _fail("No scalar density/smoke FloatGrid was found in this VDB file.")

    minimum, maximum = _active_bbox(density)
    source_dims = [max(1, maximum[i] - minimum[i] + 1) for i in range(3)]
    largest = max(source_dims)
    scale = max(1.0, largest / float(MAX_AXIS))
    dims = [max(4, min(MAX_AXIS, int(math.ceil((size - 1) / scale)) + 1)) for size in source_dims]
    nx, ny, nz = dims
    steps = [(source_dims[i] - 1) / float(max(1, dims[i] - 1)) for i in range(3)]
    transform = density.transform
    origin_tuple = transform.indexToWorld(minimum)
    origin = [float(origin_tuple[i]) for i in range(3)]
    try:
        base_voxel = transform.voxelSize(minimum)
    except Exception:
        base_voxel = transform.voxelSize()
    if isinstance(base_voxel, (int, float)):
        base_voxel = (base_voxel, base_voxel, base_voxel)
    voxel_size = [max(1e-6, abs(float(base_voxel[i])) * max(steps[i], 1.0)) for i in range(3)]
    volume = {
        "dimensions": dims,
        "origin": origin,
        "voxelSize": voxel_size,
        "elapsed": 0.0,
        "channels": [[0.0] * (nx * ny * nz) for _ in range(CHANNELS)],
    }
    scalar_names = ("density", "temperature", "fuel", "flame", None, None, None, "mask")
    channel_grids = []
    for index, name in enumerate(scalar_names):
        channel_grids.append(by_name.get(name) if name else None)
    velocity_grid = by_name.get("velocity") or by_name.get("vel") or by_name.get("v")
    channel_grids[0] = density
    # Reuse OpenVDB accessors throughout the volume scan instead of creating one per voxel.
    channel_accessors = {index: grid.getConstAccessor() for index, grid in enumerate(channel_grids) if grid is not None}
    velocity_accessor = velocity_grid.getConstAccessor() if velocity_grid is not None else None
    for z in range(nz):
        for y in range(ny):
            for x in range(nx):
                source_index = (
                    minimum[0] + x * steps[0],
                    minimum[1] + y * steps[1],
                    minimum[2] + z * steps[2],
                )
                world = transform.indexToWorld(source_index)
                target = _index(x, y, z, nx, ny)
                for channel in (0, 1, 2, 3, 7):
                    grid = channel_grids[channel]
                    if grid is not None:
                        volume["channels"][channel][target] = _finite(_sample_grid(grid, world, channel_accessors.get(channel)))
                if velocity_grid is not None:
                    vector = _sample_grid(velocity_grid, world, velocity_accessor)
                    if vector is not None:
                        try:
                            components = (vector[0], vector[1], vector[2])
                        except Exception:
                            components = (
                                getattr(vector, "x", 0.0),
                                getattr(vector, "y", 0.0),
                                getattr(vector, "z", 0.0),
                            )
                        volume["channels"][4][target] = _finite(components[0])
                        volume["channels"][5][target] = _finite(components[1])
                        volume["channels"][6][target] = _finite(components[2])
    try:
        volume["elapsed"] = max(0.0, _finite(file_metadata.get("elapsedSeconds", 0.0)))
    except Exception:
        pass
    write_kpyro(kpyro_path, volume)
    return {"dimensions": dims, "sourceDimensions": source_dims, "gridNames": [str(g.name) for g in grids]}


def self_test():
    import tempfile
    dims = [9, 10, 11]
    count = dims[0] * dims[1] * dims[2]
    volume = {
        "dimensions": dims, "origin": [-1.0, -2.0, -3.0],
        "voxelSize": [0.2, 0.2, 0.2], "elapsed": 1.25,
        "channels": [[0.0] * count for _ in range(CHANNELS)],
    }
    sample = _index(3, 5, 9, dims[0], dims[1])
    for channel in range(CHANNELS):
        volume["channels"][channel][sample] = (channel + 1) * 0.125
    with tempfile.TemporaryDirectory(prefix="kinetix-vdb-test-") as folder:
        path = os.path.join(folder, "roundtrip.kpyro")
        write_kpyro(path, volume)
        restored = read_kpyro(path)
        assert restored["dimensions"] == dims
        assert restored["origin"] == volume["origin"]
        assert restored["voxelSize"] == volume["voxelSize"]
        assert restored["elapsed"] == 1.25
        for channel in range(CHANNELS):
            assert abs(restored["channels"][channel][sample] - volume["channels"][channel][sample]) < 1e-6
    print("KINETIX_OPENVDB_BRIDGE_SELF_TEST_OK")


def main(argv):
    if len(argv) == 2 and argv[1] == "--self-test":
        self_test()
        return 0
    if len(argv) != 4:
        _fail("Usage: bridge.py export input.kpyro output.vdb | import input.vdb output.kpyro | --self-test")
    mode, input_path, output_path = argv[1], os.path.abspath(argv[2]), os.path.abspath(argv[3])
    if not os.path.isfile(input_path):
        _fail("Input file does not exist: " + input_path)
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    if mode == "export":
        result = export_vdb(input_path, output_path)
    elif mode == "import":
        result = import_vdb(input_path, output_path)
    else:
        _fail("Unknown operation: " + mode)
    print(json.dumps({"ok": True, "result": result}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except Exception as error:
        print("KINETIX_OPENVDB_ERROR: " + str(error), file=sys.stderr)
        sys.exit(2)
