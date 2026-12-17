import hashlib
import json
import zipfile
from unittest.mock import patch

import pytest

from app.core.database import create_db_engine
from app.services.asset_contract import KERNEL_PATHS, PROFILE
from app.services.body_catalog import ALL_BODY_IDS
from app.services.kernel_installation import ensure_installation
from app.services.spice_kernel_manager import (
    SpiceRuntimeStatus,
    initialize_spice_kernels,
    register_preverified_installation,
    shutdown_spice_kernels,
)


@pytest.mark.asyncio
async def test_orbital_readiness_disabled_and_incomplete(client):
    for status, reason in [(SpiceRuntimeStatus(), "spice_disabled"), (SpiceRuntimeStatus(enabled=True), "spice_not_ready")]:
        with patch("app.main.get_spice_runtime_status", return_value=status):
            response = await client.get("/ready")
            assert response.status_code == 503
            assert response.json()["reason"] == reason
            assert (await client.get("/health")).status_code == 200
            assert "dbReady" not in (await client.get("/health")).json()


@pytest.mark.asyncio
async def test_readiness_requires_complete_verified_set(client):
    status = SpiceRuntimeStatus(enabled=True, ready=True, kernels_present=True, coverage_validated=True,
                                version="kernels-test-1", manifest_sha256="a" * 64, archive_sha256="b" * 64,
                                validation_profile="sse3d-spice-v1", validator_version="1", loaded_files=list(map(str, range(8))))
    with patch("app.main.get_spice_runtime_status", return_value=status):
        assert (await client.get("/ready")).status_code == 200
        status.loaded_files.pop()
        assert (await client.get("/ready")).status_code == 503
        status.loaded_files.append("7")
        status.coverage_validated = False
        assert (await client.get("/ready")).status_code == 503


def test_spice_disabled_never_installs_or_reads_assets():
    with patch("app.services.spice_kernel_manager.settings") as settings, patch("app.services.spice_kernel_manager.read_json", side_effect=AssertionError("no assets")):
        settings.spice_enabled = False
        status = initialize_spice_kernels()
        assert not status.ready and not status.enabled


def test_disabled_lifespan_serves_health_but_never_reads_installs():
    from unittest.mock import AsyncMock
    from fastapi.testclient import TestClient
    from app.main import app
    from app.core.config import settings
    with patch.object(settings, "spice_enabled", False), patch("app.main.init_db", new=AsyncMock()), \
         patch("app.services.spice_kernel_manager.verify_installation", side_effect=AssertionError("no assets")):
        with TestClient(app) as http:
            assert http.get("/health").status_code == 200
            response = http.get("/ready")
            assert response.status_code == 503
            assert response.json()["reason"] == "spice_disabled"


