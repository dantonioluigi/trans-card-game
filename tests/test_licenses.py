"""app/check_licenses.py: le librerie dentro l'app devono stare in site/licenze.html.

Qui non c'e' Gradle: si costruiscono archivi finti con gli stessi segni che lasciano le
librerie vere (file .version, .properties, classi Kotlin e Cordova).
"""

import pathlib
import subprocess
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "app" / "check_licenses.py"

# Quello che c'e' oggi nell'APK, come lo scrive Gradle.
APK = [
    "classes.dex",
    "META-INF/androidx.core_core.version",
    "META-INF/androidx.webkit_webkit.version",
    "META-INF/kotlinx_coroutines_core.version",
    "META-INF/com/android/build/gradle/app-metadata.properties",
    "kotlin/kotlin.kotlin_builtins",
    "org/apache/cordova/allowlist/index.html",
    "app-update.properties",
    "core-common.properties",
    "play-services-base.properties",
    "play-services-basement.properties",
    "play-services-tasks.properties",
]


def check(tmp_path, names):
    archive = tmp_path / "app.apk"
    with zipfile.ZipFile(archive, "w") as z:
        for name in names:
            z.writestr(name, "")
    return subprocess.run([sys.executable, str(SCRIPT), str(archive)], capture_output=True, text=True)


def test_le_librerie_di_oggi_sono_tutte_nella_pagina(tmp_path):
    result = check(tmp_path, APK)
    assert result.returncode == 0, result.stdout


def test_anche_l_aab_che_le_mette_sotto_base_root(tmp_path):
    result = check(tmp_path, ["base/root/" + n if not n.endswith(".dex") else "base/dex/" + n for n in APK])
    assert result.returncode == 0, result.stdout


def test_una_famiglia_nuova_ferma_la_build(tmp_path):
    result = check(tmp_path, APK + ["META-INF/com.squareup.okhttp3_okhttp.version"])
    assert result.returncode == 1 and "okhttp" in result.stdout


def test_una_libreria_google_non_citata_ferma_la_build(tmp_path):
    result = check(tmp_path, APK + ["firebase-common.properties"])
    assert result.returncode == 1 and "firebase-common" in result.stdout
