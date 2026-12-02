# Import a Kinetix Field Stack as native Cinema 4D Field objects + FieldList.
# Run in Cinema 4D Script Manager. After import, save the current document as .c4d.
# Field remap layers and Kinetix-only procedural attributes are reported as unsupported;
# use the Field Bake export bridge to transfer their evaluated result instead.

import c4d
import json


FIELD_OBJECT_TYPES = {
    "sphere": "Fspherical",
    "linear": "Flinear",
    "box": "Fbox",
    "cylinder": "Fcylinder",
    "cone": "Fcone",
    "capsule": "Fcapsule",
    "torus": "Ftorus",
}

BLEND_IDS = {
    "replace": "ID_FIELDLAYER_BLENDINGMODE_NORMAL",
    "add": "ID_FIELDLAYER_BLENDINGMODE_ADD",
    "subtract": "ID_FIELDLAYER_BLENDINGMODE_TRUESUBTRACT",
    "multiply": "ID_FIELDLAYER_BLENDINGMODE_MULTIPLY",
    "max": "ID_FIELDLAYER_BLENDINGMODE_LIGHTEN",
    "min": "ID_FIELDLAYER_BLENDINGMODE_DARKEN",
}


def _finite_vector(values, fallback):
    if not isinstance(values, list) or len(values) != 3:
        return c4d.Vector(*fallback)
    clean = []
    for index, value in enumerate(values):
        try:
            number = float(value)
            if number != number or abs(number) > 1.0e6:
                number = fallback[index]
        except (TypeError, ValueError):
            number = fallback[index]
        clean.append(number)
    return c4d.Vector(*clean)


def _import_preset(doc, payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("layers"), list):
        raise ValueError("Not a Kinetix .kfield.json Field Stack.")
    if len(payload["layers"]) > 128:
        raise ValueError("The Field Stack exceeds the 128-layer import safety limit.")

    root = c4d.BaseObject(c4d.Onull)
    root.SetName("Kinetix Field Stack")
    doc.InsertObject(root)

    field_list = c4d.FieldList()
    previous_layer = None
    created = 0
    unsupported = []

    for index, entry in enumerate(payload["layers"]):
        if not isinstance(entry, dict) or entry.get("enabled") is False:
            continue
        shape = entry.get("shape")
        type_name = FIELD_OBJECT_TYPES.get(shape)
        type_id = getattr(c4d, type_name, None) if type_name else None
        if type_id is None:
            unsupported.append(str(entry.get("name") or shape or ("Layer " + str(index + 1))))
            continue

        field_object = c4d.BaseObject(type_id)
        if field_object is None:
            unsupported.append(str(entry.get("name") or shape))
            continue
        field_object.SetName(str(entry.get("name") or ("Kinetix Field " + str(index + 1))))
        field_object.SetAbsPos(_finite_vector(entry.get("position"), (0.0, 0.0, 0.0)))
        field_object.SetAbsRot(_finite_vector(entry.get("rotation"), (0.0, 0.0, 0.0)))
        field_object.SetAbsScale(_finite_vector(entry.get("scale"), (1.0, 1.0, 1.0)))
        doc.InsertObject(field_object, parent=root)

        layer = c4d.modules.mograph.FieldLayer(c4d.FLfield)
        # SetLinkedObject is a void method in Cinema 4D's Python API.
        layer.SetLinkedObject(field_object)
        if layer.GetLinkedObject(doc) is None:
            unsupported.append(field_object.GetName() + " (Cinema 4D did not retain the object link)")
            field_object.Remove()
            continue
        strength = max(0.0, min(1.0, float(entry.get("strength", 1.0))))
        layer.SetStrength(strength * 100.0)
        enable_flag = getattr(c4d, "FIELDLAYER_CHANNELFLAG_ENABLE", None)
        value_flag = getattr(c4d, "FIELDLAYER_CHANNELFLAG_VALUE", None)
        if enable_flag is not None:
            layer.SetChannelFlag(enable_flag, True)
        if value_flag is not None:
            layer.SetChannelFlag(value_flag, True)
        blend_name = BLEND_IDS.get(entry.get("blend", "replace"), BLEND_IDS["replace"])
        blend_id = getattr(c4d, blend_name, None)
        if blend_id is not None:
            layer.SetBlendingMode(blend_id)
        if not field_list.InsertLayer(layer, None, previous_layer):
            raise RuntimeError("Cinema 4D refused to insert Field Layer: " + field_object.GetName())
        previous_layer = layer
        created += 1

    if created == 0:
        root.Remove()
        raise ValueError("No Kinetix layers could be mapped to native C4D field objects.")

    effector_type = getattr(c4d, "Omgplain", None)
    if effector_type is None:
        root.Remove()
        raise RuntimeError("This Cinema 4D build does not expose the Plain Effector object ID.")
    effector = c4d.BaseObject(effector_type)
    effector.SetName("Kinetix · Native Field Stack")
    doc.InsertObject(effector, parent=root)
    effector.Message(c4d.MSG_MENUPREPARE, doc)
    effector[c4d.FIELDS] = field_list
    effector.Message(c4d.MSG_UPDATE)
    return created, unsupported


def main():
    path = c4d.storage.LoadDialog(
        type=c4d.FILESELECTTYPE_ANYTHING,
        title="Import Kinetix Field Stack",
        flags=c4d.FILESELECT_LOAD,
        force_suffix="json"
    )
    if not path:
        return
    try:
        with open(path, "r", encoding="utf-8") as source:
            payload = json.load(source)
        doc = c4d.documents.GetActiveDocument()
        created, unsupported = _import_preset(doc, payload)
        c4d.EventAdd()
        message = "Created " + str(created) + " native Cinema 4D Field Layers."
        if unsupported:
            message += "\n\nNeeds C4D-side bake (not reconstructed):\n- " + "\n- ".join(unsupported)
        message += "\n\nSave the current document as a .c4d project."
        c4d.gui.MessageDialog(message)
    except Exception as error:
        c4d.gui.MessageDialog("Kinetix Field Stack import failed: " + str(error))


if __name__ == "__main__":
    main()
