"""Exercise a fresh local test instance with one repeated PNG."""

import argparse
import time
from io import BytesIO

import httpx
from PIL import Image


def verify(client, uploads):
    image = BytesIO()
    Image.new("RGB", (16, 16), "blue").save(image, "PNG")
    files = {"file": ("test.png", image.getvalue(), "image/png")}
    for _ in range(uploads):
        result = client.post("/api/upload", files=files).raise_for_status()
        submission = result.json()["submission_id"]
    response = client.post("/api/upload", files=files)
    delay = response.headers.get("Retry-After", "")
    if response.status_code != 429 or not delay.isdigit() or int(delay) < 1:
        raise ValueError(
            f"Expected 429 and Retry-After, got {response.status_code}, {delay!r}"
        )
    print(f"PASS upload limit, retry after {delay}s")
    client.get(f"/api/submissions/{submission}").raise_for_status()
    client.get("/api/health").raise_for_status()
    print("PASS independent reads and health check")
    time.sleep(int(delay))
    client.post("/api/upload", files=files).raise_for_status()
    print("PASS upload recovered")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    parser.add_argument("--uploads", default=10, type=int)
    args = parser.parse_args()
    if args.uploads < 1:
        parser.error("--uploads must be positive")
    try:
        with httpx.Client(base_url=args.base_url, timeout=10) as api:
            verify(api, args.uploads)
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        raise SystemExit(f"FAIL {exc}") from exc
