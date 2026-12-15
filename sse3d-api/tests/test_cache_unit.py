import pytest
import json
from app.models.schemas import EphemerisData
from unittest.mock import patch, AsyncMock, Mock, call
from app.models.schemas import OrbitLineProfile

def test_ephemeris_data_deserialization_with_alias():
    # Isso simula o dado vindo do Redis com bodyId (alias)
    raw_json = '{"bodyId": "399", "name": "Earth", "position": {"x": 1, "y": 2, "z": 3}, "timestamp": "2024-01-01"}'
    data_dict = json.loads(raw_json)
    
    # Isso deve funcionar usando model_validate
    obj = EphemerisData.model_validate(data_dict)
    assert obj.body_id == "399"
    assert obj.name == "Earth"

@pytest.mark.asyncio
async def test_get_bulk_cached_deserialization():
    from app.services.cache_service import get_bulk_cached
    
    raw_json = '{"bodyId": "399", "name": "Earth", "position": {"x": 1, "y": 2, "z": 3}, "timestamp": "2024-01-01"}'
    
    with patch("app.services.cache_service.get_redis") as mock_get_redis:
        mock_redis = AsyncMock()
        mock_get_redis.return_value = mock_redis
        mock_redis.mget.return_value = [raw_json]
        
        cached, missing = await get_bulk_cached(["399"], "2024-01-01")
        
        mock_redis.mget.assert_awaited_once_with("ephemeris:v2:k_uninitialized:399:2024-01-01:span_30")
        mock_redis.get.assert_not_called()
        assert len(cached) == 1
        assert cached[0].body_id == "399"
        assert len(missing) == 0

@pytest.mark.asyncio
async def test_get_bulk_cached_with_center_key():
    from app.services.cache_service import get_bulk_cached

    with patch("app.services.cache_service.get_redis") as mock_get_redis:
        mock_redis = AsyncMock()
        mock_get_redis.return_value = mock_redis
        mock_redis.mget.return_value = [None]

        cached, missing = await get_bulk_cached(["501"], "2024-01-01", center="599")

        mock_redis.mget.assert_awaited_once_with("ephemeris:v2:k_uninitialized:501:center_599:2024-01-01:span_30")
        mock_redis.get.assert_not_called()
        assert cached == []
        assert missing == ["501"]

@pytest.mark.asyncio
async def test_get_bulk_cached_orbit_ready_requires_orbit_line():
    from app.services.cache_service import get_bulk_cached

    raw_json_without_orbit_line = '{"bodyId": "401", "name": "Phobos", "position": {"x": 1, "y": 2, "z": 3}, "timestamp": "2024-01-01"}'

    with patch("app.services.cache_service.get_redis") as mock_get_redis:
        mock_redis = AsyncMock()
        mock_get_redis.return_value = mock_redis
        mock_redis.mget.return_value = [raw_json_without_orbit_line]

        cached, missing = await get_bulk_cached(
            ["401"],
            "2024-01-01",
            orbit_ready=True,
            orbit_profile=OrbitLineProfile.AUTO,
        )

        mock_redis.mget.assert_awaited_once_with("ephemeris:v2:k_uninitialized:401:2024-01-01:span_30:orbit_ready_orbit-ready-v1")
        mock_redis.get.assert_not_called()
        assert cached == []
        assert missing == ["401"]

@pytest.mark.asyncio
async def test_get_bulk_cached_orbit_line_only_uses_specific_cache_key():
    from app.services.cache_service import get_bulk_cached

    with patch("app.services.cache_service.get_redis") as mock_get_redis:
        mock_redis = AsyncMock()
        mock_get_redis.return_value = mock_redis
        mock_redis.mget.return_value = [None]

        await get_bulk_cached(
            ["401"],
            "2024-01-01",
            orbit_ready=True,
            orbit_profile=OrbitLineProfile.RAPID,
            orbit_line_only=True,
        )

        mock_redis.mget.assert_awaited_once_with(
            "ephemeris:v2:k_uninitialized:401:2024-01-01:span_30:orbit_ready_orbit-ready-v1:profile_rapid:orbit_line_only"
        )
        mock_redis.get.assert_not_called()

