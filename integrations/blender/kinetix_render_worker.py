#!/usr/bin/env python3
"""Authenticated LAN worker for resumable Blender Cycles frame chunks.

The worker accepts an embedded GLB, renders only the requested frame range with
Kinetix's existing Cycles renderer, and returns a validated ZIP artifact.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

MAX_SCENE_BYTES = 256 * 1024 * 1024
MAX_RANGE = 200_000
EXR_MAGIC = bytes((0x76, 0x2F, 0x31, 0x01))


def validate_render_request(payload):
    if not isinstance(payload, dict):
        raise ValueError("JSON request must be an object.")
    job_id = str(payload.get("jobId", ""))
    try:
        uuid.UUID(job_id)
    except (ValueError, AttributeError):
        raise ValueError("jobId must be a UUID.")
    digest = str(payload.get("sceneSha256", "")).lower()
    if not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("sceneSha256 must be a 64-character SHA-256 digest.")
    frame_start = payload.get("frameStart")
    frame_end = payload.get("frameEnd")
    if isinstance(frame_start, bool) or isinstance(frame_end, bool):
        raise ValueError("Frame bounds must be integers.")
    if not isinstance(frame_start, int) or not isinstance(frame_end, int):
        raise ValueError("Frame bounds must be integers.")
    if frame_start < 1 or frame_end < frame_start or frame_end - frame_start + 1 > MAX_RANGE:
        raise ValueError("Invalid frame range (maximum 200,000 frames per worker job).")
    settings = payload.get("settings")
    if not isinstance(settings, dict):
        raise ValueError("settings must be an object.")
    width = int(settings.get("width", 1920))
    height = int(settings.get("height", 1080))
    samples = int(settings.get("samples", 512))
    fps = int(settings.get("fps", 24))
    if not (64 <= width <= 8192 and 64 <= height <= 8192 and width * height <= 33_554_432):
        raise ValueError("Render dimensions must be 64..8192 and at most 32 megapixels.")
    if not 32 <= samples <= 4096:
        raise ValueError("Samples must be 32..4096.")
    if not 1 <= fps <= 120:
        raise ValueError("FPS must be 1..120.")
    return {
        "jobId": job_id,
        "sceneSha256": digest,
        "frameStart": frame_start,
        "frameEnd": frame_end,
        "settings": {"width": width, "height": height, "samples": samples, "fps": fps,
                     "frameStart": frame_start, "frameEnd": frame_end},
    }


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(4 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def valid_exr(path):
    try:
        with open(path, "rb") as handle:
            return handle.read(4) == EXR_MAGIC
    except OSError:
        return False


def self_test():
    payload = {
        "jobId": "d4815d86-73cb-4ed0-a50f-8147f7bce019",
        "sceneSha256": "a" * 64,
        "frameStart": 1,
        "frameEnd": 12,
        "settings": {"width": 128, "height": 72, "samples": 32, "fps": 24},
    }
    normalized = validate_render_request(payload)
    assert normalized["settings"]["frameStart"] == 1
    assert normalized["settings"]["frameEnd"] == 12
    for invalid in (
        {**payload, "frameStart": 0},
        {**payload, "frameEnd": 0},
        {**payload, "sceneSha256": "not-a-hash"},
        {**payload, "settings": {"width": 9000, "height": 72, "samples": 32, "fps": 24}},
    ):
        try:
            validate_render_request(invalid)
        except (ValueError, TypeError):
            pass
        else:
            raise AssertionError("Invalid render request was accepted: " + repr(invalid))
    print("Render worker protocol self-test passed.")


def make_handler(config):
    jobs = {}
    jobs_lock = threading.RLock()
    render_slot = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        server_version = "KinetixCyclesWorker/1.0"

        def log_message(self, _format, *_args):
            return

        def _authorized(self):
            supplied = self.headers.get("Authorization", "")
            expected = "Bearer " + config["token"]
            import hmac
            return hmac.compare_digest(supplied, expected)

        def _json(self, status, value):
            encoded = json.dumps(value, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(encoded)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(encoded)

        def _fail(self, status, message):
            self._json(status, {"error": str(message)})

        def _body_json(self, maximum=1024 * 1024):
            length = int(self.headers.get("Content-Length", "0"))
            if length < 2 or length > maximum:
                raise ValueError("Invalid JSON request size.")
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise ValueError("Incomplete request body.")
            value = json.loads(raw.decode("utf-8"))
            if not isinstance(value, dict):
                raise ValueError("JSON request must be an object.")
            return value

        def _job(self, job_id):
            if not re.fullmatch(r"[0-9a-fA-F-]{36}", job_id):
                return None
            with jobs_lock:
                return jobs.get(job_id)

        def do_GET(self):
            if not self._authorized():
                return self._fail(401, "Unauthorized.")
            path = urlparse(self.path).path.strip("/")
            if path == "health":
                return self._json(200, {
                    "ok": True, "worker": config["worker_id"],
                    "blender": config["blender"], "capacity": 1,
                })
            parts = path.split("/")
            if len(parts) not in (3, 4) or parts[0:2] != ["v1", "jobs"]:
                return self._fail(404, "Unknown endpoint.")
            job = self._job(parts[2])
            if job is None:
                return self._fail(404, "Job not found.")
            if len(parts) == 3:
                safe = {k: v for k, v in job.items() if k not in ("process", "thread", "directory")}
                return self._json(200, safe)
            if parts[3] != "artifact.zip":
                return self._fail(404, "Unknown endpoint.")
            if job["status"] != "complete":
                return self._fail(409, "Job is not complete.")
            archive_path = Path(job["directory"]) / "artifact.zip"
            try:
                with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_STORED) as archive:
                    for item in Path(job["output"]).rglob("*"):
                        if item.is_file() and item.name != "artifact.zip":
                            archive.write(item, item.relative_to(job["output"]).as_posix())
                size = archive_path.stat().st_size
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Length", str(size))
                self.send_header("Content-Disposition", 'attachment; filename="kinetix-cycles-chunk.zip"')
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                with archive_path.open("rb") as handle:
                    shutil.copyfileobj(handle, self.wfile, length=1024 * 1024)
            except (OSError, zipfile.BadZipFile) as error:
                self._fail(500, "Could not package render artifact: " + str(error))

        def do_POST(self):
            if not self._authorized():
                return self._fail(401, "Unauthorized.")
            path = urlparse(self.path).path.strip("/")
            if path == "v1/jobs":
                try:
                    request = validate_render_request(self._body_json())
                except Exception as error:
                    return self._fail(400, error)
                with jobs_lock:
                    if request["jobId"] in jobs:
                        return self._fail(409, "Job ID already exists.")
                    directory = Path(config["workspace"]) / request["jobId"]
                    scene_path = directory / "scene.glb"
                    output = directory / "output"
                    output.mkdir(parents=True, exist_ok=False)
                    jobs[request["jobId"]] = {
                        **request, "status": "awaiting-upload", "createdAt": time.time(),
                        "progress": {"percent": 0, "completedFrames": 0},
                        "scene": str(scene_path), "output": str(output),
                        "directory": str(directory), "log": "",
                    }
                return self._json(201, {"jobId": request["jobId"], "status": "awaiting-upload"})
            parts = path.split("/")
            if len(parts) != 4 or parts[:2] != ["v1", "jobs"] or parts[3] != "render":
                return self._fail(404, "Unknown endpoint.")
            job = self._job(parts[2])
            if job is None:
                return self._fail(404, "Job not found.")
            with jobs_lock:
                if job["status"] != "ready":
                    return self._fail(409, "Upload and verify the GLB scene before starting render.")
                if not render_slot.acquire(blocking=False):
                    return self._fail(409, "Worker is busy rendering another job.")
                job["status"] = "running"
                thread = threading.Thread(target=self._run_job, args=(job,), daemon=True)
                job["thread"] = thread
                thread.start()
            return self._json(202, {"jobId": job["jobId"], "status": "running"})

        def _run_job(self, job):
            process = None
            try:
                renderer = config["renderer"]
                command = [
                    config["blender"], "--background", "--factory-startup",
                    "--python", renderer, "--",
                    job["scene"], job["output"],
                    json.dumps(job["settings"], separators=(",", ":")),
                ]
                process = subprocess.Popen(
                    command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                    text=True, encoding="utf-8", errors="replace", bufsize=1,
                )
                job["process"] = process
                for line in process.stdout:
                    line = line.rstrip()
                    job["log"] = (job["log"] + line + "\n")[-30000:]
                    prefix = "KINETIX_CYCLES_PROGRESS:"
                    if line.startswith(prefix):
                        try:
                            progress = json.loads(line[len(prefix):])
                            job["progress"] = progress
                        except ValueError:
                            pass
                code = process.wait()
                if code != 0:
                    raise RuntimeError("Blender exited with code " + str(code) + ". " + job["log"][-4000:])
                manifest_path = Path(job["output"]) / "Kinetix-Cycles-Manifest.json"
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                expected_frames = list(range(job["frameStart"], job["frameEnd"] + 1))
                if manifest.get("complete") is not True:
                    raise RuntimeError("Blender manifest is not complete.")
                if manifest.get("frameStart") != job["frameStart"] or manifest.get("frameEnd") != job["frameEnd"]:
                    raise RuntimeError("Blender manifest frame bounds do not match the assigned chunk.")
                completed = sorted(set(int(v) for v in manifest.get("completedFrames", [])))
                if completed != expected_frames:
                    raise RuntimeError("Worker output contains missing or unexpected frames.")
                for frame in expected_frames:
                    frame_path = Path(job["output"]) / ("frame_{:06d}.exr".format(frame))
                    if not valid_exr(frame_path):
                        raise RuntimeError("Missing or invalid OpenEXR frame " + str(frame))
                job["manifest"] = manifest
                job["progress"] = {"percent": 100, "completedFrames": len(expected_frames)}
                job["status"] = "complete"
                job["completedAt"] = time.time()
            except Exception as error:
                job["status"] = "failed"
                job["error"] = str(error)
                job["failedAt"] = time.time()
            finally:
                job["process"] = None
                render_slot.release()

        def do_PUT(self):
            if not self._authorized():
                return self._fail(401, "Unauthorized.")
            parts = urlparse(self.path).path.strip("/").split("/")
            if len(parts) != 4 or parts[:2] != ["v1", "jobs"] or parts[3] != "scene.glb":
                return self._fail(404, "Unknown endpoint.")
            job = self._job(parts[2])
            if job is None:
                return self._fail(404, "Job not found.")
            if job["status"] != "awaiting-upload":
                return self._fail(409, "Scene upload is not expected for this job.")
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length < 20 or length > MAX_SCENE_BYTES:
                    raise ValueError("GLB upload must be between 20 bytes and 256 MB.")
                temporary = job["scene"] + ".uploading"
                digest = hashlib.sha256()
                remaining = length
                with open(temporary, "wb") as handle:
                    while remaining:
                        block = self.rfile.read(min(1024 * 1024, remaining))
                        if not block:
                            raise ValueError("Upload ended before Content-Length bytes were received.")
                        handle.write(block)
                        digest.update(block)
                        remaining -= len(block)
                if digest.hexdigest() != job["sceneSha256"]:
                    os.remove(temporary)
                    raise ValueError("Uploaded GLB SHA-256 does not match the submitted scene hash.")
                with open(temporary, "rb") as handle:
                    if handle.read(4) != b"glTF":
                        os.remove(temporary)
                        raise ValueError("Uploaded scene is not a binary GLB file.")
                os.replace(temporary, job["scene"])
                job["status"] = "ready"
                job["uploadedBytes"] = length
                return self._json(200, {"jobId": job["jobId"], "status": "ready", "sceneSha256": digest.hexdigest()})
            except Exception as error:
                return self._fail(400, error)

        def do_DELETE(self):
            if not self._authorized():
                return self._fail(401, "Unauthorized.")
            parts = urlparse(self.path).path.strip("/").split("/")
            if len(parts) != 3 or parts[:2] != ["v1", "jobs"]:
                return self._fail(404, "Unknown endpoint.")
            job = self._job(parts[2])
            if job is None:
                return self._fail(404, "Job not found.")
            process = job.get("process")
            if process and process.poll() is None:
                process.terminate()
                job["status"] = "cancelled"
                return self._json(202, {"jobId": job["jobId"], "status": "cancelling"})
            if job.get("status") == "running":
                return self._fail(409, "Job is finalizing; retry cleanup after its status changes.")
            directory = job.get("directory")
            with jobs_lock:
                jobs.pop(job["jobId"], None)
            if isinstance(directory, str):
                shutil.rmtree(directory, ignore_errors=True)
            return self._json(200, {"jobId": job["jobId"], "status": "deleted"})

    return Handler


def main():
    parser = argparse.ArgumentParser(description="Run an authenticated Kinetix Blender Cycles LAN worker.")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--blender", default=os.environ.get("KINETIX_BLENDER", "blender"))
    parser.add_argument("--host", default="127.0.0.1", help="Use 127.0.0.1 by default; use 0.0.0.0 only on a trusted LAN.")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--token", default=os.environ.get("KINETIX_WORKER_TOKEN", ""))
    parser.add_argument("--workspace", default=os.path.join(os.path.expanduser("~"), ".kinetix-render-worker"))
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    if len(args.token) < 24:
        parser.error("Set --token or KINETIX_WORKER_TOKEN to a random secret of at least 24 characters.")
    if not 1 <= args.port <= 65535:
        parser.error("Port must be between 1 and 65535.")
    renderer = os.path.join(os.path.dirname(os.path.abspath(__file__)), "kinetix_cycles_render.py")
    if not os.path.isfile(renderer):
        parser.error("Could not locate kinetix_cycles_render.py beside this worker script.")
    os.makedirs(args.workspace, exist_ok=True)
    config = {
        "blender": args.blender, "renderer": renderer, "token": args.token,
        "workspace": os.path.abspath(args.workspace), "worker_id": str(uuid.uuid4())[:8],
    }
    server = ThreadingHTTPServer((args.host, args.port), make_handler(config))
    print("Kinetix Cycles worker listening on {}:{} (worker {}).".format(args.host, args.port, config["worker_id"]))
    print("Use HTTPS/VPN for traffic outside a trusted private LAN. The worker exposes only authenticated job endpoints.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Kinetix Cycles worker.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
