"""Fetch and verify the official Debian ARM64 OCI image layer."""
import hashlib
import json
import sys
from urllib.request import Request, urlopen

image = "https://registry-1.docker.io/v2/library/debian"
accept = ", ".join((
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.docker.distribution.manifest.v2+json",
))
with urlopen("https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/debian:pull", timeout=30) as response:
    token = json.load(response)["token"]


def get(path):
    headers = {"Authorization": f"Bearer {token}", "Accept": accept}
    return urlopen(Request(image + path, headers=headers), timeout=90)


with get("/manifests/bookworm-slim") as response:
    index = json.load(response)
manifest = next(entry["digest"] for entry in index["manifests"]
                if entry.get("platform", {}).get("architecture") == "arm64"
                and entry["platform"]["os"] == "linux")
with get("/manifests/" + manifest) as response:
    layer, = json.load(response)["layers"]
digest = hashlib.sha256()
with get("/blobs/" + layer["digest"]) as response, open(sys.argv[1], "wb") as output:
    for chunk in iter(lambda: response.read(128 * 1024), b""):
        output.write(chunk)
        digest.update(chunk)

if "sha256:" + digest.hexdigest() != layer["digest"]:
    raise SystemExit("Debian ARM64 layer digest mismatch")
