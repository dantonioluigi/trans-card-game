"""Ogni libreria dentro l'APK (o l'AAB) deve stare nella pagina delle licenze.

MIT e Apache 2.0 chiedono che l'avviso viaggi con l'app: lo porta site/licenze.html.
Le librerie native non si vedono da app/package.json (le aggiunge Gradle), ma lasciano
un segno nell'archivio: un file .version per ogni libreria AndroidX o Kotlin, un
.properties per ogni libreria Google. Se un aggiornamento ne porta una nuova, questo
controllo fallisce finche' la pagina non la nomina.

    python3 app/check_licenses.py app/dichiaro-1.2.0-release.apk
"""

import pathlib
import re
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
PAGE = ROOT / "site" / "licenze.html"

# META-INF/<gruppo>_<libreria>.version -> come la famiglia compare nella pagina.
FAMILIES = {
    "androidx.": "AndroidX",
    "kotlinx_coroutines": "kotlinx.coroutines",
}
# Altri segni lasciati da librerie senza .version.
MARKERS = {
    "kotlin/kotlin.kotlin_builtins": "Kotlin",
    "org/apache/cordova/": "Apache Cordova",
}


def components(names: list[str]) -> dict[str, str | None]:
    """Libreria trovata -> nome atteso nella pagina (None: famiglia sconosciuta)."""
    found: dict[str, str | None] = {}
    for name in names:
        tail = name.split("base/root/", 1)[-1]  # l'AAB mette questi file sotto base/root/
        version = re.fullmatch(r"META-INF/([^/]+)\.version", tail)
        if version:
            lib = version.group(1)
            found[lib] = next((label for prefix, label in FAMILIES.items() if lib.startswith(prefix)), None)
            continue
        google = re.fullmatch(r"([a-z0-9-]+)\.properties", tail)  # es. play-services-base.properties
        if google:
            found[google.group(1)] = google.group(1)
            continue
        for prefix, label in MARKERS.items():
            if tail.startswith(prefix):
                found[prefix] = label
    return found


def main(paths: list[str]) -> int:
    if not paths:
        print(__doc__)
        return 2
    page = PAGE.read_text(encoding="utf-8")
    missing = []
    for path in paths:
        with zipfile.ZipFile(path) as archive:
            found = components(archive.namelist())
        for lib, label in sorted(found.items()):
            if label is None:
                missing.append(f"{path}: {lib} non appartiene a una famiglia nota (aggiungila qui e in licenze.html)")
            elif label not in page:
                missing.append(f"{path}: {lib} -> \"{label}\" manca in site/licenze.html")
        print(f"{path}: {len(found)} librerie native riconosciute")
    for line in missing:
        print("  - " + line)
    if missing:
        print("Licenze incomplete: aggiorna site/licenze.html (e, se serve, le famiglie qui sopra).")
        return 1
    print("Tutte nella pagina delle licenze.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
