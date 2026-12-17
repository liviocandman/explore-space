from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import spiceypy as spice
from loguru import logger

from app.core.config import settings
from app.services.asset_contract import KERNEL_PATHS, PROFILE, VALIDATOR_VERSION, read_json, validate_lock
from app.services.body_catalog import ALL_BODY_IDS
from app.services.kernel_installation import effective_directory, verify_installation
from app.services.spice_windows import OUTER_PLANET_BARYCENTERS, resolve_target_observer


@dataclass
class SpiceRuntimeStatus:
    enabled: bool = False
    ready: bool = False
    kernels_present: bool = False
    coverage_validated: bool = False
    version: str | None = None
    manifest_sha256: str | None = None
    archive_sha256: str | None = None
    validation_profile: str | None = None
    validator_version: str | None = None
    loaded_files: list[str] = field(default_factory=list)
    covered_body_ids: list[str] = field(default_factory=list)
    missing_required_ids: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    coverage_windows_et: dict[str, list[tuple[float, float]]] = field(default_factory=dict)


_status = SpiceRuntimeStatus()
_preverified_boot: tuple[Path, dict, dict, bool] | None = None


def register_preverified_installation(
    directory: Path,
    lock: dict,
    manifest: dict,
    *,
    verified_hashes: bool = False,
) -> None:
    """Record a kernel installation already verified during this process boot."""
    global _preverified_boot
    _preverified_boot = (directory.resolve(), lock, manifest, verified_hashes)


def _consume_preverified_installation(
    directory: Path,
    lock: dict,
    *,
    require_hashes: bool,
) -> dict | None:
    global _preverified_boot
    if _preverified_boot is None:
        return None
    cached_dir, cached_lock, cached_manifest, cached_verified_hashes = _preverified_boot
    _preverified_boot = None
    if require_hashes and not cached_verified_hashes:
        return None
    if cached_dir == directory.resolve() and cached_lock == lock:
        return cached_manifest
    return None


def _index_coverage(coverage: dict) -> dict[str, list[tuple[float, float]]]:
    by_body = defaultdict(list)
    for entries in coverage.values():
        for entry in entries:
            by_body[entry["bodyId"]].extend(entry["windowsET"])

    result = {}
    for body_id, windows in by_body.items():
        merged: list[tuple[float, float]] = []
        for start, end in sorted(windows):
            if merged and start <= merged[-1][1]:
                earlier_start, earlier_end = merged[-1]
                merged[-1] = (earlier_start, max(end, earlier_end))
            else:
                merged.append((start, end))
        result[body_id] = merged
    return result


def initialize_spice_kernels(
    kernel_directory: Path | None = None,
    *,
    kernel_lock: dict | None = None,
    validate_coverage: bool = True,
    verify_hashes: bool | None = None,
) -> SpiceRuntimeStatus:
    """Load once before HTTP startup. No downloader, background reload or hot swap."""
    global _status
    if _status.ready:
        raise RuntimeError("SPICE is already active; restart to activate another release")
    _status = SpiceRuntimeStatus(enabled=settings.spice_enabled)
    if not settings.spice_enabled:
        return _status
    try:
        lock = validate_lock(kernel_lock if kernel_lock is not None else read_json(settings.spice_lock_path), "kernels")
        directory = effective_directory(settings.spice_kernel_root, lock) if kernel_directory is None else kernel_directory
        effective_verify_hashes = (
            settings.spice_verify_sha256_on_boot if verify_hashes is None else verify_hashes
        )
        manifest = _consume_preverified_installation(
            directory,
            lock,
            require_hashes=effective_verify_hashes,
        )
        if manifest is None:
            manifest = verify_installation(directory, lock, verify_hashes=effective_verify_hashes)
        descriptor = lock["current"]
        _status.version = descriptor["version"]
        _status.manifest_sha256 = descriptor["manifest"]["sha256"]
        _status.archive_sha256 = descriptor["archive"]["sha256"]
        _status.validation_profile = PROFILE
        _status.validator_version = VALIDATOR_VERSION
        _status.kernels_present = True
        if not validate_coverage:
            raise RuntimeError("runtime coverage validation is required before readiness")
        spice.kclear()
        for name in KERNEL_PATHS:
            path = directory / name
            spice.furnsh(str(path))
            _status.loaded_files.append(str(path))
        for body_id in ALL_BODY_IDS:
            target, observer = resolve_target_observer(body_id)
            try:
                spice.spkpos(target, 0.0, "ECLIPJ2000", "NONE", observer)
                _status.covered_body_ids.append(body_id)
            except Exception:
                _status.missing_required_ids.append(body_id)
        # Full-orbit planet paths intentionally retain barycenter targets.
        for body_id in OUTER_PLANET_BARYCENTERS:
            target, observer = resolve_target_observer(body_id, full_orbit=True)
            try:
                spice.spkpos(target, 0.0, "ECLIPJ2000", "NONE", observer)
            except Exception:
                _status.missing_required_ids.append(f"{body_id}:fullOrbit")
        if _status.missing_required_ids:
            raise RuntimeError("Missing required relative-state coverage: " + ", ".join(_status.missing_required_ids))
        if spice.ktotal("ALL") != 8:
            raise RuntimeError("expected exactly eight loaded kernels")
        _status.coverage_windows_et = _index_coverage(manifest["coverage"])
        _status.coverage_validated = True
        _status.ready = len(_status.loaded_files) == 8
        logger.info("[SPICE] version={} kernels=8 profile={} bodies={}", _status.version, PROFILE, len(ALL_BODY_IDS))
    except Exception as exc:
        _status.errors.append(str(exc))
        spice.kclear()
        _status.loaded_files = []
        raise RuntimeError(f"SPICE installation not ready; run scripts/fetch_kernels.py --ensure: {exc}") from exc
    return _status


def shutdown_spice_kernels() -> None:
    global _preverified_boot
    _preverified_boot = None
    try:
        spice.kclear()
    finally:
        _status.ready = False
        _status.loaded_files = []


def get_spice_runtime_status() -> SpiceRuntimeStatus:
    return _status


def assert_spice_ready() -> None:
    if not _status.enabled:
        raise RuntimeError("SPICE is disabled by configuration.")
    if not _status.ready:
        raise RuntimeError("SPICE kernels are not ready.")