@pytest.mark.asyncio
async def test_get_bulk_cached_full_orbit_uses_distinct_cache_key():
    from app.services.cache_service import get_bulk_cached

    with patch("app.services.cache_service.get_redis") as mock_get_redis:
        mock_redis = AsyncMock()
        mock_get_redis.return_value = mock_redis
        mock_redis.mget.return_value = [None]

        await get_bulk_cached(
            ["301"],
            "2024-01-01",
            span_days=30,
            full_orbit=True,
        )

        mock_redis.mget.assert_awaited_once_with(
            "ephemeris:v2:k_uninitialized:301:2024-01-01:span_30:full_orbit"
        )
        mock_redis.get.assert_not_called()

@pytest.mark.asyncio
async def test_get_bulk_cached_uses_single_mget_for_multiple_bodies():
    from app.services.cache_service import get_bulk_cached

    with patch("app.services.cache_service.get_redis") as mock_get_redis:
        mock_redis = AsyncMock()
        mock_get_redis.return_value = mock_redis
        mock_redis.mget.return_value = [None, None]

        cached, missing = await get_bulk_cached(["399", "499"], "2024-01-01")

        mock_redis.mget.assert_awaited_once_with(
            "ephemeris:v2:k_uninitialized:399:2024-01-01:span_30",
            "ephemeris:v2:k_uninitialized:499:2024-01-01:span_30",
        )
        mock_redis.get.assert_not_called()
        assert cached == []
        assert missing == ["399", "499"]


@pytest.mark.asyncio
async def test_orbit_ready_cache_accepts_planets_and_sun_without_moon_geometry():
    from app.services.cache_service import get_bulk_cached

    bodies = ["10", "399", "401"]
    payloads = [json.dumps({
        "bodyId": body_id, "name": "Body", "position": {"x": 1, "y": 2, "z": 3},
        "timestamp": "2024-01-01",
    }) for body_id in bodies]
    redis = AsyncMock()
    redis.mget.return_value = payloads
    with patch("app.services.cache_service.get_redis", return_value=redis):
        cached, missing = await get_bulk_cached(bodies, "2024-01-01", orbit_ready=True)

    assert [item.body_id for item in cached] == ["10", "399"]
    assert missing == ["401"]


def test_orbit_line_only_has_distinct_cache_key_without_orbit_ready():
    from app.services.cache_service import _cache_key

    ordinary = _cache_key("399", "2024-01-01")
    line_only = _cache_key("399", "2024-01-01", orbit_line_only=True)
    assert ordinary != line_only
    assert line_only.endswith(":orbit_line_only")


def test_dynamic_outer_planet_cache_is_versioned_without_changing_moon_or_full_orbit_keys():
    from app.services.cache_service import _cache_key

    assert _cache_key("599", "2024-01-01").startswith(
        "ephemeris:v2:k_uninitialized:599:dynamic_state_v3:"
    )
    assert "dynamic_state_v3" not in _cache_key("501", "2024-01-01")
    assert "dynamic_state_v3" not in _cache_key("599", "2024-01-01", full_orbit=True)


@pytest.mark.asyncio
async def test_cached_outer_planet_retains_barycentric_reference_center():
    from app.services.cache_service import get_bulk_cached, set_bulk_cached

    item = EphemerisData.model_validate({
        "bodyId": "599", "name": "Jupiter", "position": {"x": 1, "y": 2, "z": 3},
        "timestamp": "2050-01-02", "referenceCenter": "system_barycenter",
        "additionalTrajectories": [{"trajectory": [{
            "position": {"x": 4, "y": 5, "z": 6}, "timestamp": "2050-01-01T00:00:00.000Z",
        }]}],
    })
    pipeline = Mock(exec=AsyncMock())
    redis = Mock(mget=AsyncMock())
    redis.pipeline.return_value = pipeline
    with patch("app.services.cache_service.get_redis", return_value=redis):
        await set_bulk_cached("2050-01-02", [item])
        key, cached_json = pipeline.set.call_args.args
        redis.mget.return_value = [cached_json]
        cached, missing = await get_bulk_cached(["599"], "2050-01-02")

    redis.mget.assert_awaited_once_with(key)
    assert cached == [item]
    assert missing == []


