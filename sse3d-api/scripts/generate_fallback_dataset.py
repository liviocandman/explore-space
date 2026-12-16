#!/usr/bin/env python3
"""Generate real SPICE fallback datasets (planets + static full orbits) for Explore 3D."""
from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from pathlib import Path

import spiceypy as spice

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.body_catalog import BODY_NAMES  # noqa: E402
from app.services.spice_engine import _build_trajectory, _to_scene_coords  # noqa: E402
from app.services.spice_kernel_manager import (  # noqa: E402
    initialize_spice_kernels,
    shutdown_spice_kernels,
)
from app.services.spice_windows import (  # noqa: E402
    _resolve_window,
    resolve_target_observer,
)

FALLBACK_PLANET_BODY_IDS: tuple[str, ...] = (
    "10",
    "199",
    "299",
    "399",
    "499",
    "599",
    "699",
    "799",
    "899",
)

FALLBACK_ORBIT_BODY_IDS: tuple[str, ...] = (
    "199",
    "299",
    "399",
    "499",
    "599",
    "699",
    "799",
    "899",
    "999",
)

PORTUGUESE_BODY_NAMES: dict[str, str] = {
    "10": "Sol",
    "199": "Mercúrio",
    "299": "Vênus",
    "399": "Terra",
    "499": "Marte",
    "599": "Júpiter",
    "699": "Saturno",
    "799": "Urano",
    "899": "Netuno",
    "999": "Plutão",
}

DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parents[2] / "src" / "lib"


def _round_vec3(vec: dict[str, float], digits: int = 1) -> dict[str, float]:
    return {
        "x": round(vec["x"], digits),
        "y": round(vec["y"], digits),
        "z": round(vec["z"], digits),
    }


def _build_planet_entry(body_id: str, anchor_iso: str, et_anchor: float) -> dict:
    name = PORTUGUESE_BODY_NAMES.get(body_id, BODY_NAMES.get(body_id, f"Body {body_id}"))
    if body_id == "10":
        return {
            "bodyId": "10",
            "name": name,
            "position": {"x": 0, "y": 0, "z": 0},
            "velocity": {"x": 0, "y": 0, "z": 0},
            "timestamp": anchor_iso,
        }

    target_id, observer_id = resolve_target_observer(body_id, full_orbit=False)
    state, _ = spice.spkezr(target_id, et_anchor, "ECLIPJ2000", "NONE", observer_id)
    return {
        "bodyId": body_id,
        "name": name,
        "position": _to_scene_coords(state[0:3]),
        "velocity": _to_scene_coords(state[3:6]),
        "timestamp": anchor_iso,
    }


def _build_orbit_entry(
    body_id: str,
    anchor_iso: str,
    et_anchor: float,
    orbit_points: int,
) -> dict:
    target_id, observer_id = resolve_target_observer(body_id, full_orbit=True)
    start_dt, end_dt, _ = _resolve_window(body_id, anchor_iso, 30, full_orbit=True)

    state, _ = spice.spkezr(target_id, et_anchor, "ECLIPJ2000", "NONE", observer_id)
    position = _round_vec3(_to_scene_coords(state[0:3]), 1)

    et_start = spice.str2et(start_dt.isoformat())
    et_end = spice.str2et(end_dt.isoformat())
    raw_trajectory = _build_trajectory(target_id, observer_id, et_start, et_end, orbit_points)
    compact_trajectory = [
        {
            "position": {
                "x": round(point.position.x, 1),
                "y": round(point.position.y, 1),
                "z": round(point.position.z, 1),
            },
            "timestamp": point.timestamp,
        }
        for point in raw_trajectory
    ]

    return {
        "bodyId": body_id,
        "name": BODY_NAMES.get(body_id, f"Body {body_id}"),
        "position": position,
        "timestamp": anchor_iso,
        "trajectory": compact_trajectory,
    }


def generate(
    anchor: date,
    output_dir: Path = DEFAULT_OUTPUT_DIR,
    orbit_points: int = 180,
) -> tuple[Path, Path]:
    if orbit_points < 2:
        raise ValueError("orbit_points must be at least 2")

    anchor_iso = f"{anchor.isoformat()}T00:00:00Z"
    output_dir.mkdir(parents=True, exist_ok=True)

    status = initialize_spice_kernels()
    try:
        et_anchor = spice.str2et(f"{anchor.isoformat()}T00:00:00")
        meta = {
            "source": "FALLBACK_DATASET",
            "timestamp": anchor_iso,
            "kernelVersion": status.version,
            "cached": False,
        }

        planets_payload = {
            "meta": meta,
            "data": [
                _build_planet_entry(body_id, anchor_iso, et_anchor)
                for body_id in FALLBACK_PLANET_BODY_IDS
            ],
        }
        orbits_payload = {
            "meta": meta,
            "data": [
                _build_orbit_entry(body_id, anchor_iso, et_anchor, orbit_points)
                for body_id in FALLBACK_ORBIT_BODY_IDS
            ],
        }
    finally:
        shutdown_spice_kernels()

    planets_path = output_dir / "fallback_planets.json"
    orbits_path = output_dir / "fallback_orbits.json"

    planets_path.write_text(
        json.dumps(planets_payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    orbits_path.write_text(
        json.dumps(orbits_payload, separators=(",", ":"), ensure_ascii=False) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    return planets_path, orbits_path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "anchor_date",
        type=date.fromisoformat,
        help="UTC anchor date in YYYY-MM-DD format (e.g. 2026-12-16).",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help="Destination directory for fallback_planets.json and fallback_orbits.json.",
    )
    parser.add_argument(
        "--orbit-points",
        type=int,
        default=180,
        help="Number of samples per full orbit trajectory (default: 180).",
    )
    args = parser.parse_args()

    planets_path, orbits_path = generate(
        args.anchor_date,
        output_dir=args.output_dir,
        orbit_points=args.orbit_points,
    )
    print(f"Generated {planets_path} ({planets_path.stat().st_size} bytes)")
    print(f"Generated {orbits_path} ({orbits_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
