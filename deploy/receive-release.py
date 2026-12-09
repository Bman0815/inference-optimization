#!/usr/bin/env python3
"""Receive an application release through a restricted SSH deployment key."""

import fcntl
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
import urllib.error

BASE = Path.home() / ".local/share/inference-optimization"
RELEASES = BASE / "releases"
NODE = Path.home() / ".local/share/inference-optimization-runtime/node/bin/node"
GH = Path.home() / ".local/share/inference-optimization-runtime/gh/bin/gh"
REPOSITORY = "lxe/inference-optimization"
SERVICE = "inference-optimization.service"
CURRENT = BASE / "current"
MAX_ARCHIVE = 128 * 1024 * 1024
MAX_EXPANDED = 256 * 1024 * 1024
MAX_FILES = 25000


def health(port, expected, timeout=15):
    """Verify that this release serves its manifest and catalog."""
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        try:
            with urllib.request.urlopen(
                f"http://127.0.0.1:{port}/release.json", timeout=2
            ) as response:
                release = json.load(response)
            with urllib.request.urlopen(
                f"http://127.0.0.1:{port}/api/meta?include_sources=false", timeout=2
            ) as response:
                meta = json.load(response)
            if release == expected and meta["total"] == expected["techniques"]:
                return
        except (OSError, ValueError, KeyError, urllib.error.URLError):
            pass
        time.sleep(0.3)
    raise RuntimeError("Release health check failed")


def receive(archive):
    received = 0
    with archive.open("wb") as target:
        while True:
            block = sys.stdin.buffer.read(1024 * 1024)
            if not block:
                break
            received += len(block)
            if received > MAX_ARCHIVE:
                raise ValueError("Release archive exceeds size limit")
            target.write(block)


def verify_release(envelope, directory, commit):
    """Verify the signed build before opening or executing its contents."""
    names = {"inference-release.tar.gz", "inference-attestation.jsonl"}
    seen = set()
    with tarfile.open(envelope, "r:") as package:
        for member in package:
            if member.name not in names or member.name in seen or not member.isfile():
                raise ValueError("Invalid release envelope")
            seen.add(member.name)
            if member.size > MAX_ARCHIVE:
                raise ValueError("Release envelope member exceeds size limit")
            with (
                package.extractfile(member) as source,
                (directory / member.name).open("xb") as output,
            ):
                shutil.copyfileobj(source, output)
    if seen != names:
        raise ValueError("Missing signed release or attestation")
    archive = directory / "inference-release.tar.gz"
    bundle = directory / "inference-attestation.jsonl"
    subprocess.run(
        [
            str(GH),
            "attestation",
            "verify",
            str(archive),
            "--bundle",
            str(bundle),
            "--repo",
            REPOSITORY,
            "--signer-workflow",
            REPOSITORY + "/.github/workflows/deploy.yml",
            "--source-ref",
            "refs/heads/main",
            "--source-digest",
            commit,
            "--deny-self-hosted-runners",
        ],
        check=True,
        timeout=90,
    )
    request = urllib.request.Request(
        "https://api.github.com/repos/" + REPOSITORY + "/git/ref/heads/main",
        headers={
            "User-Agent": "InferenceOptimizationDeploy/1.0",
            "Accept": "application/vnd.github+json",
        },
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        current = json.load(response)["object"]["sha"]
    if current != commit:
        raise ValueError("Refusing a release that is no longer the main branch tip")
    return archive


def extract(archive, destination):
    expanded = 0
    files = 0
    with tarfile.open(archive, "r:gz") as package:
        for member in package:
            path = PurePosixPath(member.name)
            if path == PurePosixPath(".") and member.isdir():
                continue
            if path.is_absolute() or ".." in path.parts or not path.parts:
                raise ValueError("Invalid archive path")
            if path.parts[0] not in {
                "server.mjs",
                "dist",
                "scripts",
                "node_modules",
                ".generated",
            }:
                raise ValueError("Unexpected release file")
            files += 1
            expanded += member.size
            if files > MAX_FILES or expanded > MAX_EXPANDED:
                raise ValueError("Expanded release exceeds size limit")
            target = destination.joinpath(*path.parts)
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            elif member.isfile():
                target.parent.mkdir(parents=True, exist_ok=True)
                with package.extractfile(member) as source, target.open("xb") as output:
                    shutil.copyfileobj(source, output)
            else:
                raise ValueError("Only regular files and directories are accepted")


def switch(target):
    temporary_link = BASE / ".next-release"
    temporary_link.unlink(missing_ok=True)
    temporary_link.symlink_to(target)
    os.replace(temporary_link, CURRENT)


def restart():
    subprocess.run(["systemctl", "--user", "restart", SERVICE], check=True)


def deploy(commit):
    RELEASES.mkdir(parents=True, exist_ok=True)
    with (BASE / "deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(
            dir=RELEASES, prefix=".incoming-"
        ) as temporary:
            directory = Path(temporary)
            envelope = directory / "release-envelope.tar"
            stage = directory / "app"
            stage.mkdir()
            receive(envelope)
            archive = verify_release(envelope, directory, commit)
            extract(archive, stage)
            expected = json.loads((stage / "dist/release.json").read_text())
            if (
                expected.get("commit") != commit
                or not isinstance(expected.get("techniques"), int)
                or expected["techniques"] < 1
            ):
                raise ValueError("Release manifest does not match deployment")
            for required in (
                "server.mjs",
                ".generated/catalog.sqlite",
                "dist/index.html",
                "dist/NOTICE.txt",
            ):
                if not (stage / required).is_file():
                    raise ValueError("Incomplete release")
            environment = dict(
                os.environ, HOST="127.0.0.1", PORT="18848", NODE_ENV="production"
            )
            with (directory / "smoke.log").open("w") as log:
                process = subprocess.Popen(
                    [str(NODE), str(stage / "server.mjs")],
                    cwd=stage,
                    env=environment,
                    stdout=log,
                    stderr=log,
                )
                try:
                    health(18848, expected)
                    if process.poll() is not None:
                        raise RuntimeError("Staging server exited")
                finally:
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
            # Keep releases immutable, including when a workflow is retried.
            release = RELEASES / commit
            if release.exists():
                existing = json.loads((release / "dist/release.json").read_text())
                if existing != expected:
                    raise ValueError("Existing release has a different manifest")
            else:
                stage.rename(release)
            previous = CURRENT.resolve(strict=True)
            switch(release)
            try:
                restart()
                health(18847, expected)
            except Exception:
                switch(previous)
                restart()
                raise
            # Retain the current and previous deployment plus recent automated
            # releases. Do not touch older manually managed release directories.
            automated = sorted(
                [
                    p
                    for p in RELEASES.iterdir()
                    if p.is_dir()
                    and not p.is_symlink()
                    and re.fullmatch(r"[0-9a-f]{40}", p.name)
                ],
                key=lambda p: p.stat().st_mtime,
                reverse=True,
            )
            keep = {release, previous, *automated[:5]}
            for path in automated:
                if path not in keep:
                    shutil.rmtree(path)
            print(
                f"Published {commit} ({expected['techniques']} techniques)", flush=True
            )


if __name__ == "__main__":
    command = os.environ.get("SSH_ORIGINAL_COMMAND", "")
    match = re.fullmatch(r"deploy ([0-9a-f]{40})", command)
    if not match:
        sys.exit("Restricted deployment key: expected a release commit")
    deploy(match.group(1))
