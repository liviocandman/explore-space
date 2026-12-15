import base64
import json
import zlib

from loguru import logger

from app.core.redis_client import get_redis
from app.models.schemas import EphemerisData, OrbitLineProfile
from app.services.body_catalog import MOON_PARENTS
from app.services.orbit_line_service import ALGORITHM_VERSION
from app.services.spice_kernel_manager import get_spice_runtime_status
from app.services.spice_windows import OUTER_PLANET_BARYCENTERS

CACHE_NAMESPACE_VERSION = "v2"
UNINITIALIZED_KERNEL_VERSION = "uninitialized"

TTL_FULL_ORBIT_SECONDS = 2592000  # 30 days
TTL_TRAJECTORY_SECONDS = 172800  # 48 hours
TTL_DEFAULT_SHORT_SECONDS = 21600  # 6 hours

_TTL = {
    frozenset({"599", "699", "799", "899"}): 86400,
    frozenset({"399"}): 3600,
}


def _resolve_kernel_version(kernel_version: str | None = None) -> str:
    if kernel_version:
        return kernel_version

    status = get_spice_runtime_status()
    version = getattr(status, "version", None)
    manifest_sha256 = getattr(status, "manifest_sha256", None)

    if version and manifest_sha256:
        return f"{version}-{manifest_sha256[:12]}"
    if version:
        return version
    if manifest_sha256:
        return manifest_sha256[:12]
    return UNINITIALIZED_KERNEL_VERSION


def _get_ttl(
    body_id: str,
    span_days: int = 1,
    full_orbit: bool = False,
    orbit_line_only: bool = False,
) -> int:
    # Full static orbits (including orbit-line-only full orbits) last 30 days.
    if full_orbit:
        return TTL_FULL_ORBIT_SECONDS

    # Multi-day dynamic trajectories (including orbit-line-only trajectories) last 48 hours.
    if span_days > 1:
        return TTL_TRAJECTORY_SECONDS

    # Short single-day queries (span_days <= 1), including orbit-line-only, keep per-body TTLs.
    _ = orbit_line_only
    for ids, ttl in _TTL.items():
        if body_id in ids:
            return ttl
    return TTL_DEFAULT_SHORT_SECONDS


def _cache_key(
    body_id: str,
    date: str,
    center: str = "10",
    span_days: int = 30,
    full_orbit: bool = False,
    orbit_ready: bool = False,
    orbit_profile: OrbitLineProfile = OrbitLineProfile.AUTO,
    orbit_line_only: bool = False,
    kernel_version: str | None = None,
) -> str:
    resolved_kernel_version = _resolve_kernel_version(kernel_version)
    parts = [
        f"ephemeris:{CACHE_NAMESPACE_VERSION}",
        f"k_{resolved_kernel_version}",
        body_id,
    ]
    # Only dynamic outer-planet entries carry the barycentric fallback marker.
    if body_id in OUTER_PLANET_BARYCENTERS and not full_orbit:
        parts.append("dynamic_state_v3")
    if center != "10":
        parts.append(f"center_{center}")
    parts.append(date)
    parts.append(f"span_{span_days}")

    if full_orbit:
        parts.append("full_orbit")

    if orbit_ready:
        parts.append(f"orbit_ready_{ALGORITHM_VERSION}")
        if orbit_profile != OrbitLineProfile.AUTO:
            parts.append(f"profile_{orbit_profile.value}")
    # This option changes the payload even when orbit-ready generation is off.
    if orbit_line_only:
        parts.append("orbit_line_only")

    return ":".join(parts)


def _moon_year_cache_key(
    body_id: str,
    year: int,
    kernel_version: str | None = None,
) -> str:
    resolved_kernel_version = _resolve_kernel_version(kernel_version)
    return (
        f"ephemeris:{CACHE_NAMESPACE_VERSION}"
        f":k_{resolved_kernel_version}:moon:{body_id}:year:{year}"
    )


