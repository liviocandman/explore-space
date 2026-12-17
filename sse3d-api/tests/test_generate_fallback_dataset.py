from __future__ import annotations

import json
import math
from datetime import date
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest

from app.services.spice_kernel_manager import SpiceRuntimeStatus
from scripts.generate_fallback_dataset import (
    FALLBACK_ORBIT_BODY_IDS,
    FALLBACK_PLANET_BODY_IDS,
    PORTUGUESE_BODY_NAMES,
    generate,
)


def _mock_spkezr(target_id: str, times, ref_frame: str, abcorr: str, observer_id: str):
    assert ref_frame == "ECLIPJ2000"
    assert abcorr == "NONE"
    assert observer_id == "10"

    seed = int(target_id)
    radius = 1.0e8 * (seed % 10 + 1)

    if np.ndim(times) == 0:
        t = float(times)
        angle = (t / 1.0e7) + seed * 0.5
        state = np.array(
            [
                radius * math.cos(angle),
                radius * math.sin(angle),
                radius * 0.05 * math.sin(angle * 2.0),
                -20.0 * math.sin(angle),
                20.0 * math.cos(angle),
                1.5 * math.cos(angle * 2.0),
            ],
            dtype=float,
        )
        return state, 0.0

    times_arr = np.asarray(times, dtype=float)
    span = max(float(times_arr[-1] - times_arr[0]), 1.0)
    states = []
    for t in times_arr:
        theta = 2.0 * math.pi * (float(t) - float(times_arr[0])) / span
        states.append(
            [
                radius * math.cos(theta),
                radius * math.sin(theta),
                radius * 0.04 * math.sin(theta),
                -20.0 * math.sin(theta),
                20.0 * math.cos(theta),
                1.0 * math.cos(theta),
            ]
        )
    return np.asarray(states, dtype=float), np.zeros(len(times_arr), dtype=float)


def _mock_str2et(iso_str: str) -> float:
    from datetime import datetime

    dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00")).replace(tzinfo=None)
    epoch = datetime(2000, 1, 1, 12, 0, 0)
    return (dt - epoch).total_seconds()


def _mock_et2utc(et: float, fmt: str, prec: int) -> str:
    from datetime import datetime, timedelta

    assert fmt == "ISOC"
    dt = datetime(2000, 1, 1, 12, 0, 0) + timedelta(seconds=float(et))
    return dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[: 20 + prec]


