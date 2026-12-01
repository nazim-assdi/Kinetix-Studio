# Cinema 4D -> Kinetix Field Bake Bridge
# Run this script inside Cinema 4D's Script Manager with the source .c4d document open.
# It samples the selected object's native FieldList through Maxon's own FieldList API.
# Third-party C4D field plugins are evaluated by Cinema 4D before their values are exported.

import c4d
import json
import os


# Adjust these bounds and the sample count before running. Values are sampled in world space.
BOUNDS_MIN = (-100.0, -100.0, -100.0)
BOUNDS_MAX = (100.0, 100.0, 100.0)
RESOLUTION = (32, 32, 32)
CHUNK_SIZE = 1024


def _find_field_lists(obj):
    """Return custom FieldList parameters exposed by an object's description."""
    found = []
    description = obj.GetDescription(c4d.DESCFLAGS_DESC_0)
    for desc_bc, desc_id, _group_id in description:
        try:
            if desc_bc.GetInt32(c4d.DESC_DATATYPE) == c4d.CUSTOMDATATYPE_FIELDLIST:
                field_list = obj[desc_id]
                if isinstance(field_list, c4d.FieldList):
                    name = desc_bc.GetString(c4d.DESC_NAME) or str(desc_id)
                    found.append((name, field_list))
        except Exception:
            continue
    return found


def _make_positions(start, stop, dimensions):
    nx, ny, nz = dimensions
    min_x, min_y, min_z = BOUNDS_MIN
    max_x, max_y, max_z = BOUNDS_MAX
    result = []
    for flat_index in range(start, stop):
        x = flat_index % nx
        y = (flat_index // nx) % ny
        z = flat_index // (nx * ny)
        result.append(c4d.Vector(
            min_x + (max_x - min_x) * x / float(nx - 1),
            min_y + (max_y - min_y) * y / float(ny - 1),
            min_z + (max_z - min_z) * z / float(nz - 1)
        ))
    return result


def main():
    doc = c4d documents.GetActiveDocument() if False else c4d.documents.GetActiveDocument()
    obj = doc.GetActiveObject()
    if obj is None:
        c4d.gui.MessageDialog("Select the Cinema 4D object/effector that owns the Field List.")
        return

    field_lists = _find_field_lists(obj)
    if not field_lists:
        c4d.gui.MessageDialog("No FieldList parameter was found on the selected object. Select an effector or field-list owner.")
        return

    # Use the first FieldList by default. The name is recorded in the output.
    field_name, field_list = field_lists[0]
    nx, ny, nz = [max(2, min(64, int(v))) for v in RESOLUTION]
    total = nx * ny * nz
    output_values = [0.0] * total
    mograph = c4d.modules.mograph
    flags = c4d.FIELDSAMPLE_FLAG_VALUE

    try:
        for start in range(0, total, CHUNK_SIZE):
            stop = min(total, start + CHUNK_SIZE)
            positions = _make_positions(start, stop, (nx, ny, nz))
            inputs = mograph.FieldInput(positions, len(positions))
            output = field_list.SampleListSimple(obj, inputs, flags)
            block = output.GetBlock()
            values = block._value
            if values is None or len(values) != len(positions):
                raise RuntimeError("Cinema 4D returned an invalid FieldOutput value block.")
            for offset, value in enumerate(values):
                output_values[start + offset] = max(0.0, min(1.0, float(value)))
    except Exception as error:
        c4d.gui.MessageDialog("Field sampling failed: " + str(error))
        return

    path = c4d.storage.SaveDialog(
        title="Export Kinetix Cinema 4D Field Bake",
        type="json",
        force_suffix=True,
        def_path=os.path.expanduser("~/Desktop/kinetix-c4d-field.kfield-bake.json")
    )
    if not path:
        return

    payload = {
        "format": "kinetix-cinema4d-field-bake",
        "version": 1,
        "source": "Cinema 4D FieldList.SampleListSimple",
        "objectName": obj.GetName(),
        "fieldListName": field_name,
        "dimensions": [nx, ny, nz],
        "bounds": {"min": list(BOUNDS_MIN), "max": list(BOUNDS_MAX)},
        "values": output_values
    }
    try:
        with open(path, "w", encoding="utf-8") as output_file:
            json.dump(payload, output_file, separators=(",", ":"))
        c4d.gui.MessageDialog(
            "Field bake exported.\n\n" + path +
            "\n\nThe Kinetix import retains the evaluated field values. "
            "The original C4D objects and plugin binaries remain in Cinema 4D."
        )
    except Exception as error:
        c4d.gui.MessageDialog("Could not write Field Bake: " + str(error))


if __name__ == "__main__":
    main()