@pytest.mark.asyncio
async def test_set_bulk_cached_uses_one_pipeline_and_preserves_each_ttl():
    from app.services.cache_service import set_bulk_cached

    items = [EphemerisData.model_validate({
        "bodyId": body_id, "name": "Body", "position": {"x": 1, "y": 2, "z": 3},
        "timestamp": "2024-01-01",
    }) for body_id in ["399", "599", "401"]]
    pipeline = Mock()
    pipeline.exec = AsyncMock()
    redis = Mock()
    redis.pipeline.return_value = pipeline
    with patch("app.services.cache_service.get_redis", return_value=redis):
        await set_bulk_cached("2024-01-01", items, span_days=1, orbit_ready=True)

    redis.pipeline.assert_called_once_with()
    redis.set.assert_not_called()
    keys = [
        "ephemeris:v2:k_uninitialized:399:2024-01-01:span_1:orbit_ready_orbit-ready-v1",
        "ephemeris:v2:k_uninitialized:599:dynamic_state_v3:2024-01-01:span_1:orbit_ready_orbit-ready-v1",
        "ephemeris:v2:k_uninitialized:401:2024-01-01:span_1:orbit_ready_orbit-ready-v1",
    ]
    pipeline.set.assert_has_calls([
        call(key, item.model_dump_json(by_alias=True), ex=ttl)
        for key, item, ttl in zip(keys, items, [3600, 86400, 21600])
    ])
    pipeline.exec.assert_awaited_once_with()


@pytest.mark.asyncio
async def test_pipeline_failure_is_fail_open_and_empty_batches_do_not_send():
    from app.services.cache_service import set_bulk_cached

    pipeline = Mock()
    pipeline.exec = AsyncMock(side_effect=RuntimeError("redis unavailable"))
    redis = Mock()
    redis.pipeline.return_value = pipeline
    item = EphemerisData.model_validate({
        "bodyId": "399", "name": "Earth", "position": {"x": 1, "y": 2, "z": 3},
        "timestamp": "2024-01-01",
    })
    with patch("app.services.cache_service.get_redis", return_value=redis):
        await set_bulk_cached("2024-01-01", [])
        redis.pipeline.assert_not_called()
        await set_bulk_cached("2024-01-01", [item])
    pipeline.exec.assert_awaited_once_with()


@pytest.mark.asyncio
async def test_set_bulk_cached_uses_30d_ttl_for_full_orbit_with_iso_date():
    from app.services.cache_service import set_bulk_cached

    items = [EphemerisData.model_validate({
        "bodyId": body_id, "name": "Body", "position": {"x": 1, "y": 2, "z": 3},
        "timestamp": "2024-01-01",
    }) for body_id in ["399", "599", "401"]]
    pipeline = Mock(exec=AsyncMock())
    redis = Mock()
    redis.pipeline.return_value = pipeline

    with patch("app.services.cache_service.get_redis", return_value=redis):
        await set_bulk_cached("2024-01-01", items, span_days=30, full_orbit=True)

    assert [c.kwargs["ex"] for c in pipeline.set.call_args_list] == [2592000, 2592000, 2592000]


@pytest.mark.asyncio
async def test_set_bulk_cached_uses_48h_ttl_for_dynamic_trajectory_with_iso_date():
    from app.services.cache_service import set_bulk_cached

    items = [EphemerisData.model_validate({
        "bodyId": body_id, "name": "Body", "position": {"x": 1, "y": 2, "z": 3},
        "timestamp": "2024-01-01",
    }) for body_id in ["399", "599", "401"]]
    pipeline = Mock(exec=AsyncMock())
    redis = Mock()
    redis.pipeline.return_value = pipeline

    with patch("app.services.cache_service.get_redis", return_value=redis):
        await set_bulk_cached("2024-01-01", items, span_days=30, full_orbit=False)

    assert [c.kwargs["ex"] for c in pipeline.set.call_args_list] == [172800, 172800, 172800]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("full_orbit", "span_days", "body_id", "expected_ttl"),
    [
        (True, 30, "399", 2592000),
        (False, 30, "399", 172800),
        (False, 1, "399", 3600),
        (False, 1, "599", 86400),
        (False, 1, "401", 21600),
    ],
)
async def test_set_bulk_cached_orbit_line_only_follows_mode_ttl_policy(
    full_orbit, span_days, body_id, expected_ttl
):
    from app.services.cache_service import set_bulk_cached

    item = EphemerisData.model_validate({
        "bodyId": body_id, "name": "Body", "position": {"x": 1, "y": 2, "z": 3},
        "timestamp": "2024-01-01",
    })
    pipeline = Mock(exec=AsyncMock())
    redis = Mock()
    redis.pipeline.return_value = pipeline

    with patch("app.services.cache_service.get_redis", return_value=redis):
        await set_bulk_cached(
            "2024-01-01",
            [item],
            span_days=span_days,
            full_orbit=full_orbit,
            orbit_line_only=True,
        )

    assert pipeline.set.call_args.kwargs["ex"] == expected_ttl
    assert pipeline.set.call_args.args[0].endswith(":orbit_line_only")