async def get_bulk_cached(
    body_ids: list[str],
    date: str,
    center: str = "10",
    span_days: int = 30,
    full_orbit: bool = False,
    orbit_ready: bool = False,
    orbit_profile: OrbitLineProfile = OrbitLineProfile.AUTO,
    orbit_line_only: bool = False,
    kernel_version: str | None = None,
) -> tuple[list[EphemerisData], list[str]]:
    try:
        redis = get_redis()
        if not redis:
            return [], body_ids

        if not body_ids:
            return [], []

        resolved_kernel_version = _resolve_kernel_version(kernel_version)
        cache_entries = [
            (
                bid,
                _cache_key(
                    bid,
                    date,
                    center=center,
                    span_days=span_days,
                    full_orbit=full_orbit,
                    orbit_ready=orbit_ready,
                    orbit_profile=orbit_profile,
                    orbit_line_only=orbit_line_only,
                    kernel_version=resolved_kernel_version,
                ),
            )
            for bid in body_ids
        ]
        raw_values = await redis.mget(*(key for _, key in cache_entries))

        cached, missing = [], []
        for (bid, _key), raw in zip(cache_entries, raw_values):
            if raw:
                try:
                    payload = json.loads(raw)

                    # The engine produces orbitLine only for moons. Mixed initial
                    # requests also contain planets and the Sun, whose cache entries
                    # remain valid without that optional representation.
                    if orbit_ready and bid in MOON_PARENTS:
                        orbit_line_payload = payload.get("orbitLine")
                        points_payload = (
                            orbit_line_payload.get("points")
                            if isinstance(orbit_line_payload, dict)
                            else None
                        )
                        if not isinstance(points_payload, list) or len(points_payload) < 2:
                            missing.append(bid)
                            continue

                    cached.append(EphemerisData.model_validate(payload))
                except Exception as exc:
                    logger.warning(f"[Cache] Invalid cached payload for {bid}: {exc}")
                    missing.append(bid)
            else:
                missing.append(bid)

        if len(raw_values) < len(cache_entries):
            missing.extend(bid for bid, _key in cache_entries[len(raw_values) :])

        return cached, missing
    except Exception as e:
        logger.error(f"[Cache] Error reading from Redis: {e}")
        return [], body_ids


async def set_bulk_cached(
    date: str,
    items: list[EphemerisData],
    center: str = "10",
    span_days: int = 30,
    full_orbit: bool = False,
    orbit_ready: bool = False,
    orbit_profile: OrbitLineProfile = OrbitLineProfile.AUTO,
    orbit_line_only: bool = False,
    kernel_version: str | None = None,
) -> None:
    try:
        redis = get_redis()
        if not redis or not items:
            return

        resolved_kernel_version = _resolve_kernel_version(kernel_version)
        pipeline = redis.pipeline()
        for item in items:
            key = _cache_key(
                item.body_id,
                date,
                center=center,
                span_days=span_days,
                full_orbit=full_orbit,
                orbit_ready=orbit_ready,
                orbit_profile=orbit_profile,
                orbit_line_only=orbit_line_only,
                kernel_version=resolved_kernel_version,
            )
            ttl = _get_ttl(
                item.body_id,
                span_days=span_days,
                full_orbit=full_orbit,
                orbit_line_only=orbit_line_only,
            )
            pipeline.set(key, item.model_dump_json(by_alias=True), ex=ttl)
        await pipeline.exec()
    except Exception as e:
        logger.error(f"[Cache] Error writing to Redis: {e}")


async def get_moon_year_cached(
    body_id: str,
    year: int,
    kernel_version: str | None = None,
) -> EphemerisData | None:
    try:
        redis = get_redis()
        if not redis:
            return None

        key = _moon_year_cache_key(body_id, year, kernel_version=kernel_version)
        compressed_base64 = await redis.get(key)
        if compressed_base64:
            compressed_data = base64.b64decode(compressed_base64)
            json_str = zlib.decompress(compressed_data).decode("utf-8")
            return EphemerisData.model_validate(json.loads(json_str))
        return None
    except Exception as e:
        logger.error(f"[Cache] Error reading compressed moon year from Redis: {e}")
        return None


async def set_moon_year_cached(
    body_id: str,
    year: int,
    data: EphemerisData,
    kernel_version: str | None = None,
) -> None:
    try:
        redis = get_redis()
        if not redis:
            return

        key = _moon_year_cache_key(body_id, year, kernel_version=kernel_version)
        json_str = data.model_dump_json(by_alias=True)
        compressed_data = zlib.compress(json_str.encode("utf-8"))
        compressed_base64 = base64.b64encode(compressed_data).decode("utf-8")

        # Cache for 30 days since it's a full year for a fixed kernel version
        await redis.set(key, compressed_base64, ex=TTL_FULL_ORBIT_SECONDS)
    except Exception as e:
        logger.error(f"[Cache] Error writing compressed moon year to Redis: {e}")
