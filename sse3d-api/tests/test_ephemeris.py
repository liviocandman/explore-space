import pytest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app.models.schemas import EphemerisData, EphemerisTrajectory, EphemerisTrajectorySection, Position, OrbitLineProfile


def _mock_planet(body_id: str) -> EphemerisData:
    return EphemerisData(
        bodyId=body_id,
        name="Mock",
        position=Position(x=1.0, y=0.0, z=0.0),
        velocity=Position(x=0.0, y=0.0, z=0.0),
        timestamp="2024-01-01",
    )


@pytest.mark.asyncio
async def test_ephemeris_returns_data(client):
    with patch(
        "app.routers.ephemeris.fetch_all_spice",
        new_callable=AsyncMock,
        return_value=[_mock_planet("399")],
    ):
        response = await client.get("/api/ephemeris?date=2024-01-01&ids=399")

    assert response.status_code == 200
    data = response.json()
    assert len(data["data"]) == 1
    assert data["meta"]["source"] == "SPICE_KERNELS"


@pytest.mark.asyncio
async def test_ephemeris_with_center_body(client):
    with patch(
        "app.routers.ephemeris.get_bulk_cached",
        new_callable=AsyncMock,
        return_value=([], ["501"]),
    ):
        with patch(
            "app.routers.ephemeris.fetch_all_spice",
            new_callable=AsyncMock,
            return_value=[_mock_planet("501")],
        ) as mock_fetch:
            response = await client.get(
                "/api/ephemeris?date=2024-01-01&ids=501&center_body=599"
            )

    assert response.status_code == 200
    mock_fetch.assert_called_once_with(
        ["501"],
        "2024-01-01",
        center_body="599",
        span_days=30,
        full_orbit=False,
        orbit_ready=False,
        orbit_profile=OrbitLineProfile.AUTO,
        orbit_line_only=False,
    )


@pytest.mark.asyncio
async def test_ephemeris_fallback_when_spice_missing(client):
    with patch(
        "app.routers.ephemeris.get_bulk_cached",
        new_callable=AsyncMock,
        return_value=([], ["399"]),
    ):
        with patch(
            "app.routers.ephemeris.fetch_all_spice",
            new_callable=AsyncMock,
            return_value=[],
        ):
            response = await client.get("/api/ephemeris?date=2024-01-01&ids=399")

    assert response.status_code == 200
    payload = response.json()
    assert payload["meta"]["source"] == "SPICE_AND_FALLBACK"
    assert len(payload["data"]) >= 1


@pytest.mark.asyncio
@pytest.mark.parametrize("cache_hit", [False, True])
@pytest.mark.parametrize("approximate_anchor", [False, True])
async def test_ephemeris_reports_barycentric_approximation_in_mixed_response(client, cache_hit, approximate_anchor):
    approximate = _mock_planet("599")
    if approximate_anchor:
        approximate.reference_center = "system_barycenter"
    else:
        approximate.additional_trajectories = [EphemerisTrajectorySection(
            referenceCenter="system_barycenter",
            trajectory=[EphemerisTrajectory(position=approximate.position, timestamp="2023-12-31")],
        )]
    cached = [approximate] if cache_hit else []
    fetched = [_mock_planet("399")] if cache_hit else [_mock_planet("399"), approximate]
    missing = [body.body_id for body in fetched]
    with patch("app.routers.ephemeris.get_bulk_cached", new_callable=AsyncMock, return_value=(cached, missing)), \
         patch("app.routers.ephemeris.fetch_all_spice", new_callable=AsyncMock, return_value=fetched), \
         patch("app.routers.ephemeris.set_bulk_cached", new_callable=AsyncMock):
        response = await client.get("/api/ephemeris?date=2051-01-01&ids=399,599")

    assert response.status_code == 200
    payload = response.json()
    assert payload["meta"]["source"] == "SPICE_AND_FALLBACK"
    assert payload["meta"]["cacheHits"] == int(cache_hit)
    jupiter = payload["data"][1]
    marked = jupiter if approximate_anchor else jupiter["additionalTrajectories"][0]
    assert marked["referenceCenter"] == "system_barycenter"


