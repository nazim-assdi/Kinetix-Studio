#!/usr/bin/env python3
"""Dispatch frame chunks to authenticated Kinetix Cycles workers and verify outputs."""
import argparse
import hashlib
import io
import json
import os
import shutil
import signal
import sys
import threading
import tempfile
import time
import urllib.error
import urllib.request
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path, PurePosixPath

EXR_MAGIC = bytes((0x76, 0x2F, 0x31, 0x01))
PNG_MAGIC = bytes((0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A))

ACTIVE_REMOTE_JOBS = {}
ACTIVE_REMOTE_JOBS_LOCK = threading.RLock()


def register_remote_job(worker, token, job_id):
    with ACTIVE_REMOTE_JOBS_LOCK:
        ACTIVE_REMOTE_JOBS[job_id] = (worker.rstrip("/"), token)


def unregister_remote_job(job_id):
    with ACTIVE_REMOTE_JOBS_LOCK:
        ACTIVE_REMOTE_JOBS.pop(job_id, None)


def cancel_remote_job(worker, token, job_id, attempts=4):
    url = worker.rstrip("/") + "/v1/jobs/" + job_id
    for attempt in range(attempts):
        try:
            raw, _ = request(url, token, method="DELETE", timeout=6)
            payload = json.loads(raw.decode("utf-8")) if raw else {}
            state = payload.get("status")
            if state == "deleted" or state == "not-found":
                return True
            if state == "cancelling" and attempt + 1 < attempts:
                time.sleep(1.0)
                continue
            return state == "deleted"
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return True
            if error.code == 409 and attempt + 1 < attempts:
                time.sleep(1.0)
                continue
            return False
        except Exception:
            if attempt + 1 < attempts:
                time.sleep(1.0)
                continue
            return False
    return False


def cancel_active_remote_jobs(signum=None, _frame=None):
    with ACTIVE_REMOTE_JOBS_LOCK:
        active = list(ACTIVE_REMOTE_JOBS.items())
    for job_id, (worker, token) in active:
        if not cancel_remote_job(worker, token, job_id):
            print("Remote worker cancellation/cleanup needs retry for {}".format(job_id), file=sys.stderr)
    if signum is not None:
        raise SystemExit(128 + int(signum))




