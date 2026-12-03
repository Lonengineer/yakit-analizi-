from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

FRONTEND_DIR = Path(__file__).resolve().parents[3] / "frontend"
DESKTOP_EXE = (
    Path(__file__).resolve().parents[3]
    / "desktop"
    / "release"
    / "win-unpacked"
    / "BelediyeFiloYakitAnalizi.exe"
)


def _npm_cmd() -> str:
    found = shutil.which("npm.cmd") or shutil.which("npm")
    assert found is not None, "Sistemde npm bulunamadı."
    return found


def _ci_env() -> dict[str, str]:
    env = os.environ.copy()
    env["CI"] = "true"
    return env


@pytest.mark.ui
def test_frontend_typescript_kati_tip_kontrolu() -> None:
    """React arayüzünün strict TypeScript derlemesinden sıfır hatayla geçtiğini doğrular."""
    proc = subprocess.run(
        [_npm_cmd(), "run", "typecheck"],
        cwd=str(FRONTEND_DIR),
        env=_ci_env(),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert proc.returncode == 0, f"TypeScript hatası:\n{proc.stdout}\n{proc.stderr}"


@pytest.mark.ui
def test_frontend_vitest_sanal_tablo_ve_shap_bilesenleri() -> None:
    """5.000 satırlık sanal tablo (virtualization) ve Türkçe SHAP kartı Vitest testlerini koşar."""
    proc = subprocess.run(
        [_npm_cmd(), "run", "test"],
        cwd=str(FRONTEND_DIR),
        env=_ci_env(),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=90,
        check=False,
    )
    assert proc.returncode == 0, f"Vitest bileşen testi hatası:\n{proc.stdout}\n{proc.stderr}"


@pytest.mark.ui
def test_windows_exe_masaustu_paketi_ve_cift_pencere_sidecar() -> None:
    """Derlenen BelediyeFiloYakitAnalizi.exe uygulamasının ve gizli Python alt-süreçlerinin çalıştığını doğrular."""
    assert DESKTOP_EXE.exists(), f"Derlenmiş .exe bulunamadı: {DESKTOP_EXE}"
    env = _ci_env()
    env["FUEL_DESKTOP_SMOKE_TEST"] = "1"
    proc = subprocess.run(
        [str(DESKTOP_EXE)],
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=45,
        check=False,
    )
    assert proc.returncode == 0, f".exe duman testi hatası:\n{proc.stdout}\n{proc.stderr}"