@pytest.mark.asyncio
async def test_ephemeris_503_when_no_spice_and_no_fallback(client):
    with patch(
        "app.routers.ephemeris.fetch_all_spice",
        new_callable=AsyncMock,
        return_value=[],
    ):
        with patch(
            "app.routers.ephemeris.get_spice_runtime_status",
            return_value=SimpleNamespace(errors=["kernels missing"]),
        ):
            response = await client.get("/api/ephemeris?date=2024-01-01&ids=501")

    assert response.status_code == 503
    assert "SPICE kernels not ready" in response.json()["detail"]


@pytest.mark.asyncio
async def test_ephemeris_force_true_bypasses_cache(client):
    with patch(
        "app.routers.ephemeris.get_bulk_cached",
        new_callable=AsyncMock,
        return_value=([_mock_planet("399")], []),
    ) as mock_cache:
        with patch(
            "app.routers.ephemeris.fetch_all_spice",
            new_callable=AsyncMock,
            return_value=[_mock_planet("399")],
        ) as mock_fetch:
            # Call with force=true
            response = await client.get("/api/ephemeris?date=2024-01-01&ids=399&force=true")

    assert response.status_code == 200
    # Cache should NOT be called
    mock_cache.assert_not_called()
    # Fetch SHOULD be called for the ID
    mock_fetch.assert_called_once()
    assert mock_fetch.call_args[0][0] == ["399"]


@pytest.mark.asyncio
@pytest.mark.parametrize("ids", [",".join(["399"] * 33), "399,,499", ""])
async def test_ephemeris_rejects_invalid_or_oversized_batches(client, ids):
    with patch("app.routers.ephemeris.fetch_all_spice", new_callable=AsyncMock) as compute:
        response = await client.get("/api/ephemeris", params={"ids": ids})
    assert response.status_code == 422
    compute.assert_not_called()


@pytest.mark.asyncio
async def test_ephemeris_deduplicates_body_ids_before_cache_and_computation(client):
    with patch("app.routers.ephemeris.get_bulk_cached", new_callable=AsyncMock,
               return_value=([], ["399"])) as cache:
        with patch("app.routers.ephemeris.fetch_all_spice", new_callable=AsyncMock,
                   return_value=[_mock_planet("399")]) as compute:
            response = await client.get("/api/ephemeris?date=2024-01-01&ids=399,399")
    assert response.status_code == 200
    assert cache.call_args.args[0] == ["399"]
    assert compute.call_args.args[0] == ["399"]
    assert len(response.json()["data"]) == 1


@pytest.mark.asyncio
async def test_ephemeris_returns_retryable_overload_when_spice_queue_is_full(client):
    from app.services.spice_engine import SpiceCapacityError

    with patch("app.routers.ephemeris.get_bulk_cached", new_callable=AsyncMock,
               return_value=([], ["399"])):
        with patch("app.routers.ephemeris.fetch_all_spice", new_callable=AsyncMock,
                   side_effect=SpiceCapacityError("full")):
            response = await client.get("/api/ephemeris?date=2024-01-01&ids=399")
    assert response.status_code == 503
    assert response.headers["Retry-After"] == "1"


class _FakePipeline:
    def __init__(self, store: dict[str, tuple[str, int | None]], fail_exec: bool = False):
        self._store = store
        self._fail_exec = fail_exec
        self._ops: list[tuple[str, str, int | None]] = []

    def set(self, key: str, value: str, ex: int | None = None):
        self._ops.append((key, value, ex))

    async def exec(self):
        if self._fail_exec:
            raise RuntimeError("redis write failed")
        for key, value, ex in self._ops:
            self._store[key] = (value, ex)
        return [True] * len(self._ops)


class _FakeRedis:
    def __init__(self, fail_read: bool = False, fail_write: bool = False):
        self.store: dict[str, tuple[str, int | None]] = {}
        self.fail_read = fail_read
        self.fail_write = fail_write
        self.mget_calls: list[tuple[str, ...]] = []

    async def mget(self, *keys: str):
        self.mget_calls.append(keys)
        if self.fail_read:
            raise RuntimeError("redis read failed")
        return [self.store[k][0] if k in self.store else None for k in keys]

    def pipeline(self):
        return _FakePipeline(self.store, fail_exec=self.fail_write)


