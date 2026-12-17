#!/usr/bin/env python3
"""CMD-only bootstrap. Fly release_command runs without this volume consumer."""
import os
import signal
import sys
from pathlib import Path

import uvicorn

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import settings  # noqa: E402
from app.services.kernel_installation import ensure_installation_with_manifest  # noqa: E402


def cancel(_signum, _frame):
    raise SystemExit(143)


def main() -> int:
    if settings.spice_enabled:
        verify_hashes = settings.spice_verify_sha256_on_boot
        destination, lock, manifest = ensure_installation_with_manifest(
            settings.spice_kernel_root,
            settings.spice_lock_path,
            verify_hashes=verify_hashes,
        )
        from app.services.spice_kernel_manager import register_preverified_installation

        register_preverified_installation(
            destination,
            lock,
            manifest,
            verified_hashes=verify_hashes,
        )

    port = int(os.environ.get("PORT", "8080"))
    uvicorn.run("app.main:app", host="0.0.0.0", port=port)
    return 0


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, cancel)
    raise SystemExit(main())
