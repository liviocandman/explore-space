"""Generate the five-day Explore bootstrap with the backend's installed SPICE release.

    python sse3d-api/scripts/generate_explore_ephemeris.py 2026-12-04

The argument is a UTC date. The window starts one day before it.
"""

import argparse
import hashlib
import json
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(API_ROOT))

import spiceypy as spice  # noqa: E402

from app.services.body_catalog import BODY_NAMES  # noqa: E402
from app.services.spice_engine import _build_trajectory  # noqa: E402
from app.services.spice_kernel_manager import initialize_spice_kernels, shutdown_spice_kernels  # noqa: E402


def generate(anchor: date) -> None:
    start = datetime.combine(anchor - timedelta(days=1), time.min)
    end = start + timedelta(days=5)
    start_iso, end_iso = (dt.isoformat() + "Z" for dt in (start, end))
    status = initialize_spice_kernels()
    try:
        et_start, et_end = (spice.str2et(dt.isoformat()) for dt in (start, end))
        data = []
        for body_id in ("10", "199", "299", "399", "499", "599", "699", "799", "899"):
            # Exact physical centers and the backend's ECLIPJ2000 -> scene transform.
            # SPICE raises if a kernel cannot cover this body or interval.
            trajectory = [
                point.model_dump() for point in _build_trajectory(body_id, "10", et_start, et_end, 41)
            ]
            data.append({"bodyId": body_id, "name": BODY_NAMES[body_id], **trajectory[0], "trajectory": trajectory})
    finally:
        shutdown_spice_kernels()

    payload = {
        "meta": {"source": "SPICE_KERNELS", "kernelVersion": status.version,
                 "timestamp": start_iso, "requestedDate": anchor.isoformat()},
        "data": data,
    }
    encoded = (json.dumps(payload, separators=(",", ":"), allow_nan=False) + "\n").encode()
    digest = hashlib.sha256(encoded).hexdigest()[:16]
    filename = f"planets-{anchor}-{digest}.json"
    public = API_ROOT.parent / "public" / "ephemeris"
    public.mkdir(parents=True, exist_ok=True)
    (public / filename).write_bytes(encoded)
    manifest = {"url": f"/ephemeris/{filename}", "start": start_iso, "end": end_iso}
    pointer = public / "manifest.json"
    pointer.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"{filename}: {start_iso} to {end_iso} ({len(encoded)} bytes)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("date", type=date.fromisoformat)
    generate(parser.parse_args().date)
