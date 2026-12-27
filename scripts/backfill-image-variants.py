"""Create WebP copies for photos uploaded before copies were made automatically.

Runs on a PC, so it uses no Cloudflare Images quota. It only ADDS files under
variants/v1/ and never changes or deletes an original.

  node scripts/list-media-keys.mjs > media-keys.txt
  python scripts/backfill-image-variants.py media-keys.txt --limit 5   (preview)
  python scripts/backfill-image-variants.py media-keys.txt --apply

Sizes and quality must match src/lib/media/image-variants.ts.
Finished keys are remembered in <keys file>.done, so it can be stopped and re-run.
"""

import argparse
import io
import re
import sys
import time
import urllib.parse
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from PIL import Image, ImageOps

SIZES = {400: 75, 800: 78, 1600: 80}
VARIANT_PREFIX = "variants/v1/"
CACHE = "public, max-age=31536000, immutable"
EXPECTED_HOST = "media.hubsofcraftss.com"


def read_env(name: str) -> str:
    for line in Path(".env.local").read_text(encoding="utf8").splitlines():
        if line.startswith(f"{name}="):
            return line.split("=", 1)[1].strip().strip("\"'")
    sys.exit(f"{name} is missing in .env.local")


def can_have_variants(key: str) -> bool:
    return (
        key.startswith("uploads/")
        and not key.startswith("uploads/staging/")
        and ".." not in key
        and not re.search(r"\.(svg|gif)$", key, re.I)
    )


def call(base: str, secret: str, method: str, key: str, body=None) -> bytes:
    if method == "PUT" and not key.startswith(VARIANT_PREFIX):
        raise RuntimeError(f"Refusing to write outside {VARIANT_PREFIX}: {key}")
    headers = {
        "Authorization": f"Bearer {secret}",
        "User-Agent": "hoc-image-backfill/1.0",
    }
    if body is not None:
        headers["Content-Type"] = "image/webp"
        headers["Cache-Control"] = CACHE
    url = f"{base}/object?key={urllib.parse.quote(key, safe='')}"
    request = urllib.request.Request(url, data=body, headers=headers, method=method)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=15) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code < 500 and error.code != 429:
                raise
            if attempt == 3:
                raise
        except (TimeoutError, OSError):
            if attempt == 3:
                raise
        time.sleep(1 + attempt * 2)
    raise RuntimeError("unreachable")


def encode(original: bytes) -> dict[int, bytes]:
    source = Image.open(io.BytesIO(original))
    if getattr(source, "is_animated", False):
        raise ValueError("animated image")
    source = ImageOps.exif_transpose(source)
    has_alpha = source.mode in ("RGBA", "LA", "PA") or "transparency" in source.info
    image = source.convert("RGBA" if has_alpha else "RGB")
    copies = {}
    for width, quality in SIZES.items():
        resized = image
        if image.width > width:
            height = max(1, round(image.height * width / image.width))
            resized = image.resize((width, height), Image.LANCZOS)
        out = io.BytesIO()
        resized.save(out, "WEBP", quality=quality, method=5)
        copies[width] = out.getvalue()
    return copies


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("keys_file", type=Path)
    parser.add_argument("--apply", action="store_true", help="upload the copies")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--workers", type=int, default=6, help="photos at once")
    args = parser.parse_args()

    base = read_env("R2_MEDIA_PROXY_URL").rstrip("/")
    secret = read_env("R2_MEDIA_PROXY_SECRET")
    if urllib.parse.urlparse(base).hostname != EXPECTED_HOST:
        sys.exit(f"R2_MEDIA_PROXY_URL is not {EXPECTED_HOST}; stopping.")

    done_file = Path(f"{args.keys_file}.done")
    done = set(done_file.read_text().splitlines()) if done_file.exists() else set()
    all_keys = dict.fromkeys(
        line.strip() for line in args.keys_file.read_text(encoding="utf8").splitlines()
    )
    keys = [k for k in all_keys if can_have_variants(k) and k not in done]
    print(f"{len(all_keys)} keys, {len(done)} already done, {len(keys)} to do")
    if args.limit:
        keys = keys[: args.limit]

    before = failed = 0
    after = dict.fromkeys(SIZES, 0)

    def convert(key: str) -> tuple[int, dict[int, int]]:
        original = call(base, secret, "GET", key)
        copies = encode(original)
        if args.apply:
            for width, data in copies.items():
                call(base, secret, "PUT", f"{VARIANT_PREFIX}w{width}/{key}.webp", data)
        return len(original), {width: len(data) for width, data in copies.items()}

    with ThreadPoolExecutor(args.workers) as pool:
        jobs = {pool.submit(convert, key): key for key in keys}
        for index, job in enumerate(as_completed(jobs), 1):
            key = jobs[job]
            try:
                size, copies = job.result()
            except Exception as error:  # keep going; the original still works
                failed += 1
                print(f"[{index}/{len(keys)}] FAILED {key}: {error}", flush=True)
                continue
            if args.apply:
                with done_file.open("a") as handle:
                    handle.write(f"{key}\n")
            before += size
            for width, length in copies.items():
                after[width] += length
            sizes = " ".join(f"{w}:{n // 1024}KB" for w, n in copies.items())
            print(f"[{index}/{len(keys)}] {key} {size // 1024}KB -> {sizes}", flush=True)

    totals = " ".join(f"{w}:{size // 1024}KB" for w, size in after.items())
    mode = "uploaded" if args.apply else "PREVIEW ONLY, nothing uploaded"
    print(f"Done ({mode}). originals:{before // 1024}KB {totals} failed:{failed}")


if __name__ == "__main__":
    main()
