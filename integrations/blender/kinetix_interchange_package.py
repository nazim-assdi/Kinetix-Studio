#!/usr/bin/env python3
"""Create and verify a byte-preserving Kinetix interchange package.

The package preserves native source projects and explicitly supplied sidecars
as opaque assets. It does not translate proprietary node graphs into new hosts.
"""
import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(4 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def safe_archive_path(value):
    value = str(value).replace("\\", "/")
    path = PurePosixPath(value)
    if not value or path == PurePosixPath(".") or path.is_absolute() or ":" in path.parts[0] or any(part in ("", ".", "..") for part in path.parts):
        raise ValueError("Unsafe package path: " + repr(value))
    return path.as_posix()


def parse_asset(value):
    if "=" not in value:
        raise ValueError("Assets must use role=path syntax.")
    role, filename = value.split("=", 1)
    role = role.strip()
    path = Path(filename).expanduser().resolve()
    if not role or not path.is_file():
        raise ValueError("Asset role is empty or file does not exist: " + filename)
    safe_role = safe_archive_path(role)
    return safe_role, path


def create_package(output, assets):
    if not assets:
        raise ValueError("At least one source project or asset must be supplied.")
    entries = []
    seen = set()
    for role, source in assets:
        archive_path = safe_archive_path(role + "/" + source.name)
        if archive_path in seen:
            raise ValueError("Duplicate package path: " + archive_path)
        seen.add(archive_path)
        entries.append({
            "archivePath": archive_path, "role": role, "sourceName": source.name,
            "size": source.stat().st_size, "sha256": sha256_file(source),
            "preservation": "opaque-byte-preserving",
        })
    output = Path(output).expanduser().resolve()
    if any(output == source for _role, source in assets):
        raise ValueError("Package output must not overwrite any source asset.")
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_name(output.name + ".tmp")
    manifest = {
        "format": "KinetixInterchangePackage", "version": 1,
        "createdBy": "Kinetix Studio Interchange Packager",
        "compatibility": "source-preservation-not-node-translation",
        "assets": entries,
        "warning": "All source files are preserved byte-for-byte. Dependencies must be added explicitly; arbitrary Cinema 4D/OFX proprietary nodes are not reconstructed in Kinetix or Blender.",
    }
    try:
        with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            archive.writestr("Kinetix-Interchange-Manifest.json", json.dumps(manifest, indent=2))
            for entry, (_role, source) in zip(entries, assets):
                archive.write(source, entry["archivePath"])
        os.replace(temporary, output)
    finally:
        if temporary.exists():
            temporary.unlink()
    return manifest


def verify_package(filename):
    with zipfile.ZipFile(filename, "r") as archive:
        bad = archive.testzip()
        if bad:
            raise ValueError("Corrupt ZIP member: " + bad)
        names = archive.namelist()
        if len(names) != len(set(names)):
            raise ValueError("Package contains duplicate archive paths.")
        if any(safe_archive_path(name) != name for name in names):
            raise ValueError("Package contains an unsafe archive path.")
        manifest_name = "Kinetix-Interchange-Manifest.json"
        if manifest_name not in names:
            raise ValueError("Package manifest is missing.")
        manifest = json.loads(archive.read(manifest_name).decode("utf-8"))
        verified = []
        for entry in manifest.get("assets", []):
            name = safe_archive_path(entry.get("archivePath", ""))
            if name not in names:
                raise ValueError("Package is missing " + name)
            data = archive.read(name)
            digest = hashlib.sha256(data).hexdigest()
            if digest != entry.get("sha256") or len(data) != int(entry.get("size", -1)):
                raise ValueError("Checksum/size mismatch for " + name)
            verified.append(name)
        if len(verified) != len(names) - 1:
            raise ValueError("Package contains unmanifested entries.")
        return {"valid": True, "assets": len(verified), "files": verified, "compatibility": manifest.get("compatibility")}


def extract_package(filename, destination):
    report = verify_package(filename)
    destination = Path(destination).resolve()
    destination.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(filename, "r") as archive:
        for name in archive.namelist():
            safe = safe_archive_path(name)
            target = (destination / safe).resolve()
            if destination not in target.parents and target != destination:
                raise ValueError("Archive path escapes extraction directory.")
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(name) as source, target.open("wb") as output:
                shutil.copyfileobj(source, output, length=1024 * 1024)
    return report


def self_test():
    with tempfile.TemporaryDirectory(prefix="kinetix-package-test-") as root:
        root = Path(root)
        project = root / "scene.c4d"
        cache = root / "smoke.vdb"
        project.write_bytes(b"native-project-bytes\x00\x01")
        cache.write_bytes(b"volume-cache-bytes\x02\x03")
        package = root / "test.kixpack"
        manifest = create_package(package, [("source-project", project), ("volume-cache", cache)])
        assert len(manifest["assets"]) == 2
        report = verify_package(package)
        assert report["valid"] and report["assets"] == 2
        extracted = root / "extracted"
        extract_package(package, extracted)
        assert (extracted / "source-project" / project.name).read_bytes() == project.read_bytes()
        assert (extracted / "volume-cache" / cache.name).read_bytes() == cache.read_bytes()
    for unsafe in ("../escape", "/absolute", "a/../../b"):
        try:
            safe_archive_path(unsafe)
        except ValueError:
            pass
        else:
            raise AssertionError("Unsafe archive path accepted: " + unsafe)
    print("Kinetix interchange package self-test passed.")


def main():
    parser = argparse.ArgumentParser(description="Preserve native projects, caches and sidecars in a checksummed Kinetix package.")
    parser.add_argument("--self-test", action="store_true")
    sub = parser.add_subparsers(dest="command")
    create = sub.add_parser("create")
    create.add_argument("--output", required=True)
    create.add_argument("--asset", action="append", default=[], metavar="ROLE=PATH", help="Repeat to include every external dependency/cache.")
    verify = sub.add_parser("verify")
    verify.add_argument("package")
    extract = sub.add_parser("extract")
    extract.add_argument("package")
    extract.add_argument("--output", required=True)
    args = parser.parse_args()
    if args.self_test:
        self_test()
    elif args.command == "create":
        assets = [parse_asset(item) for item in args.asset]
        manifest = create_package(args.output, assets)
        print("Created byte-preserving package:", args.output, "with", len(manifest["assets"]), "assets.")
    elif args.command == "verify":
        print(json.dumps(verify_package(args.package), indent=2))
    elif args.command == "extract":
        print(json.dumps(extract_package(args.package, args.output), indent=2))
    else:
        parser.error("Choose create, verify, extract or --self-test.")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Kinetix interchange package error:", error, file=sys.stderr)
        sys.exit(1)