@pytest.mark.asyncio
async def test_ephemeris_caches_with_mode_specific_ttls(client):
    fake_redis = _FakeRedis()

    async def fake_fetch(body_ids, *_args, **_kwargs):
        return [_mock_planet(bid) for bid in body_ids]

    with patch("app.services.cache_service.get_redis", return_value=fake_redis), \
         patch("app.routers.ephemeris.fetch_all_spice", new_callable=AsyncMock, side_effect=fake_fetch):
        # 1. Full orbit -> 30 days (2592000 s)
        resp_full = await client.get("/api/ephemeris?date=2024-01-01&ids=399&fullOrbit=true")
        assert resp_full.status_code == 200
        full_keys = [k for k in fake_redis.store if ":full_orbit" in k]
        assert len(full_keys) == 1
        assert fake_redis.store[full_keys[0]][1] == 2592000

        # 2. Multi-day dynamic trajectory (spanDays=30) -> 48 hours (172800 s)
        resp_traj = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=30")
        assert resp_traj.status_code == 200
        traj_keys = [k for k in fake_redis.store if ":span_30" in k and ":full_orbit" not in k]
        assert len(traj_keys) == 1
        assert fake_redis.store[traj_keys[0]][1] == 172800

        # 3. Short query (spanDays=1) -> per-body TTLs (399=3600, 599=86400, 499=21600)
        resp_short = await client.get("/api/ephemeris?date=2024-01-01&ids=399,599,499&spanDays=1")
        assert resp_short.status_code == 200
        short_ttls = {
            body_id: next(
                ex for k, (_, ex) in fake_redis.store.items()
                if f":{body_id}:" in k and ":span_1" in k
            )
            for body_id in ("399", "599", "499")
        }
        assert short_ttls == {"399": 3600, "599": 86400, "499": 21600}

        # 4. orbitLineOnly=true follows the same mode hierarchy
        resp_line_full = await client.get("/api/ephemeris?date=2024-01-01&ids=399&fullOrbit=true&orbitLineOnly=true")
        resp_line_traj = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=30&orbitLineOnly=true")
        resp_line_short = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=1&orbitLineOnly=true")
        assert resp_line_full.status_code == 200
        assert resp_line_traj.status_code == 200
        assert resp_line_short.status_code == 200
        assert next(ex for k, (_, ex) in fake_redis.store.items() if k.endswith(":full_orbit:orbit_line_only")) == 2592000
        assert next(ex for k, (_, ex) in fake_redis.store.items() if k.endswith(":span_30:orbit_line_only")) == 172800
        assert next(ex for k, (_, ex) in fake_redis.store.items() if k.endswith(":span_1:orbit_line_only")) == 3600


@pytest.mark.asyncio
async def test_ephemeris_partial_redis_hit_fetches_only_missing_and_writes_ttl(client):
    fake_redis = _FakeRedis()

    async def fake_fetch(body_ids, *_args, **_kwargs):
        return [_mock_planet(bid) for bid in body_ids]

    with patch("app.services.cache_service.get_redis", return_value=fake_redis), \
         patch("app.routers.ephemeris.fetch_all_spice", new_callable=AsyncMock, side_effect=fake_fetch) as mock_fetch:
        # Warm 399 only
        warm = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=30")
        assert warm.status_code == 200
        mock_fetch.reset_mock()

        # Request 399 (hit) and 499 (miss)
        response = await client.get("/api/ephemeris?date=2024-01-01&ids=399,499&spanDays=30")

    assert response.status_code == 200
    payload = response.json()
    assert payload["meta"]["cacheHits"] == 1
    assert payload["meta"]["cacheMisses"] == 1
    assert [item["bodyId"] for item in payload["data"]] == ["399", "499"]
    mock_fetch.assert_awaited_once()
    assert mock_fetch.call_args.args[0] == ["499"]
    mars_key = next(k for k in fake_redis.store if ":499:" in k)
    assert fake_redis.store[mars_key][1] == 172800


