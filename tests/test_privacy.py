"""L'informativa sulla privacy deve restare vera.

Elenca i servizi esterni con cui l'app parla: se qualcuno ne aggiunge uno nel
codice e dimentica la pagina, questi test falliscono.
"""

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[1]
PAGE = (ROOT / "site" / "privacy.html").read_text(encoding="utf-8")


def test_gli_host_del_codice_sono_nell_informativa():
    net = (ROOT / "site" / "js" / "net-p2p.js").read_text(encoding="utf-8")
    build = (ROOT / "site" / "build.py").read_text(encoding="utf-8")

    stun = set(re.findall(r"stun:([a-z0-9.-]+)", net))
    broker = re.search(r'PEERJS_CLOUD_HOST = "([^"]+)"', build)
    assert stun, "nessun server STUN trovato: la regex non vede piu' net-p2p.js"
    assert broker, "PEERJS_CLOUD_HOST non trovato in build.py"

    for host in stun | {broker.group(1)}:
        assert host in PAGE, f"{host} e' usato dall'app ma non e' nell'informativa"


def test_ci_sono_italiano_e_inglese_e_un_contatto():
    assert 'id="it"' in PAGE and 'lang="it"' in PAGE
    assert 'id="en"' in PAGE and 'lang="en"' in PAGE
    assert "mailto:" in PAGE
    # L'app non ha pubblicita' (tests/test_build.py lo garantisce): l'informativa lo dice.
    assert "non mostrano pubblicità" in PAGE and "show no ads" in PAGE
    assert "AdMob" not in PAGE


def test_la_pagina_non_carica_nulla_da_fuori():
    # Solo testo e un po' di stile: niente script, immagini o font esterni.
    assert "<script" not in PAGE.lower()
    assert not re.search(r'\s(src|srcset)\s*=', PAGE, re.IGNORECASE)
    assert "@import" not in PAGE and "url(" not in PAGE


def test_la_rete_serve_solo_ai_tavoli_con_gli_altri():
    # "Crea un tavolo" passa dal servizio di collegamento anche se poi ci sono solo bot;
    # la campagna e la "Partita contro i bot" usano il tavolo nella pagina (localTable).
    # L'informativa deve dire proprio questo, in tutte e due le lingue.
    app = (ROOT / "web" / "app.js").read_text(encoding="utf-8")
    assert "local: true" in app and "mission: id" in app
    assert "«Crea un tavolo»" in PAGE and "“Create a table”" in PAGE
    assert "«Partita contro i bot» no" in PAGE and "“Game against the bots” do not" in PAGE
    assert "non serve la rete" not in PAGE and "no network is" not in PAGE


def test_il_titolare_e_chi_firma_la_licenza():
    # Il GDPR chiede l'identita' del titolare: e' la stessa persona del file LICENSE.
    licence = (ROOT / "LICENSE").read_text(encoding="utf-8")
    holder = re.search(r"Copyright \(c\) \d{4} (.+)", licence).group(1).strip()
    assert holder in PAGE


def test_le_segnalazioni_vanno_al_contatto_dell_informativa():
    # "Segnala" prepara un'email: l'indirizzo e' quello dell'informativa, che spiega
    # cosa contiene e perche'.
    app = (ROOT / "web" / "app.js").read_text(encoding="utf-8")
    email = re.search(r'REPORT_EMAIL = "([^"]+)"', app).group(1)
    assert f"mailto:{email}" in PAGE
    assert "Segnalazioni." in PAGE and "Reports." in PAGE


def test_la_campagna_si_gioca_senza_rete():
    # L'informativa dice che le missioni non usano la rete: il modulo della campagna
    # parla solo col tavolo nella pagina (room.js), mai col broker o con PeerJS.
    # rng.js (mani dei rompicapo) e tasks.js (compiti) sono solo calcoli.
    source = (ROOT / "site" / "js" / "campaign.js").read_text(encoding="utf-8")
    imports = set(re.findall(r'from "\./([a-z0-9-]+)\.js"', source))
    assert imports <= {"engine", "looks", "room", "rng", "tasks"}, imports
    for helper in ("rng", "tasks"):
        code = (ROOT / "site" / "js" / f"{helper}.js").read_text(encoding="utf-8")
        assert "import" not in code.replace('import { rankOf } from "./engine.js";', ""), helper
        assert "fetch(" not in code and "WebSocket" not in code and "Peer" not in code, helper
    assert "Peer" not in source and "fetch(" not in source and "WebSocket" not in source
    assert "La campagna, la" in PAGE and "The campaign, the" in PAGE


def test_la_sfida_del_giorno_si_gioca_senza_rete():
    # Anche la sfida del giorno: si prepara e si gioca sul dispositivo (il worker fa
    # solo i conti), e il risultato esce solo se lo condividi tu.
    allowed = {
        "daily": {"aims", "bots", "campaign", "engine", "rng"},
        "daily-worker": {"daily"},
        "aims": {"bots", "engine"},
        "bots": {"engine"},
    }
    for name, deps in allowed.items():
        code = (ROOT / "site" / "js" / f"{name}.js").read_text(encoding="utf-8")
        imports = set(re.findall(r'from "\./([a-z0-9-]+)\.js"', code))
        assert imports <= deps, (name, imports)
        for word in ("fetch(", "WebSocket", "Peer", "XMLHttpRequest", "sendBeacon", "EventSource"):
            assert word not in code, (name, word)
    text = " ".join(PAGE.split())
    assert "sfida del giorno e la «Partita contro i bot» no" in text
    assert "the daily challenge and the “Game against the bots” do not" in text
    assert "esce dal dispositivo solo se lo condividi tu" in text and "only leaves your device if you share it" in text