def partition_frames(start, end, chunk_size):
    if not isinstance(start, int) or not isinstance(end, int) or not isinstance(chunk_size, int):
        raise ValueError("Frame bounds and chunk size must be integers.")
    if start < 1 or end < start or chunk_size < 1:
        raise ValueError("Invalid frame range or chunk size.")
    return [(first, min(end, first + chunk_size - 1)) for first in range(start, end + 1, chunk_size)]


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(4 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def request(url, token, method="GET", data=None, content_type="application/json", timeout=120):
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return response.read(), response.headers.get("Content-Type", "")


def request_json(url, token, method="GET", payload=None, timeout=120):
    body = json.dumps(payload).encode("utf-8") if payload is not None else None
    raw, _ = request(url, token, method, body, timeout=timeout)
    return json.loads(raw.decode("utf-8")) if raw else {}


def extract_chunk_archive(data, expected_start, expected_end, output_dir, job_id):
    with zipfile.ZipFile(io.BytesIO(data), "r") as archive:
        names = archive.namelist()
        if len(names) != len(set(names)):
            raise ValueError("Worker artifact contains duplicate ZIP paths.")
        for name in names:
            member = PurePosixPath(name)
            if "\\" in name or member.is_absolute() or any(part in ("", ".", "..") for part in member.parts):
                raise ValueError("Worker artifact contains an unsafe path: " + name)
        if archive.testzip() is not None:
            raise ValueError("Worker artifact ZIP failed its CRC integrity check.")
        manifest_name = "Kinetix-Cycles-Manifest.json"
        if manifest_name not in names:
            raise ValueError("Worker artifact is missing its Cycles manifest.")
        manifest = json.loads(archive.read(manifest_name).decode("utf-8"))
        expected_frames = list(range(expected_start, expected_end + 1))
        completed = sorted(set(int(value) for value in manifest.get("completedFrames", [])))
        if manifest.get("complete") is not True:
            raise ValueError("Worker manifest is not complete.")
        if manifest.get("frameStart") != expected_start or manifest.get("frameEnd") != expected_end:
            raise ValueError("Worker manifest frame range does not match the assigned chunk.")
        if completed != expected_frames:
            raise ValueError("Worker manifest has missing or unexpected completed frames.")
        for frame in expected_frames:
            name = "frame_{:06d}.exr".format(frame)
            if name not in names or archive.read(name)[:4] != EXR_MAGIC:
                raise ValueError("Worker archive has a missing or invalid EXR frame: " + name)
            destination = Path(output_dir) / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(name) as source, destination.open("wb") as target:
                shutil.copyfileobj(source, target, length=1024 * 1024)
            preview_name = "Preview-PNG/frame_{:06d}.png".format(frame)
            if preview_name in names:
                if archive.read(preview_name)[:8] != PNG_MAGIC:
                    raise ValueError("Worker archive has an invalid PNG preview: " + preview_name)
                preview_destination = Path(output_dir) / preview_name
                preview_destination.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(preview_name) as source, preview_destination.open("wb") as target:
                    shutil.copyfileobj(source, target, length=1024 * 1024)
        chunk_manifest = Path(output_dir) / "chunks" / job_id / manifest_name
        chunk_manifest.parent.mkdir(parents=True, exist_ok=True)
        chunk_manifest.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        return manifest


def run_chunk(worker, token, scene_path, scene_hash, settings, frame_range, timeout, output_dir):
    base = worker.rstrip("/")
    start, end = frame_range
    job_id = str(uuid.uuid4())
    payload = {
        "jobId": job_id, "sceneSha256": scene_hash,
        "frameStart": start, "frameEnd": end,
        "settings": settings,
    }
    request_json(base + "/v1/jobs", token, "POST", payload)
    register_remote_job(base, token, job_id)
    try:
        with open(scene_path, "rb") as handle:
            raw = handle.read()
        request(base + "/v1/jobs/" + job_id + "/scene.glb", token, "PUT", raw,
                "model/gltf-binary", timeout=timeout)
        request(base + "/v1/jobs/" + job_id + "/render", token, "POST", None, timeout=timeout)

        started = time.monotonic()
        while True:
            status = request_json(base + "/v1/jobs/" + job_id, token, timeout=120)
            state = status.get("status")
            progress = status.get("progress") or {}
            event = {
                "worker": worker,
                "frameStart": start,
                "frameEnd": end,
                "status": state,
                "percent": int(progress.get("percent", 0)),
                "completedFrames": int(progress.get("completedFrames", 0)),
            }
            print("KINETIX_CYCLES_FARM_PROGRESS:" + json.dumps(event, separators=(",", ":")), flush=True)
            print("[{}] frames {}-{}: {} {}%".format(
                worker, start, end, state, progress.get("percent", 0)), flush=True)
            if state == "complete":
                break
            if state in ("failed", "cancelled"):
                raise RuntimeError("Worker {} failed chunk {}-{}: {}".format(
                    worker, start, end, status.get("error", status.get("log", state))))
            if time.monotonic() - started > timeout:
                raise TimeoutError("Worker {} timed out on frames {}-{}.".format(worker, start, end))
            time.sleep(3)

        artifact, content_type = request(base + "/v1/jobs/" + job_id + "/artifact.zip", token,
                                         timeout=timeout)
        if "application/zip" not in content_type:
            raise ValueError("Worker returned a non-ZIP artifact.")
        manifest = extract_chunk_archive(artifact, start, end, output_dir, job_id)
        return {
            "worker": worker, "jobId": job_id, "frameStart": start, "frameEnd": end,
            "renderDevice": manifest.get("renderDevice"),
            "blenderVersion": manifest.get("blenderVersion"),
            "denoiser": manifest.get("denoiser"),
            "denoisingEnabled": manifest.get("denoisingEnabled"),
            "jobHash": manifest.get("jobHash"),
        }
    finally:
        # A completed worker has already transferred its archive; failed/cancelled
        # jobs are also deleted so worker disks and in-memory job registries do not grow.
        try:
            if not cancel_remote_job(base, token, job_id):
                print("Worker job cleanup will need retry for {}".format(job_id), file=sys.stderr)
        finally:
            unregister_remote_job(job_id)


def self_test():
    ranges = partition_frames(1, 25, 8)
    assert ranges == [(1, 8), (9, 16), (17, 24), (25, 25)]
    frames = [frame for start, end in ranges for frame in range(start, end + 1)]
    assert frames == list(range(1, 26)) and len(frames) == len(set(frames))
    for args in ((0, 10, 2), (10, 9, 2), (1, 10, 0)):
        try:
            partition_frames(*args)
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid frame range was accepted: " + repr(args))
    print("Render farm coordinator self-test passed.")


def main():
    parser = argparse.ArgumentParser(description="Render Kinetix Cycles frame ranges across LAN workers.")
    parser.add_argument("--self-test", action="store_true")
    sub = parser.add_subparsers(dest="command")
    render = sub.add_parser("render")
    render.add_argument("--scene", required=True)
    render.add_argument("--output", required=True)
    render.add_argument("--worker", action="append", required=True, help="Worker base URL, e.g. http://192.168.1.20:8765 (repeat per worker).")
    render.add_argument("--token", default=os.environ.get("KINETIX_WORKER_TOKEN", ""))
    render.add_argument("--frame-start", type=int, default=1)
    render.add_argument("--frame-end", type=int, required=True)
    render.add_argument("--chunk-size", type=int, default=8)
    render.add_argument("--width", type=int, default=1920)
    render.add_argument("--height", type=int, default=1080)
    render.add_argument("--samples", type=int, default=512)
    render.add_argument("--fps", type=int, default=24)
    render.add_argument("--timeout", type=int, default=14400)
    blender_args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    args = parser.parse_args(blender_args)
    if args.self_test:
        self_test()
        return
    if args.command != "render":
        parser.error("Choose the render subcommand or --self-test.")
    if len(args.token) < 24:
        parser.error("Set --token or KINETIX_WORKER_TOKEN to a random secret of at least 24 characters.")
    if not Path(args.scene).is_file():
        parser.error("Scene GLB does not exist.")
    if len(args.worker) < 1:
        parser.error("At least one worker is required.")
    if args.timeout < 60:
        parser.error("Timeout must be at least 60 seconds.")
    settings = {"width": args.width, "height": args.height, "samples": args.samples, "fps": args.fps}
    ranges = partition_frames(args.frame_start, args.frame_end, args.chunk_size)
    scene_hash = sha256_file(args.scene)
    output_dir = Path(args.output).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(args.scene, output_dir / "Kinetix-Scene.glb")

    assignments = [[] for _ in args.worker]
    for index, frame_range in enumerate(ranges):
        assignments[index % len(args.worker)].append(frame_range)

    results = []
    failures = []
    # If the app kills this coordinator, stop all remote worker jobs as well.
    signal.signal(signal.SIGTERM, cancel_active_remote_jobs)
    signal.signal(signal.SIGINT, cancel_active_remote_jobs)
    with ThreadPoolExecutor(max_workers=len(args.worker)) as pool:
        futures = []
        for worker, worker_ranges in zip(args.worker, assignments):
            if worker_ranges:
                futures.append(pool.submit(
                    lambda w=worker, rs=worker_ranges: [
                        run_chunk(w, args.token, args.scene, scene_hash, settings, r, args.timeout, output_dir)
                        for r in rs
                    ]
                ))
        for future in as_completed(futures):
            try:
                results.extend(future.result())
            except Exception as error:
                failures.append(str(error))
    if failures:
        raise SystemExit("Render farm failed; validated chunk files were retained for recovery:\n" + "\n".join(failures))

    expected = list(range(args.frame_start, args.frame_end + 1))
    for frame in expected:
        path = output_dir / ("frame_{:06d}.exr".format(frame))
        if not path.is_file() or path.read_bytes()[:4] != EXR_MAGIC:
            raise SystemExit("Final farm output is missing a valid EXR for frame " + str(frame))
    aggregate = {
        "format": "KinetixCyclesFarmSequence", "version": 1,
        "renderer": "Blender Cycles distributed frame workers",
        "timelineScope": "3D Studio GLB scene animation; not the full Kinetix 2D editor timeline",
        "sourceScene": "Kinetix-Scene.glb", "sourceSha256": scene_hash,
        "frameStart": args.frame_start, "frameEnd": args.frame_end,
        "totalFrames": len(expected), "completedFrames": expected, "complete": True,
        "settings": settings, "chunks": sorted(results, key=lambda item: item["frameStart"]),
        "createdAtUnix": int(time.time()),
    }
    temporary = output_dir / "Kinetix-Cycles-Farm-Manifest.json.tmp"
    temporary.write_text(json.dumps(aggregate, indent=2), encoding="utf-8")
    os.replace(temporary, output_dir / "Kinetix-Cycles-Farm-Manifest.json")
    print("Distributed Cycles render complete: {} frames from {} worker(s).".format(len(expected), len([x for x in assignments if x])))
    print("Output:", output_dir)


if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as error:
        print("Render farm HTTP error {}: {}".format(error.code, error.read().decode("utf-8", "replace")[:2000]), file=sys.stderr)
        sys.exit(1)
    except Exception as error:
        print("Render farm error:", error, file=sys.stderr)
        sys.exit(1)