@pytest.mark.asyncio
async def test_ephemeris_redis_failure_falls_back_transparently_to_spice(client):
    failing_redis = _FakeRedis(fail_read=True, fail_write=True)

    with patch("app.services.cache_service.get_redis", return_value=failing_redis), \
         patch("app.routers.ephemeris.fetch_all_spice", new_callable=AsyncMock, return_value=[_mock_planet("399")]) as mock_fetch:
        response = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=30")

    assert response.status_code == 200
    assert response.json()["data"][0]["bodyId"] == "399"
    mock_fetch.assert_awaited_once()


@pytest.mark.asyncio
async def test_ephemeris_kernel_version_change_causes_miss_and_hit_matches_miss_data(client):
    fake_redis = _FakeRedis()
    status_v1 = SimpleNamespace(version="2026-01", manifest_sha256="1" * 64, errors=[])
    status_v2 = SimpleNamespace(version="2026-02", manifest_sha256="2" * 64, errors=[])

    with patch("app.services.cache_service.get_redis", return_value=fake_redis), \
         patch("app.routers.ephemeris.fetch_all_spice", new_callable=AsyncMock, return_value=[_mock_planet("399")]) as mock_fetch:
        with patch("app.services.cache_service.get_spice_runtime_status", return_value=status_v1):
            miss_resp = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=30")
            hit_resp = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=30")

        assert miss_resp.status_code == 200
        assert hit_resp.status_code == 200
        assert miss_resp.json()["meta"]["cacheHits"] == 0
        assert hit_resp.json()["meta"]["cacheHits"] == 1
        assert hit_resp.json()["data"] == miss_resp.json()["data"]
        assert mock_fetch.await_count == 1

        # Swap kernel version -> must miss cache and recompute with SPICE
        with patch("app.services.cache_service.get_spice_runtime_status", return_value=status_v2):
            v2_resp = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=30")

        assert v2_resp.status_code == 200
        assert v2_resp.json()["meta"]["cacheHits"] == 0
        assert mock_fetch.await_count == 2
        assert len(fake_redis.store) == 2


@pytest.mark.asyncio
async def test_ephemeris_force_true_skips_redis_read_and_overwrites_entry(client):
    fake_redis = _FakeRedis()
    old_earth = _mock_planet("399")
    old_earth.position = Position(x=1.0, y=0.0, z=0.0)
    new_earth = _mock_planet("399")
    new_earth.position = Position(x=9.0, y=8.0, z=7.0)

    with patch("app.services.cache_service.get_redis", return_value=fake_redis), \
         patch("app.routers.ephemeris.fetch_all_spice", new_callable=AsyncMock, side_effect=[[old_earth], [new_earth]]):
        first = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=30")
        assert first.json()["data"][0]["position"]["x"] == 1.0
        mget_count_before_force = len(fake_redis.mget_calls)

        forced = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=30&force=true")
        assert forced.status_code == 200
        assert forced.json()["data"][0]["position"]["x"] == 9.0
        assert len(fake_redis.mget_calls) == mget_count_before_force

        # Subsequent normal read gets overwritten value from cache
        after = await client.get("/api/ephemeris?date=2024-01-01&ids=399&spanDays=30")
        assert after.json()["meta"]["cacheHits"] == 1
        assert after.json()["data"][0]["position"]["x"] == 9.0


@pytest.mark.asyncio
async def test_ephemeris_distinct_redis_keys_for_orbit_profile_and_orbit_line_only(client):
    fake_redis = _FakeRedis()

    with patch("app.services.cache_service.get_redis", return_value=fake_redis), \
         patch("app.routers.ephemeris.settings.orbit_ready_enabled", True), \
         patch("app.routers.ephemeris.fetch_all_spice", new_callable=AsyncMock, return_value=[_mock_planet("399")]):
        await client.get("/api/ephemeris?date=2024-01-01&ids=399&orbitReady=true&orbitProfile=auto")
        await client.get("/api/ephemeris?date=2024-01-01&ids=399&orbitReady=true&orbitProfile=rapid")
        await client.get("/api/ephemeris?date=2024-01-01&ids=399&orbitReady=true&orbitProfile=rapid&orbitLineOnly=true")

    assert len(fake_redis.store) == 3
