from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import field_validator
from typing import Union
import json


class Settings(BaseSettings):
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    upstash_redis_rest_url: str = ""
    upstash_redis_rest_token: str = ""
    database_url: str = ""
    allowed_origins: Union[list[str], str] = ["http://localhost:3000"]
    rate_limit_requests: int = 5
    rate_limit_window_seconds: int = 3600
    nextauth_secret: str = ""
    bff_jwt_secret: str = ""

    # Orbit Ready configuration
    orbit_ready_enabled: bool = True
    orbit_ready_algorithm_version: str = "orbit-ready-v1"

    # SPICE kernel configuration
    spice_enabled: bool = True
    spice_strict_kernels: bool = False
    spice_verify_sha256_on_boot: bool = False
    # Installation base; releases/<lock version> is resolved once at startup.
    spice_kernel_dir: str = "kernels"
    spice_lock_file: str = "assets/kernels.lock.json"
    spice_lsk_file: str = "lsk/naif0012.tls"
    spice_planetary_spk_file: str = "spk/de440.bsp"
    spice_moon_spk_files: Union[list[str], str] = [
        "spk/mar099_min.bsp",
        "spk/jup365_min.bsp",
        "spk/sat441_min.bsp",
        "spk/ura111_min.bsp",
        "spk/nep081_min.bsp",
        "spk/plu060_min.bsp",
    ]

    @field_validator("database_url", mode="before")
    @classmethod
    def clean_database_url(cls, v: str) -> str:
        if "postgresql+asyncpg" in v and "sslmode=require" in v:
            return v.replace("?sslmode=require", "").replace("&sslmode=require", "")
        return v

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def assemble_cors_origins(cls, v: Union[str, list[str]]) -> list[str]:
        if isinstance(v, str) and not v.startswith("["):
            return [i.strip() for i in v.split(",")]
        elif isinstance(v, str) and v.startswith("["):
            return json.loads(v)
        return v

    @field_validator("spice_moon_spk_files", mode="before")
    @classmethod
    def assemble_moon_spk_files(cls, v: Union[str, list[str]]) -> list[str]:
        if isinstance(v, str) and not v.startswith("["):
            return [i.strip() for i in v.split(",") if i.strip()]
        elif isinstance(v, str) and v.startswith("["):
            parsed = json.loads(v)
            return [str(i).strip() for i in parsed if str(i).strip()]
        return v

    @property
    def spice_kernel_root(self) -> Path:
        root = Path(self.spice_kernel_dir)
        if root.is_absolute():
            return root

        project_root = Path(__file__).resolve().parents[2]
        return (project_root / root).resolve()

    @property
    def spice_lock_path(self) -> Path:
        path = Path(self.spice_lock_file)
        return path if path.is_absolute() else Path(__file__).resolve().parents[2] / path

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
