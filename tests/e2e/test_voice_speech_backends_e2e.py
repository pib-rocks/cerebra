"""Live Playwright regression for PR-2436 / PR-2437 speech backend selection.

Explicit input: ROBOT_URL (e.g. http://100.75.97.43).
Proves that when a live catalogue row (gemini-3.8-live) exists alongside
pib-cloud, Cerebra's Edit Personality modal displays pib.Cloud for stored
cloud_whisper / cloud_tts personalities and preserves it across saves and
reloads instead of reverting to faster-whisper / Supertone.
"""

from __future__ import annotations

import os
import time

import pytest
import requests
from playwright.sync_api import expect, sync_playwright


def _robot_base() -> str:
    base = (
        os.environ.get("ROBOT_URL") or os.environ.get("PIB_ROBOT_URL") or ""
    ).strip().rstrip("/")
    assert base.startswith(("http://", "https://")), (
        "Set explicit ROBOT_URL or PIB_ROBOT_URL."
    )
    return base


def _open_advanced_if_closed(page) -> None:
    if not page.locator("#advanced-details").evaluate("el => el.open"):
        page.locator("#advanced-summary").click()
    expect(page.locator("#voice-input-select")).to_be_visible(timeout=5000)
    expect(page.locator("#voice-output-select")).to_be_visible(timeout=5000)


def _launch_browser(pw):
    launch = {"headless": True, "args": ["--no-sandbox"]}
    exe = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")
    if exe:
        launch["executable_path"] = exe
    return pw.chromium.launch(**launch)


def test_edit_personality_preserves_pib_cloud_speech_backends():
    base = _robot_base()
    session = requests.Session()
    session.trust_env = False

    models = session.get(f"{base}/api/assistant-model", timeout=10)
    models.raise_for_status()
    model_rows = models.json()["assistantModels"]
    cloud = next(
        (m for m in model_rows if m.get("apiName") == "pib-cloud"),
        None,
    )
    assert cloud is not None, f"Missing pib-cloud in catalogue: {model_rows}"
    assert cloud.get("capabilities", {}).get("stt") is True
    assert cloud.get("capabilities", {}).get("tts") is True
    assert any(
        m.get("capabilities", {}).get("live") is True for m in model_rows
    ), "Requires a live model in the catalogue to guard the PR-2436 ordering bug."
    cloud_id = str(cloud["id"])

    pers_resp = session.get(f"{base}/api/voice-assistant/personality", timeout=10)
    pers_resp.raise_for_status()
    existing_cloud = [
        p
        for p in pers_resp.json().get("voiceAssistantPersonalities", [])
        if p.get("sttEngine") == "cloud_whisper"
        and p.get("ttsEngine") == "cloud_tts"
    ]

    created_id: str | None = None
    unique_name = f"E2E Speech {int(time.time())}"
    create_resp = session.post(
        f"{base}/api/voice-assistant/personality",
        json={
            "name": unique_name,
            "description": "Temporary PR-2437 E2E speech backend check.",
            "gender": "Female",
            "channel": "smart",
            "modelRef": "default",
            "sttEngine": "cloud_whisper",
            "ttsEngine": "cloud_tts",
            "liveIdleTimeout": 60,
            "toolCalling": True,
            "reasoningEffort": "none",
            "useWakeWord": False,
            "wakeUpProgram": None,
            "goSleepProgram": None,
            "messageHistory": 10,
            "pauseThreshold": 0.8,
        },
        timeout=15,
    )
    create_resp.raise_for_status()
    created_id = create_resp.json()["personalityId"]

    try:
        with sync_playwright() as pw:
            browser = _launch_browser(pw)
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            try:
                page.goto(f"{base}/voice-assistant", wait_until="domcontentloaded")
                select = page.locator("#personality-select")
                expect(select).to_be_visible(timeout=20000)
                page.wait_for_function(
                    "(id) => !!document.querySelector('#personality-select option[value=\"' + id + '\"]')",
                    arg=created_id,
                    timeout=20000,
                )

                # 1. Existing stored cloud personalities must also show pib.Cloud (read-only).
                for row in existing_cloud:
                    pid = row["personalityId"]
                    select.select_option(pid)
                    page.locator("#personality-settings-button").click()
                    _open_advanced_if_closed(page)
                    expect(page.locator("#voice-input-select")).to_have_value(
                        cloud_id, timeout=10000
                    )
                    expect(page.locator("#voice-output-select")).to_have_value(
                        cloud_id, timeout=10000
                    )
                    page.locator("#modal-cancel-button").click()
                    expect(page.locator(".modal-content")).to_be_hidden(timeout=10000)

                # 2. Isolated fixture: verify pib.Cloud -> switch local -> Save -> switch pib.Cloud -> Save -> reload.
                select.select_option(created_id)
                page.locator("#personality-settings-button").click()
                _open_advanced_if_closed(page)
                expect(page.locator("#voice-input-select")).to_have_value(
                    cloud_id, timeout=10000
                )
                expect(page.locator("#voice-output-select")).to_have_value(
                    cloud_id, timeout=10000
                )

                page.locator("#voice-input-select").select_option("faster-whisper")
                page.locator("#voice-output-select").select_option("supertone")
                with page.expect_response(
                    lambda r: r.request.method == "PUT"
                    and f"/voice-assistant/personality/{created_id}" in r.url
                ) as put_local:
                    page.locator("#modal-save-button").click()
                assert put_local.value.status == 200
                assert put_local.value.json()["sttEngine"] == "local_whisper"
                assert put_local.value.json()["ttsEngine"] == "supertone"

                page.locator("#personality-settings-button").click()
                _open_advanced_if_closed(page)
                expect(page.locator("#voice-input-select")).to_have_value(
                    "faster-whisper", timeout=10000
                )
                expect(page.locator("#voice-output-select")).to_have_value(
                    "supertone", timeout=10000
                )
                page.locator("#voice-input-select").select_option(cloud_id)
                page.locator("#voice-output-select").select_option(cloud_id)
                with page.expect_response(
                    lambda r: r.request.method == "PUT"
                    and f"/voice-assistant/personality/{created_id}" in r.url
                ) as put_cloud:
                    page.locator("#modal-save-button").click()
                assert put_cloud.value.status == 200
                assert put_cloud.value.json()["sttEngine"] == "cloud_whisper"
                assert put_cloud.value.json()["ttsEngine"] == "cloud_tts"

                page.reload(wait_until="domcontentloaded")
                page.wait_for_function(
                    "(id) => !!document.querySelector('#personality-select option[value=\"' + id + '\"]')",
                    arg=created_id,
                    timeout=20000,
                )
                page.locator("#personality-select").select_option(created_id)
                page.locator("#personality-settings-button").click()
                _open_advanced_if_closed(page)
                expect(page.locator("#voice-input-select")).to_have_value(
                    cloud_id, timeout=10000
                )
                expect(page.locator("#voice-output-select")).to_have_value(
                    cloud_id, timeout=10000
                )
                page.locator("#modal-cancel-button").click()
            finally:
                browser.close()
    finally:
        if created_id:
            session.delete(
                f"{base}/api/voice-assistant/personality/{created_id}", timeout=15
            )