def test_generate_writes_valid_planets_and_orbits_datasets(tmp_path: Path):
    status = SpiceRuntimeStatus(enabled=True, ready=True, version="test-kernels-2026")
    recorded_targets: list[tuple[str, bool]] = []

    def tracking_spkezr(target_id, times, ref_frame, abcorr, observer_id):
        recorded_targets.append((target_id, np.ndim(times) > 0))
        return _mock_spkezr(target_id, times, ref_frame, abcorr, observer_id)

    with (
        patch("scripts.generate_fallback_dataset.initialize_spice_kernels", return_value=status) as init_mock,
        patch("scripts.generate_fallback_dataset.shutdown_spice_kernels") as shutdown_mock,
        patch("scripts.generate_fallback_dataset.spice.str2et", side_effect=_mock_str2et),
        patch("scripts.generate_fallback_dataset.spice.spkezr", side_effect=tracking_spkezr),
        patch("scripts.generate_fallback_dataset.spice.et2utc", side_effect=_mock_et2utc),
    ):
        planets_path, orbits_path = generate(date(2026, 12, 16), tmp_path, orbit_points=180)

    init_mock.assert_called_once()
    shutdown_mock.assert_called_once()

    assert planets_path == tmp_path / "fallback_planets.json"
    assert orbits_path == tmp_path / "fallback_orbits.json"
    assert planets_path.exists()
    assert orbits_path.exists()

    planets_payload = json.loads(planets_path.read_text(encoding="utf-8"))
    assert planets_payload["meta"] == {
        "source": "FALLBACK_DATASET",
        "timestamp": "2026-12-16T00:00:00Z",
        "kernelVersion": "test-kernels-2026",
        "cached": False,
    }
    planets_data = planets_payload["data"]
    assert [body["bodyId"] for body in planets_data] == list(FALLBACK_PLANET_BODY_IDS)
    assert [body["name"] for body in planets_data] == [
        PORTUGUESE_BODY_NAMES[body_id] for body_id in FALLBACK_PLANET_BODY_IDS
    ]

    sun = planets_data[0]
    assert sun["bodyId"] == "10"
    assert sun["position"] == {"x": 0, "y": 0, "z": 0}
    assert sun["velocity"] == {"x": 0, "y": 0, "z": 0}
    assert sun["timestamp"] == "2026-12-16T00:00:00Z"
    assert "trajectory" not in sun

    for body in planets_data[1:]:
        assert "trajectory" not in body
        assert body["timestamp"] == "2026-12-16T00:00:00Z"
        for vec_key in ("position", "velocity"):
            vec = body[vec_key]
            assert set(vec.keys()) == {"x", "y", "z"}
            assert all(isinstance(v, (int, float)) and math.isfinite(v) for v in vec.values())

    # Verify ECLIPJ2000 -> scene coordinate transformation (x, z, -y) on Earth ("399").
    earth_et = _mock_str2et("2026-12-16T00:00:00")
    raw_earth_state, _ = _mock_spkezr("399", earth_et, "ECLIPJ2000", "NONE", "10")
    earth = next(b for b in planets_data if b["bodyId"] == "399")
    assert earth["position"]["x"] == pytest.approx(raw_earth_state[0])
    assert earth["position"]["y"] == pytest.approx(raw_earth_state[2])
    assert earth["position"]["z"] == pytest.approx(-raw_earth_state[1])
    assert earth["velocity"]["x"] == pytest.approx(raw_earth_state[3])
    assert earth["velocity"]["y"] == pytest.approx(raw_earth_state[5])
    assert earth["velocity"]["z"] == pytest.approx(-raw_earth_state[4])

    # Verify orbits dataset schema and compactness.
    orbits_raw = orbits_path.read_text(encoding="utf-8")
    assert ": " not in orbits_raw
    orbits_payload = json.loads(orbits_raw)
    assert orbits_payload["meta"] == {
        "source": "FALLBACK_DATASET",
        "timestamp": "2026-12-16T00:00:00Z",
        "kernelVersion": "test-kernels-2026",
        "cached": False,
    }
    orbits_data = orbits_payload["data"]
    assert [body["bodyId"] for body in orbits_data] == list(FALLBACK_ORBIT_BODY_IDS)

    for body in orbits_data:
        assert body["timestamp"] == "2026-12-16T00:00:00Z"
        assert set(body["position"].keys()) == {"x", "y", "z"}
        traj = body["trajectory"]
        assert len(traj) == 180
        for pt in traj:
            assert set(pt.keys()) == {"position", "timestamp"}
            assert "velocity" not in pt
            for coord in pt["position"].values():
                assert math.isfinite(coord)
                assert coord == round(coord, 1)

    # Outer planets must use physical center for point query and barycenter for full orbit.
    point_targets = {target for target, is_array in recorded_targets if not is_array}
    orbit_targets = {target for target, is_array in recorded_targets if is_array}
    assert {"599", "699", "799", "899"}.issubset(point_targets)
    assert {"5", "6", "7", "8", "9"}.issubset(orbit_targets)


def test_generate_shuts_down_spice_on_error(tmp_path: Path):
    status = SpiceRuntimeStatus(enabled=True, ready=True, version="test-kernels-2026")
    with (
        patch("scripts.generate_fallback_dataset.initialize_spice_kernels", return_value=status),
        patch("scripts.generate_fallback_dataset.shutdown_spice_kernels") as shutdown_mock,
        patch("scripts.generate_fallback_dataset.spice.str2et", side_effect=RuntimeError("boom")),
    ):
        with pytest.raises(RuntimeError, match="boom"):
            generate(date(2026, 12, 16), tmp_path)

    shutdown_mock.assert_called_once()