def _make_installed_kernel_fixture(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    bodies = {name: f"synthetic: {name}".encode() for name in KERNEL_PATHS}

    def file_spec(content: bytes) -> dict:
        return {"bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()}

    manifest = {
        "schemaVersion": 1,
        "kind": "kernels",
        "version": "kernels-boot-test-1",
        "files": [{"path": path, **file_spec(body)} for path, body in sorted(bodies.items())],
        "validationProfile": PROFILE,
        "coverage": {name: [] for name in KERNEL_PATHS[1:]},
    }
    manifest_bytes = json.dumps(manifest).encode()
    (source / "kernels-boot-test-1.manifest.json").write_bytes(manifest_bytes)
    archive = source / "kernels-boot-test-1.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, body in bodies.items():
            zf.writestr(name, body)

    lock = {
        "schemaVersion": 1,
        "kind": "kernels",
        "current": {
            "version": manifest["version"],
            "archive": {"url": "https://fixture.invalid/a.zip", **file_spec(archive.read_bytes())},
            "manifest": {"url": "https://fixture.invalid/m.json", **file_spec(manifest_bytes)},
        },
        "validationProfile": PROFILE,
        "requiredBodyIds": ALL_BODY_IDS,
    }
    lock_file = tmp_path / "kernels.lock.json"
    lock_file.write_text(json.dumps(lock))
    root = tmp_path / "volume"
    directory, validated_lock = ensure_installation(
        root,
        lock_file,
        source_dir=source,
        science=lambda *args: None,
    )
    return root, lock_file, directory, validated_lock, manifest


def test_start_backend_single_process_avoids_double_verification(tmp_path, monkeypatch):
    from scripts import start_backend
    from app.core.config import settings

    root, lock_file, directory, lock, _manifest = _make_installed_kernel_fixture(tmp_path)
    monkeypatch.setenv("PORT", "9090")
    monkeypatch.setattr(settings, "spice_enabled", True)
    monkeypatch.setattr(settings, "spice_kernel_dir", str(root))
    monkeypatch.setattr(settings, "spice_lock_file", str(lock_file))
    monkeypatch.setattr(settings, "spice_verify_sha256_on_boot", False)

    try:
        with patch("scripts.start_backend.uvicorn.run") as uvicorn_run:
            assert start_backend.main() == 0
        uvicorn_run.assert_called_once_with("app.main:app", host="0.0.0.0", port=9090)

        # Lifespan initialize_spice_kernels must consume the preverified manifest and NOT verify twice.
        with (
            patch(
                "app.services.spice_kernel_manager.verify_installation",
                side_effect=AssertionError("must not verify twice in one boot"),
            ),
            patch("app.services.spice_kernel_manager.spice.kclear"),
            patch("app.services.spice_kernel_manager.spice.furnsh"),
            patch("app.services.spice_kernel_manager.spice.spkpos", return_value=([0.0, 0.0, 0.0], 0.0)),
            patch("app.services.spice_kernel_manager.spice.ktotal", return_value=8),
        ):
            status = initialize_spice_kernels(directory, kernel_lock=lock)
            assert status.ready
            assert len(status.loaded_files) == 8
            assert status.coverage_validated
            assert status.validation_profile == PROFILE
    finally:
        shutdown_spice_kernels()


def test_preverified_fast_path_does_not_bypass_explicit_hash_verification(tmp_path, monkeypatch):
    from app.core.config import settings

    root, lock_file, directory, lock, manifest = _make_installed_kernel_fixture(tmp_path)
    monkeypatch.setattr(settings, "spice_enabled", True)
    monkeypatch.setattr(settings, "spice_kernel_dir", str(root))
    monkeypatch.setattr(settings, "spice_lock_file", str(lock_file))
    monkeypatch.setattr(settings, "spice_verify_sha256_on_boot", False)

    try:
        register_preverified_installation(directory, lock, manifest, verified_hashes=False)
        with (
            patch(
                "app.services.spice_kernel_manager.verify_installation",
                return_value=manifest,
            ) as verify_mock,
            patch("app.services.spice_kernel_manager.spice.kclear"),
            patch("app.services.spice_kernel_manager.spice.furnsh"),
            patch("app.services.spice_kernel_manager.spice.spkpos", return_value=([0.0, 0.0, 0.0], 0.0)),
            patch("app.services.spice_kernel_manager.spice.ktotal", return_value=8),
        ):
            status = initialize_spice_kernels(directory, kernel_lock=lock, verify_hashes=True)
            assert status.ready
            verify_mock.assert_called_once_with(directory, lock, verify_hashes=True)
    finally:
        shutdown_spice_kernels()


def test_start_backend_respects_verify_sha256_on_boot_flag_once(tmp_path, monkeypatch):
    from scripts import start_backend
    from app.core.config import settings
    from app.services import asset_contract

    root, lock_file, directory, lock, _manifest = _make_installed_kernel_fixture(tmp_path)
    monkeypatch.setattr(settings, "spice_enabled", True)
    monkeypatch.setattr(settings, "spice_kernel_dir", str(root))
    monkeypatch.setattr(settings, "spice_lock_file", str(lock_file))
    monkeypatch.setattr(settings, "spice_verify_sha256_on_boot", True)

    try:
        with (
            patch("scripts.start_backend.uvicorn.run"),
            patch("app.services.asset_contract.sha256", wraps=asset_contract.sha256) as sha_spy,
        ):
            assert start_backend.main() == 0
            hashed_paths = {call.args[0] for call in sha_spy.call_args_list}
            assert (directory / "manifest.json") in hashed_paths
            for kernel_rel in KERNEL_PATHS:
                assert (directory / kernel_rel) in hashed_paths

        with (
            patch(
                "app.services.spice_kernel_manager.verify_installation",
                side_effect=AssertionError("must not hash twice on same boot"),
            ),
            patch("app.services.spice_kernel_manager.spice.kclear"),
            patch("app.services.spice_kernel_manager.spice.furnsh"),
            patch("app.services.spice_kernel_manager.spice.spkpos", return_value=([0.0, 0.0, 0.0], 0.0)),
            patch("app.services.spice_kernel_manager.spice.ktotal", return_value=8),
        ):
            status = initialize_spice_kernels(directory, kernel_lock=lock)
            assert status.ready
    finally:
        shutdown_spice_kernels()


def test_database_engine_pool_resilience():
    pg_engine = create_db_engine("postgresql+asyncpg://user:pass@localhost/db?sslmode=require")
    assert pg_engine.pool._pre_ping is True
    assert pg_engine.pool._recycle == 300

    sqlite_engine = create_db_engine("sqlite+aiosqlite:///:memory:")
    assert sqlite_engine.pool._pre_ping is True
    assert sqlite_engine.pool._recycle == -1