def test_cache_key_changes_when_spice_kernel_version_or_hash_changes():
    from types import SimpleNamespace
    from app.services.cache_service import _cache_key

    status_v1 = SimpleNamespace(version="2026-01", manifest_sha256="a" * 64)
    status_v1_rebuilt = SimpleNamespace(version="2026-01", manifest_sha256="b" * 64)
    status_v2 = SimpleNamespace(version="2026-02", manifest_sha256="b" * 64)

    with patch("app.services.cache_service.get_spice_runtime_status", return_value=status_v1):
        key_v1 = _cache_key("399", "2024-01-01")
    with patch("app.services.cache_service.get_spice_runtime_status", return_value=status_v1_rebuilt):
        key_v1_rebuilt = _cache_key("399", "2024-01-01")
    with patch("app.services.cache_service.get_spice_runtime_status", return_value=status_v2):
        key_v2 = _cache_key("399", "2024-01-01")

    assert key_v1.startswith("ephemeris:v2:k_2026-01-aaaaaaaaaaaa:399:")
    assert key_v1 != key_v1_rebuilt
    assert key_v1_rebuilt != key_v2


def test_orbit_profile_values_generate_distinct_cache_keys():
    from app.services.cache_service import _cache_key

    auto_key = _cache_key("401", "2024-01-01", orbit_ready=True, orbit_profile=OrbitLineProfile.AUTO)
    rapid_key = _cache_key("401", "2024-01-01", orbit_ready=True, orbit_profile=OrbitLineProfile.RAPID)
    regular_key = _cache_key("401", "2024-01-01", orbit_ready=True, orbit_profile=OrbitLineProfile.REGULAR)

    assert len({auto_key, rapid_key, regular_key}) == 3


@pytest.mark.asyncio
async def test_moon_year_cache_keys_include_namespace_and_kernel_version():
    from types import SimpleNamespace
    from app.services.cache_service import get_moon_year_cached, set_moon_year_cached

    item = EphemerisData.model_validate({
        "bodyId": "301", "name": "Moon", "position": {"x": 1, "y": 2, "z": 3},
        "timestamp": "2024-01-01",
    })
    store = {}
    redis = AsyncMock()

    async def fake_set(key, value, ex=None):
        store[key] = (value, ex)

    async def fake_get(key):
        entry = store.get(key)
        return entry[0] if entry else None

    redis.set.side_effect = fake_set
    redis.get.side_effect = fake_get

    status_v1 = SimpleNamespace(version="2026-01", manifest_sha256="c" * 64)
    status_v2 = SimpleNamespace(version="2026-02", manifest_sha256="d" * 64)

    with patch("app.services.cache_service.get_redis", return_value=redis):
        with patch("app.services.cache_service.get_spice_runtime_status", return_value=status_v1):
            await set_moon_year_cached("301", 2024, item)
            expected_key = "ephemeris:v2:k_2026-01-cccccccccccc:moon:301:year:2024"
            assert expected_key in store
            assert store[expected_key][1] == 2592000
            hit = await get_moon_year_cached("301", 2024)
            assert hit == item

        with patch("app.services.cache_service.get_spice_runtime_status", return_value=status_v2):
            miss = await get_moon_year_cached("301", 2024)
            assert miss is None


@pytest.mark.asyncio
async def test_get_bulk_cached_partial_hit_and_invalid_payload_fallback():
    from app.services.cache_service import get_bulk_cached

    valid_earth = '{"bodyId": "399", "name": "Earth", "position": {"x": 1, "y": 2, "z": 3}, "timestamp": "2024-01-01"}'
    redis = AsyncMock()
    redis.mget.return_value = [valid_earth, "{not-valid-json", None]

    with patch("app.services.cache_service.get_redis", return_value=redis):
        cached, missing = await get_bulk_cached(["399", "499", "599"], "2024-01-01")

    assert [item.body_id for item in cached] == ["399"]
    assert missing == ["499", "599"]


@pytest.mark.asyncio
async def test_get_bulk_cached_redis_exception_returns_all_missing():
    from app.services.cache_service import get_bulk_cached

    redis = AsyncMock()
    redis.mget.side_effect = RuntimeError("connection reset")

    with patch("app.services.cache_service.get_redis", return_value=redis):
        cached, missing = await get_bulk_cached(["399", "499"], "2024-01-01")

    assert cached == []
    assert missing == ["399", "499"]
