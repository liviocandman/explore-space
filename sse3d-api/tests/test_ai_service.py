import subprocess
import sys
import types
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.core.config import settings
from app.services import ai_service
from app.services.ai_service import ask_astronomer, generate_system_prompt

BACKEND_ROOT = Path(__file__).resolve().parents[1]

def test_moon_prompt_mentions_moon_and_parent():
    """Moon prompt must name the moon AND its parent."""
    prompt = generate_system_prompt("502", "2025-01-01", "MOON", "Jupiter")
    assert "Europa" in prompt
    assert "Jupiter" in prompt
    assert "satélite natural" in prompt.lower() or "lua" in prompt.lower()

def test_moon_prompt_without_parent_falls_back_gracefully():
    """parent_name=None must NOT raise — uses generic fallback."""
    prompt = generate_system_prompt("502", "2025-01-01", "MOON", None)
    assert "Europa" in prompt
    assert "seu planeta" in prompt or "planet" in prompt.lower()

def test_planet_prompt_does_not_mention_satellite():
    """Planet prompt must NOT contain moon-specific framing."""
    prompt = generate_system_prompt("599", "2025-01-01", "PLANET", None)
    assert "satélite" not in prompt.lower()
    assert "Júpiter" in prompt or "Jupiter" in prompt

def test_star_prompt_mentions_sol():
    prompt = generate_system_prompt("10", "2025-01-01", "STAR", None)
    assert "Sol" in prompt or "solar" in prompt.lower()

def test_unknown_body_type_defaults_to_planet_framing():
    """Unknown/omitted body_type must produce a safe generic response."""
    prompt = generate_system_prompt("399", "2025-01-01", None, None)
    assert len(prompt) > 20   # non-empty
    assert "satélite" not in prompt.lower()

def test_all_body_labels_covered():
    """Every bodyId in KNOWN_BODY_IDS must resolve to a non-Unknown label."""
    from app.services.ai_service import BODY_LABELS
    from app.models.schemas import KNOWN_BODY_IDS
    for bid in KNOWN_BODY_IDS:
        en, pt = BODY_LABELS.get(bid, (None, None))
        assert en is not None, f"Missing BODY_LABELS entry for bodyId={bid}"
        assert en != "Unknown", f"bodyId={bid} still maps to 'Unknown'"


def test_importing_app_and_ai_service_does_not_import_genai_eagerly():
    """Importing app.services.ai_service and app.main must not eagerly load google.generativeai."""
    script = (
        "import sys; "
        "import app.services.ai_service; "
        "import app.main; "
        "assert 'google.generativeai' not in sys.modules, 'google.generativeai was imported eagerly'"
    )
    result = subprocess.run(
        [sys.executable, "-c", script],
        cwd=BACKEND_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, f"Unexpected eager import: {result.stdout} {result.stderr}"


@pytest.mark.asyncio
async def test_ask_astronomer_lazily_imports_and_configures_genai_once(monkeypatch):
    """ask_astronomer() must import and configure google.generativeai lazily on first call only."""
    fake_genai = types.ModuleType("google.generativeai")
    configure_mock = MagicMock()
    generation_config_mock = MagicMock(side_effect=lambda **kwargs: kwargs)

    fake_candidate = MagicMock()
    fake_candidate.finish_reason = 1
    fake_response = MagicMock()
    fake_response.candidates = [fake_candidate]
    fake_response.text = "A Terra possui atmosfera rica em nitrogênio e oxigênio."

    fake_model = MagicMock()
    fake_model.generate_content_async = AsyncMock(return_value=fake_response)
    generative_model_mock = MagicMock(return_value=fake_model)

    fake_genai.configure = configure_mock
    fake_genai.GenerativeModel = generative_model_mock
    fake_genai.GenerationConfig = generation_config_mock

    monkeypatch.setitem(sys.modules, "google.generativeai", fake_genai)
    monkeypatch.setattr(ai_service, "_genai", None)
    monkeypatch.setattr(ai_service, "_genai_configured", False)
    monkeypatch.setattr(settings, "gemini_api_key", "test-api-key")

    first = await ask_astronomer("399", "2025-01-01", "Como é a atmosfera?")
    second = await ask_astronomer("399", "2025-01-01", "E a gravidade?")

    assert first == fake_response.text
    assert second == fake_response.text
    configure_mock.assert_called_once_with(api_key="test-api-key")
    assert generative_model_mock.call_count == 2
    assert fake_model.generate_content_async.await_count == 2
