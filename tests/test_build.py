"""Le due build del sito (web e app): cosa c'e' e, soprattutto, cosa non c'e'.

La scheda di Play e l'informativa dicono che l'app non ha pubblicita' e non usa
l'ID pubblicitario. Se un SDK pubblicitario rientra per sbaglio, la scheda
diventerebbe falsa: questi test lo fanno vedere subito.
"""

import json
import os
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
MARKERS = ("ads.js", "TRANS_ADS", "btnAdsPrivacy", "ca-app-pub", "admob", "AdMob")


def build(*args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("TRANS_")}
    result = subprocess.run(
        [sys.executable, str(ROOT / "site" / "build.py"), *args],
        cwd=ROOT, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr
    return ROOT / "site" / ("dist-app" if "--app" in args else "dist")


def test_ne_il_sito_ne_l_app_hanno_pubblicita():
    for args in ((), ("--app",)):
        dist = build(*args)
        html = (dist / "index.html").read_text(encoding="utf-8")
        for marker in MARKERS:
            assert marker not in html, f"{marker!r} nella pagina ({'app' if args else 'web'})"
        files = [p.name for p in dist.rglob("*") if p.is_file()]
        assert "ads.js" not in files


def test_l_app_android_non_ha_un_sdk_pubblicitario():
    package = json.loads((ROOT / "app" / "package.json").read_text(encoding="utf-8"))
    deps = {**package.get("dependencies", {}), **package.get("devDependencies", {})}
    assert not [name for name in deps if "admob" in name.lower() or "ads" in name.lower().split("/")[-1]]
    lock = (ROOT / "app" / "package-lock.json").read_text(encoding="utf-8").lower()
    assert "admob" not in lock and "google-mobile-ads" not in lock


def test_privacy_nel_sito_e_nell_app():
    web = build()
    assert 'href="privacy.html"' in (web / "index.html").read_text(encoding="utf-8")
    assert (web / "privacy.html").exists()
    app = build("--app")
    page = (app / "index.html").read_text(encoding="utf-8")
    assert 'href="https://dantonioluigi.github.io/trans-card-game/privacy.html"' in page
    assert not (app / "privacy.html").exists()  # l'informativa sta online, non nell'app


def test_la_nota_della_home_parla_di_browser_solo_nel_sito():
    web = (build() / "index.html").read_text(encoding="utf-8")
    assert 'data-i18n="home.p2p_note"' in web and "home.app_note" not in web
    app = (build("--app") / "index.html").read_text(encoding="utf-8")
    assert 'data-i18n="home.app_note"' in app and "home.p2p_note" not in app
    assert "browser" not in app.split('id="screenHome"')[1].split("</section>")[0]


def test_il_blocco_orizzontale_non_restringe_i_dispositivi():
    # "sensorLandscape" fa dedurre a Play il requisito screen.landscape: senza la
    # dichiarazione esplicita "required=false" la scheda perde dispositivi.
    script = (ROOT / "app" / "build.sh").read_text(encoding="utf-8")
    assert 'android:screenOrientation="sensorLandscape"' in script
    assert (
        'android:name="android.hardware.screen.landscape" android:required="false"' in script
    )


def test_la_pagina_resta_fuori_dalle_barre_di_sistema():
    # L'app Android disegna a tutto schermo ("viewport-fit=cover"): se la pagina non
    # tiene un margine, i tasti in alto finiscono sotto l'orario e non si toccano.
    css = (ROOT / "web" / "style.css").read_text(encoding="utf-8")
    for lato in ("top", "right", "bottom", "left"):
        assert f"env(safe-area-inset-{lato}" in css  # browser e WebView recenti
        assert f"var(--safe-area-inset-{lato}" in css  # variabili iniettate da Capacitor
    body = re.search(r"\nbody\s*\{([^}]*)\}", css)
    assert body and "padding: var(--safe-top) var(--safe-right)" in body.group(1)


def test_l_app_android_sceglie_colore_di_sfondo_e_icone_delle_barre():
    config = json.loads((ROOT / "app" / "capacitor.config.json").read_text(encoding="utf-8"))
    # Icone chiare: l'app e' scura, con icone scure l'orario sparirebbe.
    assert config["plugins"]["SystemBars"]["style"] == "DARK"
    script = (ROOT / "app" / "build.sh").read_text(encoding="utf-8")
    assert 'android:windowBackground">#0b1512' in script
    assert config["backgroundColor"] == "#0b1512"


def test_l_app_android_e_a_tutto_schermo_col_testo_al_100():
    # In orizzontale l'altezza e' poca: le barre di sistema si nascondono (tornano
    # per un attimo scorrendo dal bordo) e il testo resta al 100% anche col
    # carattere di sistema ingrandito, se no le scritte crescono e i riquadri no.
    config = json.loads((ROOT / "app" / "capacitor.config.json").read_text(encoding="utf-8"))
    assert config["plugins"]["SystemBars"]["hidden"] is True
    script = (ROOT / "app" / "build.sh").read_text(encoding="utf-8")
    assert "setTextZoom(100)" in script
    assert "BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE" in script
    assert "onWindowFocusChanged" in script


def test_la_licenza_di_peerjs_viaggia_con_la_libreria():
    # PeerJS e' MIT e il file minimizzato non ha l'intestazione: l'avviso va distribuito.
    for args in ((), ("--app",)):
        dist = build(*args)
        licence = (dist / "peerjs-LICENSE.txt").read_text(encoding="utf-8")
        assert "MIT" in licence and "Copyright" in licence and "peerjs" in licence.lower()
        assert (dist / "peerjs-1.5.4.min.js").exists()


def test_l_app_avvisa_degli_aggiornamenti_di_play():
    # Il plugin e' nativo: senza, window.Capacitor.Plugins.AppUpdate non esiste e
    # l'app non avvisa mai nessuno. Versione esatta, come le altre dipendenze.
    package = json.loads((ROOT / "app" / "package.json").read_text(encoding="utf-8"))
    version = package["dependencies"].get("@capawesome/capacitor-app-update", "")
    assert re.fullmatch(r"\d+\.\d+\.\d+", version), f"versione non fissata: {version!r}"
    lock = json.loads((ROOT / "app" / "package-lock.json").read_text(encoding="utf-8"))
    assert lock["packages"]["node_modules/@capawesome/capacitor-app-update"]["version"] == version

    assert "Capacitor.Plugins.AppUpdate" in (ROOT / "web" / "app.js").read_text(encoding="utf-8")
    # L'avviso e' nascosto di default: sul sito nessuno lo accende, quindi non deve mai vedersi.
    for args in ((), ("--app",)):
        html = (build(*args) / "index.html").read_text(encoding="utf-8")
        assert 'id="updateOverlay" hidden' in html


def test_l_ultima_presa_c_e_ma_non_si_vede_finche_non_serve():
    # Il pulsante e il riquadro nascono nascosti: li accende solo app.js, dopo la
    # prima presa. Se partissero visibili coprirebbero la home e la lobby.
    for args in ((), ("--app",)):
        html = (build(*args) / "index.html").read_text(encoding="utf-8")
        assert 'id="btnLastTrick" type="button" data-i18n="last.button" hidden' in html
        assert 'id="lastTrickOverlay" hidden' in html


def test_le_licenze_viaggiano_con_sito_e_app():
    # MIT e Apache 2.0 chiedono che l'avviso accompagni il software: la pagina va in
    # entrambe le build ed e' linkata dalla home. Le librerie native le controlla
    # app/check_licenses.py sull'APK, in CI.
    page = (ROOT / "site" / "licenze.html").read_text(encoding="utf-8")
    package = json.loads((ROOT / "app" / "package.json").read_text(encoding="utf-8"))
    for dep in package["dependencies"]:
        assert dep in page, f"{dep} e' nell'app ma non nella pagina delle licenze"
    peerjs = (ROOT / "site" / "vendor" / "peerjs-LICENSE").read_text(encoding="utf-8")
    assert peerjs.splitlines()[0] in page
    assert "Version 2.0, January 2004" in page and "Apache Cordova" in page
    # Come l'informativa: solo testo, niente da caricare da fuori.
    assert "<script" not in page.lower() and not re.search(r'\s(src|srcset)\s*=', page)
    for args in ((), ("--app",)):
        dist = build(*args)
        assert (dist / "licenze.html").read_text(encoding="utf-8") == page
        assert '<a href="licenze.html" data-i18n="home.licenses">' in (dist / "index.html").read_text(encoding="utf-8")


def test_i_termini_si_accettano_prima_di_entrare_in_un_tavolo():
    # Google Play chiede, a chi ha una chat, termini con le regole di comportamento
    # da accettare prima di scrivere: la pagina va in entrambe le build e la home
    # dice, sopra i link, che entrando in un tavolo li si accetta.
    page = (ROOT / "site" / "termini.html").read_text(encoding="utf-8")
    assert 'id="it"' in page and 'id="en"' in page and "mailto:" in page
    assert "Segnala" in page and "escludere" in page  # gli strumenti di cui parlano i termini
    # Nell'app l'informativa non c'e' (sta online): il link deve essere quello pubblico.
    assert 'href="https://dantonioluigi.github.io/trans-card-game/privacy.html"' in page
    assert "<script" not in page.lower() and not re.search(r'\s(src|srcset)\s*=', page)
    for args in ((), ("--app",)):
        dist = build(*args)
        assert (dist / "termini.html").read_text(encoding="utf-8") == page
        index = (dist / "index.html").read_text(encoding="utf-8")
        assert 'data-i18n-html="home.accept"' in index and '<a href="termini.html">Termini</a>' in index


def test_la_campagna_viaggia_con_sito_e_app():
    # La campagna e' un modulo caricato da net-p2p.js: senza, l'app non ha il
    # pannello in home. Gli import fra moduli vanno versionati come gli altri.
    for args in ((), ("--app",)):
        dist = build(*args)
        for module in ("campaign.js", "looks.js"):
            assert (dist / "js" / module).exists(), module
        net = (dist / "js" / "net-p2p.js").read_text(encoding="utf-8")
        assert re.search(r'from "\./campaign\.js\?v=[0-9a-f]+"', net)
        index = (dist / "index.html").read_text(encoding="utf-8")
        assert 'id="campaignPanel"' in index and 'id="screenCampaign"' in index


def test_la_partita_speciale_solo_dove_il_tavolo_vive_nella_pagina():
    # Col server Python il tavolo nella pagina non c'e': il riquadro parte
    # nascosto e lo accende app.js solo se trova il trasporto (sito e app). Il
    # modulo delle scelte viaggia con gli altri, con l'import versionato.
    index = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    assert '<button class="tile" id="btnSpecialGame" type="button" hidden>' in index
    for args in ((), ("--app",)):
        dist = build(*args)
        assert (dist / "js" / "special.js").exists()
        room = (dist / "js" / "room.js").read_text(encoding="utf-8")
        assert re.search(r'from "\./special\.js\?v=[0-9a-f]+"', room)


def test_partita_classica_e_campagna_pesano_uguale():
    # Il cuore del gioco e' la partita da 10 o 20 round: in home la campagna non
    # sta in vetrina, e' un riquadro gemello di "Partita contro i bot", che viene
    # prima.
    index = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    solo = index[index.index('class="solo-modes"'):index.index('id="friendsPanel"')]
    bots = solo.index('<button class="tile" id="btnBots"')
    campaign = solo.index('<button class="tile" id="btnCampaign"')
    assert bots < campaign
    # Gemelli anche nel peso: tutti e due nel loro riquadro grande.
    for button in ('<button class="tile" id="btnBots"', '<button class="tile" id="btnCampaign"'):
        cell = solo[:solo.index(button)].rsplit("<div", 1)[1]
        assert cell.startswith(' class="solo-cell big"'), cell
    assert "camp-hero" not in index


def test_i_caratteri_viaggiano_con_sito_e_app():
    # Bodoni Moda e Titillium Web stanno in web/fonts: niente Google Fonts, che
    # vedrebbe l'indirizzo di chi gioca. La CSP li accetta solo dal sito stesso e
    # la licenza OFL chiede che il suo testo viaggi con i caratteri.
    css = (ROOT / "web" / "style.css").read_text(encoding="utf-8")
    fonts = re.findall(r'url\("(fonts/[a-z0-9-]+\.woff2)"\)', css)
    assert len(fonts) == 4, fonts
    assert len(re.findall(r"url\(", css)) == len(fonts), "solo i caratteri, e solo da fonts/"
    page = (ROOT / "site" / "licenze.html").read_text(encoding="utf-8")
    for name in ("Bodoni Moda Project Authors", "Accademia di Belle Arti di Urbino",
                 "SIL OPEN FONT LICENSE Version 1.1"):
        assert name in page, name
    for args in ((), ("--app",)):
        dist = build(*args)
        for font in fonts:
            assert (dist / font).read_bytes()[:4] == b"wOF2", font
        index = (dist / "index.html").read_text(encoding="utf-8")
        assert "font-src 'self'" in index
        for text in (index, (dist / "style.css").read_text(encoding="utf-8")):
            assert "googleapis" not in text and "gstatic" not in text


def test_gli_id_della_pagina_sono_unici():
    # Con due elementi con lo stesso id getElementById trova solo il primo: il
    # titolo della scheda di un giocatore restava vuoto perche' prima, nella
    # pagina, c'era il campo del nome in home con lo stesso id.
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    ids = re.findall(r'\sid="([^"]+)"', html)
    assert len(ids) > 100
    assert not sorted({i for i in ids if ids.count(i) > 1})


def test_le_figure_nella_pagina_sono_quelle_del_disegno():
    # I simboli delle figure in web/index.html li scrive site/tools/figure.py:
    # un ritocco a mano si perderebbe alla prossima esecuzione. Ogni figura che
    # app.js o la pagina usano esiste, e niente attributi style (la CSP li blocca).
    import importlib.util
    spec = importlib.util.spec_from_file_location("figure", ROOT / "site" / "tools" / "figure.py")
    figure = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(figure)
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    block = figure.block()
    assert html.count(figure.START) == 1 and block in html, "rilanciare python3 site/tools/figure.py"
    assert "style=" not in block
    symbols = set(re.findall(r'<symbol id="([^"]+)"', block))
    assert {f"fig-{r}" for r in "KQJ"} | {f"fig-medal-{s}" for s in "SHDC"} <= symbols
    app = (ROOT / "web" / "app.js").read_text(encoding="utf-8")
    used = set(re.findall(r'href="#(fig-[A-Za-z-]+)"', html)) | set(re.findall(r'href="#(fig-[A-Za-z-]+)"', block))
    assert used <= symbols | set(re.findall(r'<clipPath id="([^"]+)"', block)), used
    assert '`<use href="#fig-${rank}"/><use href="#fig-medal-${suit}"/>' in app
    for args in ((), ("--app",)):
        assert block in (build(*args) / "index.html").read_text(encoding="utf-8")
