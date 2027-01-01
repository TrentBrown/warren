"""Controller and launcher policy. No I/O except the caller's authenticated metadata reads."""

from hashlib import sha256

PACKAGE = "warren-codex-qualification"
DIGEST = "sha256:56922e423a30e948cc0f0357fdd4850f021631610a091a51b36014cbfe7f3a62"
TAG = "stage-91-56922e423a30"
IMAGE = "ghcr.io/trentbrown/" + PACKAGE + "@" + DIGEST
BASE_PINS = "48e58c837fee0586fffc3cda6b2f614bcf8cd74b27cf5f976f4d456c59373d42"


def inventory_page(get, path):
    for page in range(1, 51):
        response = get(f"{path}?package_type=container&per_page=100&page={page}")
        rows = response.json()
        if not isinstance(rows, list) or len(rows) > 100:
            raise ValueError("Malformed package page")
        yield from rows
        if len(rows) < 100 and "next" not in response.links:
            return
    raise ValueError("Incomplete package inventory")


def checked_packages(get, raw, *, qualification):
    """Accept exactly the base set or base plus one. Only the latter can qualify."""
    import json

    if sha256(raw).hexdigest() != BASE_PINS or type(qualification) is not bool:
        raise ValueError("Unexpected registry policy")
    pins = json.loads(raw)
    remaining = set(pins)
    extra = False
    if any(
        item["visibility"] != "public" for item in inventory_page(get, "/user/packages")
    ):
        raise ValueError("Reader owns private packages")
    for item in inventory_page(get, "/users/TrentBrown/packages"):
        name = item["name"]
        if item["visibility"] == "public" and name not in pins and name != PACKAGE:
            continue
        if (
            item["visibility"] != "private"
            or item["owner"]["login"] != "TrentBrown"
            or item["package_type"] != "container"
            or item.get("repository") is not None
        ):
            raise ValueError("Unexpected package metadata")
        if name in remaining:
            remaining.remove(name)
        elif name == PACKAGE and not extra:
            extra = True
        else:
            raise ValueError("Unexpected or repeated package")
    if remaining or qualification and not extra:
        raise ValueError("Missing required package")
    if extra:
        response = get(
            f"/users/TrentBrown/packages/container/{PACKAGE}/versions?per_page=100"
        )
        versions = response.json()
        if (
            not isinstance(versions, list)
            or len(versions) != 1
            or "next" in response.links
            or versions[0]["name"] != DIGEST
            or versions[0]["metadata"]["container"]["tags"] != [TAG]
        ):
            raise ValueError("Qualification version changed")
        pins[PACKAGE] = {"digest": DIGEST, "tag": TAG}
    return pins


def verify_registry(get, raw, verify_manifest, *, qualification):
    """The caller verifies identity first. HEAD every selected manifest by digest."""
    pins = checked_packages(get, raw, qualification=qualification)
    for name, pin in pins.items():
        if name != PACKAGE and pin["tag"]:
            response = get(
                f"/users/TrentBrown/packages/container/{name}/versions?per_page=100"
            )
            if not any(
                row["name"] == pin["digest"]
                and pin["tag"] in row["metadata"]["container"]["tags"]
                for row in response.json()
            ):
                raise ValueError("Unverified staging tag")
        if verify_manifest(name, pin["digest"]) is not True:
            raise ValueError("Unverified registry digest")
    return pins
