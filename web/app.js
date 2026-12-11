/* TRANS — client. Nessun framework: stato singolo, render idempotente. */
(() => {
  "use strict";

  // \uFE0E forza la resa testuale: senza, ♥ e ♦ escono come emoji e non si
  // lasciano colorare di rosso.
  const SUITS = { H: "♥\uFE0E", D: "♦\uFE0E", C: "♣\uFE0E", S: "♠\uFE0E" };
  const RED = new Set(["H", "D"]);
  const COURT = new Set(["J", "Q", "K"]);
  const TRICK_HOLD_MS = 1700;   // quanto resta visibile la presa appena chiusa
  const COLLECT_MS = 420;       // l'ultimo tratto: la presa vola da chi l'ha vinta
  const DEAL_MS = 1100;         // la distribuzione di una mano, ultima carta compresa
  const REVEAL_MS = 750;        // al buio: le carte che si girano
  const RECONNECT_MAX = 8000;

  const $ = (id) => document.getElementById(id);

  // Le lingue stanno in i18n.js: t() per textContent, th() per innerHTML (protegge
  // i parametri), tr() per le frasi che scrivono i motori e la rete.
  const { t, th } = I18N;
  const tr = I18N.engine;
  const levelLabel = (level) =>
    ["facile", "normale", "esperto"].includes(level) ? t("level." + level) : String(level);

  const store = {
    get(key, fallback = "") {
      try { return localStorage.getItem("trans." + key) || fallback; } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem("trans." + key, value); } catch { /* modalita' privata */ }
    },
  };

  const GAME_ICON = document.querySelector('link[rel="icon"]').href;

  // In modalita' ufficio la scheda non deve dire cosa c'e' dentro. Il turno
  // si annuncia come un messaggio non letto, "(1)": e' il segnale che ogni app
  // da ufficio usa gia', quindi non stona.
  const OFFICE_ICON =
    "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'>" +
    "<rect width='32' height='32' rx='7' fill='%235B5FC7'/>" +
    "<path d='M9 11h14M9 16h14M9 21h9' stroke='white' stroke-width='2.5' " +
    "stroke-linecap='round'/></svg>";

  // Due Esc ravvicinati accendono la modalita' ufficio. Solo accendono: un
  // tasto di emergenza premuto due volte nel panico non deve spegnerla.
  const PANIC_WINDOW_MS = 450;

  const app = {
    link: null,
    state: null,
    playerId: store.get("pid"),
    // Il segreto di rientro: l'id e' pubblico, questo no. Resta solo su questo dispositivo.
    secret: store.get("secret"),
    name: store.get("name"),
    room: "",
    wantConnection: false,
    retry: 500,
    pendingBid: null,
    office: store.get("office") === "1",
    myTurn: false,
    lastEscape: 0,
    heldSignature: "",
    heldUntil: 0,
    holdTimer: null,
    lastTrick: null,   // la presa mostrata nel riquadro "Ultima presa", se aperto
    handByKeyboard: false, // l'ultima carta e' stata giocata da tastiera
    player: null,      // il giocatore del riquadro "nascondi / segnala / escludi"
    view: "home",      // senza tavolo: la home o la campagna
    run: null,         // la missione in corso: { mission, result }
    offline: false,    // partita contro i bot nella pagina, senza rete
    collectTimer: null,
    trickShown: [],    // le carte gia' cadute sul panno: non ricadono a ogni ridisegno
    dealtRound: null,  // il round di cui si e' gia' vista la distribuzione
    dealAt: 0,
    blindRound: null,  // il round giocato al buio, finche' le carte sono coperte
    revealAt: 0,
    campChapter: null, // il capitolo aperto nella campagna
    dailyDay: null,    // il giorno scelto nella sfida del giorno
    badgeYear: null,   // l'anno e il mese scelti nella bacheca dei distintivi
    badgeMonth: null,
    pendingMatto: null, // il Matto toccato: si aspetta "come Jolly" o "come Fuga"
    chatRoom: null,    // il tavolo di cui si guardano i messaggi
    chatSeen: null,    // l'ora dell'ultimo messaggio gia' visto (null: appena entrati)
    seatPos: {},       // id -> posizione del posto sul tavolo, per le nuvolette
    bubbles: {},       // id -> la nuvoletta che si vede adesso
  };

  // La chat: solo frasi pronte ed emoji. Stessa lista di site/js/chat.js e di
  // server/room.py: al tavolo viaggia l'id, e la frase si scrive nella lingua di
  // chi legge (i18n.js, "say.<id>").
  const CHAT_SAYS = [
    "ciao", "fortuna", "bella_mano", "ben_giocata", "centrata", "per_un_pelo", "ops", "scusa",
    "grazie", "che_fortuna", "che_sfortuna", "pensare", "tocca_a_te", "mano_dura", "ci_riprovo",
    "prossima", "torno", "bella_partita", "rivincita", "a_presto",
  ];
  const CHAT_EMOJI = ["👍", "👏", "😄", "😅", "😮", "🤔", "😎", "🙈", "😬", "🔥", "🍀", "🙌"];
  const BUBBLE_MS = 3500;

  // Le segnalazioni arrivano a chi sviluppa il gioco: e' il contatto dell'informativa.
  const REPORT_EMAIL = "luigidantonii98@gmail.com";

  // I giocatori di cui hai nascosto i messaggi. Gli id valgono per un tavolo: la
  // lista serve a non rileggerli se la pagina si ricarica o la rete cade.
  const BLOCKED_MAX = 200;
  const blocked = new Set(readBlocked());

  function readBlocked() {
    try {
      const list = JSON.parse(store.get("blocked", "[]"));
      return Array.isArray(list) ? list.filter((id) => typeof id === "string").slice(-BLOCKED_MAX) : [];
    } catch {
      return [];
    }
  }

  function saveBlocked() {
    store.set("blocked", JSON.stringify([...blocked].slice(-BLOCKED_MAX)));
  }

  /* ------------------------------------------------------------ carte -- */

  // Tutto quello che arriva dal tavolo e' dato altrui: in P2P chi apre la stanza
  // e' un avversario, e quello che manda finisce nel DOM. Una carta con una forma
  // diversa da questa diventa "?" invece di essere scritta come HTML.
  const CARD_RE = /^(10|[2-9JQKA])[HDCS]$/;

  function parseCode(code) {
    if (typeof code !== "string" || !CARD_RE.test(code)) return { rank: "?", suit: "?" };
    return { rank: code.slice(0, -1), suit: code.slice(-1) };
  }

  // Le carte della Partita speciale: "*J1" Jolly, "*F1" Fuga, "*M1" Matto. Anche
  // queste passano da un'espressione fissa prima di finire nel DOM.
  const SPECIAL_RE = /^\*([JFM])[1-4]$/;
  const specialOf = (code) => (typeof code === "string" && SPECIAL_RE.test(code) ? code.charAt(1) : null);
  // [nome, cosa fa]: chiavi scritte per intero, cosi' i18n.mjs le trova.
  const SPECIAL_TEXT = {
    J: ["card.jolly", "card.jolly_desc"],
    F: ["card.fuga", "card.fuga_desc"],
    M: ["card.matto", "card.matto_desc"],
  };
  // Jolly una stella (prende), Fuga un cerchio vuoto (non prende), Matto mezzo e mezzo.
  const SPECIAL_ICONS = {
    J: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.6l2.85 6.05 6.6.8-4.87 4.56 1.27 6.55L12 17.3l-5.85 3.26 1.27-6.55L2.55 9.45l6.6-.8z"/></svg>',
    F: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.4" fill="none" stroke="currentColor" stroke-width="2.6"/></svg>',
    M: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.4" fill="none" stroke="currentColor" stroke-width="2.2"/><path fill="currentColor" d="M12 4.6a7.4 7.4 0 0 1 0 14.8z"/></svg>',
  };
  // I modificatori: [nome, regola]. La briscola diversa arriva come trump_S/D/C.
  const MODIFIER_TEXT = {
    trump: ["mod.trump", "mod.trump_desc"],
    double: ["mod.double", "mod.double_desc"],
    no_hook: ["mod.no_hook", "mod.no_hook_desc"],
    first_last: ["mod.first_last", "mod.first_last_desc"],
    hidden_bids: ["mod.hidden_bids", "mod.hidden_bids_desc"],
  };
  const modifierKind = (id) => (typeof id === "string" && id.startsWith("trump_") ? "trump" : id);
  // Solo id nostri: un "__proto__" mandato da un tavolo altrui non deve trovare niente.
  const modifierText = (id) => (Object.hasOwn(MODIFIER_TEXT, modifierKind(id)) ? MODIFIER_TEXT[modifierKind(id)] : null);

  /** Un numero dallo stato, mai testo: dentro l'HTML entra solo una cifra. */
  function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? String(Math.trunc(n)) : "0";
  }

  // Per chi usa un lettore di schermo: "Fante di picche", non "J ♠ ♠ J ♠".
  const RANK_KEYS = { J: "rank.jack", Q: "rank.queen", K: "rank.king", A: "rank.ace" };
  const SUIT_KEYS = { H: "suit.hearts", D: "suit.diamonds", C: "suit.clubs", S: "suit.spades" };

  function cardName(rank, suit) {
    if (!SUIT_KEYS[suit]) return "?";
    return t("card.name", { rank: RANK_KEYS[rank] ? t(RANK_KEYS[rank]) : rank, suit: t(SUIT_KEYS[suit]) });
  }

  /** @param as  solo per il Matto gia' giocato: "J" o "F", come lo ha giocato chi l'aveva */
  function cardEl(code, classes = "", as = null) {
    const special = specialOf(code);
    if (special) return specialEl(code, special, classes, as);
    const { rank, suit } = parseCode(code);
    const task = isTaskCard(code);
    const el = document.createElement("div");
    const court = COURT.has(rank);
    el.className = "card " + (RED.has(suit) ? "red " : "") + (court ? "court " : "") + (task ? "task " : "") + classes;
    el.dataset.card = code;
    el.dataset.suit = suit; // per lo stile "quattro colori"
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", task ? t("card.task", { name: cardName(rank, suit) }) : cardName(rank, suit));
    const symbol = SUITS[suit] || "?";
    el.innerHTML =
      (court ? figureSvg(rank, suit) : "") +
      `<span class="corner"><span>${rank}</span><span>${symbol}</span></span>` +
      `<span class="pip-big">${symbol}</span>` +
      `<span class="corner br"><span>${rank}</span><span>${symbol}</span></span>` +
      (task ? '<span class="disc task-mark" aria-hidden="true">★</span>' : "");
    return el;
  }

  /* Re, regina e fante disegnati (i simboli fig-* in index.html): li mostra lo
   * stile "Carte con le figure", con gli altri stili restano nascosti. */
  function figureSvg(rank, suit) {
    return '<svg class="figure" viewBox="0 0 100 145" aria-hidden="true" focusable="false">' +
      `<use href="#fig-${rank}"/><use href="#fig-medal-${suit}"/></svg>`;
  }

  /** Nella campagna, le carte del compito della missione: si vedono in mano e sul tavolo. */
  function isTaskCard(code) {
    const mission = runMission();
    return !!(mission && Array.isArray(mission.marked) && mission.marked.includes(code));
  }

  function specialEl(code, kind, classes, as) {
    const [nameKey, descKey] = SPECIAL_TEXT[kind];
    const el = document.createElement("div");
    el.className = `card special sp-${kind} ` + classes;
    el.dataset.card = code;
    el.setAttribute("role", "img");
    const played = kind === "M" && (as === "J" || as === "F") ? as : null;
    el.setAttribute("aria-label", played
      ? t("card.special_as", { name: t(nameKey), as: t(SPECIAL_TEXT[played][0]) })
      : t("card.special", { name: t(nameKey), desc: t(descKey) }));
    const icon = SPECIAL_ICONS[kind];
    el.innerHTML =
      `<span class="corner">${icon}</span>` +
      `<span class="sp-face">${icon}<span class="sp-name">${escapeHtml(t(nameKey))}</span></span>` +
      `<span class="corner br">${icon}</span>` +
      (played ? `<span class="sp-as sp-as-${played}">${escapeHtml(t(SPECIAL_TEXT[played][0]))}</span>` : "");
    return el;
  }

  function suitHtml(code) {
    const symbol = SUITS[code] || "?";
    return `<span class="suit${RED.has(code) ? " red" : ""}">${symbol}</span>`;
  }

  function backEl(classes = "") {
    const el = document.createElement("div");
    el.className = "card back " + classes;
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", t("card.back"));
    return el;
  }

  /* ---------------------------------------------------------- iniziali -- */

  // Ogni giocatore ha un tondo con l'iniziale. Il colore viene dal nome, quindi
  // e' sempre lo stesso per lo stesso nome; il tuo e' d'oro.
  const AVATAR_TONES = 6;

  function initialOf(name) {
    const first = Array.from(String(name || "").trim())[0];
    return first ? first.toLocaleUpperCase() : "?";
  }

  function avatarClass(name, self) {
    if (self) return "disc avatar self";
    let hash = 0;
    for (const ch of String(name || "")) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
    return "disc avatar av-" + (hash % AVATAR_TONES);
  }

  /* -------------------------------------------------------- trasporto -- */

  /* La UI non sa con chi sta parlando. Di default apre un WebSocket verso il
   * server Python; sulla versione statica (GitHub Pages) la pagina installa in
   * window.TRANS_TRANSPORT un trasporto peer-to-peer che parla lo stesso
   * identico protocollo. Da qui in giu' il codice e' lo stesso. */

  const websocketTransport = {
    create(handlers) {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${location.host}/ws`);
      let over = false;
      ws.onopen = () => handlers.onOpen();
      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        // Un errore definitivo (per esempio: l'host ti ha escluso) chiude per sempre,
        // come nella versione peer-to-peer: niente tentativi di rientro.
        if (msg && msg.type === "error" && msg.fatal) {
          over = true;
          ws.close();
          handlers.onClose({ fatal: true, message: msg.message });
          return;
        }
        handlers.onMessage(msg);
      };
      ws.onclose = () => { if (!over) handlers.onClose(); };
      return {
        send(message) {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
        },
        close() {
          ws.close();
        },
      };
    },
  };

  /* Collegarsi puo' richiedere qualche secondo, e puo' anche non riuscire mai.
   * Senza questo, chi preme il bottone vede la pagina immobile e non sa se
   * stia succedendo qualcosa. */
  function setBusy(message) {
    const status = $("homeStatus");
    if (status) {
      status.textContent = message;
      status.hidden = false;
    }
    $("homeError").hidden = true;
    $("btnCreate").disabled = true;
    $("btnJoin").disabled = true;
  }

  function clearBusy() {
    const status = $("homeStatus");
    if (status) status.hidden = true;
    $("btnCreate").disabled = false;
    $("btnJoin").disabled = false;
  }

  function connect(room, name) {
    app.offline = false;
    app.wantConnection = true;
    app.room = room || "";
    app.name = name || app.name;
    store.set("name", app.name);
    setBusy(app.room ? t("home.looking", { room: app.room }) : t("home.opening"));

    const transport = window.TRANS_TRANSPORT || websocketTransport;
    app.link = transport.create({
      room: app.room || null,
      name: app.name,
      playerId: app.playerId || null,

      onOpen: () => {
        app.retry = 500;
        $("connBanner").hidden = true;
        send({
          type: "join",
          room: app.room || null,
          name: app.name,
          player_id: app.playerId || null,
          secret: app.secret || null,
          look: visibleLook(),
        });
      },

      onMessage: handleMessage,

      onClose: (reason) => {
        app.link = null;
        if (!app.wantConnection) return;
        // Alcune chiusure non hanno senso da riprovare: stanza inesistente,
        // host che ha chiuso la scheda, partita gia' cominciata.
        if (reason && reason.fatal) {
          app.wantConnection = false;
          app.state = null;
          showScreen("home");
          clearBusy();
          const text = reason.message ? tr(reason.message) : t("conn.closed");
          showHomeError(text);
          toast(text, "error");
          return;
        }
        $("connBanner").hidden = false;
        setTimeout(() => {
          if (app.wantConnection) connect(app.room, app.name);
        }, app.retry);
        app.retry = Math.min(app.retry * 2, RECONNECT_MAX);
      },
    });
  }

  function send(message) {
    if (app.link) app.link.send(message);
  }

  function handleMessage(msg) {
    // Una missione non e' un tavolo a cui tornare: niente id, segreto o codice salvati.
    if (msg.type === "welcome" && (app.run || app.offline)) { clearBusy(); return; }
    if (msg.type === "campaign_result") {
      if (app.run && msg.mission === app.run.mission) (app.run.daily ? dailyResult : missionResult)(msg);
      return;
    }
    if (msg.type === "campaign_progress") {
      if (app.run && msg.mission === app.run.mission) missionProgress(msg);
      return;
    }
    if (msg.type === "welcome") {
      app.playerId = msg.player_id;
      // Un host con codice vecchio non lo manda: allora non c'e' niente da presentare.
      app.secret = typeof msg.secret === "string" ? msg.secret : "";
      app.room = msg.room;
      app.name = msg.name;
      store.set("pid", msg.player_id);
      store.set("secret", app.secret);
      store.set("name", msg.name);
      history.replaceState(null, "", "#" + msg.room);
      clearBusy();
      return;
    }
    if (msg.type === "error") {
      clearBusy();
      const text = tr(msg.message);
      toast(text, "error");
      showHomeError(text);
      return;
    }
    if (msg.type === "state") { app.state = msg; render(); return; }
  }

  /* ------------------------------------------------------------ render -- */

  function render() {
    const state = app.state;
    if (!state) {
      const view = app.view === "campaign" || app.view === "daily" ? app.view : "home";
      showScreen(view);
      if (view === "campaign") renderCampaign();
      if (view === "daily") renderDaily();
      return;
    }
    showScreen(state.screen);
    $("btnLeave").hidden = false;
    if (state.screen === "lobby") renderLobby(state);
    else renderGame(state);
  }

  // Chi ospita il tavolo fa da arbitro: se il telefono spegne lo schermo la
  // pagina si ferma e la partita finisce per tutti. Finche' si e' a un tavolo
  // lo schermo resta acceso. Il blocco cade da solo quando la pagina va in
  // secondo piano, quindi va richiesto di nuovo al ritorno.
  let wakeLock = null;
  let wakeLockPending = false;

  async function keepAwake(on) {
    try {
      if (!on) {
        const lock = wakeLock;
        wakeLock = null;
        if (lock) await lock.release();
        return;
      }
      if (wakeLock || wakeLockPending || !navigator.wakeLock) return;
      wakeLockPending = true;
      try {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => { wakeLock = null; });
      } finally {
        wakeLockPending = false;
      }
    } catch { /* non supportato o negato: si gioca lo stesso */ }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") keepAwake(!$("screenLobby").hidden || !$("screenGame").hidden);
  });

  function showScreen(which) {
    keepAwake(which === "lobby" || which === "game");
    $("screenHome").hidden = which !== "home";
    $("screenCampaign").hidden = which !== "campaign";
    $("screenDaily").hidden = which !== "daily";
    $("screenLobby").hidden = which !== "lobby";
    $("screenGame").hidden = which !== "game";
    $("topbarInfo").hidden = which === "home" || which === "campaign" || which === "daily";
    // A un tavolo la barra serve al gioco: Personalizza c'e' in home e nella campagna.
    $("btnStyle").hidden = !campaignAvailable() || !(which === "home" || which === "campaign");
    if (which !== "game") {
      setFelt(null);
      markTurn(false);
      // La prossima partita parte con le carte distribuite, anche se ricomincia dal round 1.
      app.dealtRound = null;
      app.trickShown = [];
      // Fuori dal tavolo di gioco nessun pannello deve restare aperto: dopo
      // "Torna alla lobby" quello della fine partita copriva la lobby e non
      // lasciava toccare niente. In partita li decide renderGame.
      hideOverlays();
    }
    // Le scelte della Partita speciale si fanno in lobby: a partita iniziata il riquadro si chiude.
    if (which !== "lobby") $("specialOverlay").hidden = true;
    if (which === "home" || which === "campaign" || which === "daily") {
      $("btnLeave").hidden = true;
      // Il riquadro del giocatore si apre anche dalla lobby: si chiude solo uscendo.
      closePlayer();
    }
  }

  function hideOverlays() {
    ["bidPanel", "mattoPanel", "resultOverlay", "endOverlay"].forEach((id) => { $(id).hidden = true; });
    app.pendingMatto = null;
    $("handStatus").hidden = false;
    closeLastTrick();
  }

  /* --- lobby --- */

  /** Il primo cartellino in alto fuori dalle missioni: tavolo, bot o Partita speciale. */
  function tableChip(state) {
    if (!app.offline) return t("chip.table", { room: state.room });
    return state.special ? t("chip.special") : t("chip.offline");
  }

  function renderLobby(state) {
    $("chipRoom").textContent = tableChip(state);
    $("chipRoom").classList.remove("spare");
    $("chipRoom").hidden = false;
    $("chipGoal").hidden = true;
    $("chipRound").textContent = tr(state.mode_label);
    $("chipTrump").innerHTML = th("chip.trump", { suitHtml: suitHtml("H") });
    $("chipMod").hidden = true;
    $("lobbyCode").textContent = state.room;
    renderSpecialChoice(state);

    const list = $("seatList");
    list.innerHTML = "";
    state.seats.forEach((seat) => {
      const row = document.createElement("li");
      row.className = "seat-row";
      const avatar = document.createElement("span");
      avatar.className = avatarClass(seat.name, seat.id === state.you);
      avatar.setAttribute("aria-hidden", "true");
      avatar.textContent = initialOf(seat.name);
      row.appendChild(avatar);
      // Nome sopra ed etichette sotto: la scheda resta stretta e i posti
      // stanno in due colonne.
      const text = document.createElement("span");
      text.className = "seat-text";
      const who = document.createElement("span");
      who.className = "who";
      who.textContent = seat.name;
      text.appendChild(who);
      const tags = document.createElement("span");
      tags.className = "seat-tags";
      if (seat.is_bot) tags.appendChild(tag(t("tag.bot", { level: levelLabel(seat.bot_level) })));
      if (seat.is_host) tags.appendChild(tag("host", "host"));
      if (seat.id === state.you) tags.appendChild(tag(t("tag.you")));
      if (!seat.is_bot && !seat.connected) tags.appendChild(tag("offline", "off"));
      // Il titolo vinto nella campagna, se lo mostra: solo id noti, testo nostro.
      // Va per ultimo perche' e' l'unico che si accorcia se non c'e' posto.
      const title = lookName("title", seat.look && seat.look.title);
      if (title) tags.appendChild(tag(title, "title-tag"));
      text.appendChild(tags);
      row.appendChild(text);

      if (state.is_host && seat.is_bot) {
        const kick = document.createElement("button");
        kick.className = "kick";
        kick.type = "button";
        kick.title = t("seat.remove");
        kick.textContent = "×";
        kick.onclick = () => send({ type: "remove_player", player_id: seat.id });
        row.appendChild(kick);
      }
      // Una persona: nasconderne i messaggi, segnalarla e, per l'host, escluderla.
      if (!seat.is_bot && seat.id !== state.you) {
        const more = document.createElement("button");
        more.className = "kick more";
        more.type = "button";
        more.title = t("player.open", { name: seat.name });
        more.setAttribute("aria-label", more.title);
        more.textContent = "⋯";
        more.onclick = () => openPlayer({ id: seat.id, name: seat.name });
        row.appendChild(more);
      }
      list.appendChild(row);
    });

    // I posti liberi restano disegnati: si vede quanti ne mancano, e un bot in
    // piu' riempie un posto gia' al suo posto invece di allungare la lista.
    const free = state.max_players - state.seats.length;
    for (let i = 0; i < free; i++) {
      const row = document.createElement("li");
      row.className = "seat-row empty";
      const avatar = document.createElement("span");
      avatar.className = "disc avatar";
      avatar.setAttribute("aria-hidden", "true");
      row.appendChild(avatar);
      const who = document.createElement("span");
      who.className = "who";
      who.textContent = t("seat.free");
      row.appendChild(who);
      list.appendChild(row);
    }
    $("seatCount").textContent = t("lobby.players", {
      n: num(state.seats.length), max: num(state.max_players),
    });

    document.querySelectorAll("#botControls .ghost").forEach((b) => {
      b.disabled = !state.is_host || free <= 0;
    });
    document.querySelectorAll("#modeControls .mode").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === state.mode);
      b.disabled = !state.is_host;
    });

    // Presente solo nella versione peer-to-peer: la partita vive nella scheda
    // dell'host, e va detto a chi la sta tenendo aperta.
    const hostNote = $("p2pHostNote");
    if (hostNote) hostNote.hidden = !state.is_host || app.offline;
    // Offline il tavolo e' solo tuo: niente codice ne' link d'invito da passare.
    $("lobbyCode").hidden = app.offline;
    $("lobbyShare").hidden = app.offline;

    const enough = state.seats.length >= state.min_players;
    $("btnStart").disabled = !state.is_host || !enough;
    const bots = state.seats.filter((s) => s.is_bot).length;
    $("lobbyHint").textContent = !state.is_host
      ? t("lobby.wait_host")
      : !enough
        ? t("lobby.need", { n: num(state.min_players) })
        : bots
          ? t("lobby.ready_bots", { n: state.seats.length })
          : t("lobby.ready_free", { n: state.seats.length, free });
  }

  /* --- Partita speciale: le scelte della lobby --- */

  /** Le scelte del tavolo, solo id noti: arrivano dal tavolo e finiscono nel DOM. */
  function specialChoice(state) {
    const raw = state && state.special;
    if (!raw) return null;
    const known = (list, ids) => ids.filter((id) => Array.isArray(list) && list.includes(id));
    return { cards: known(raw.cards, Object.keys(SPECIAL_TEXT)), modifiers: known(raw.modifiers, Object.keys(MODIFIER_TEXT)) };
  }

  function renderSpecialChoice(state) {
    const choice = specialChoice(state);
    $("specialControls").hidden = !choice;
    if (!choice) { $("specialOverlay").hidden = true; return; }
    const cards = choice.cards.length
      ? choice.cards.map((kind) => t(SPECIAL_TEXT[kind][0])).join(", ")
      : t("lobby.special_no_cards");
    const n = choice.modifiers.length;
    const mods = n === 0 ? t("lobby.special_no_mods")
      : n === 1 ? t("lobby.special_mods_one") : t("lobby.special_mods", { n });
    $("specialSummary").textContent = t("lobby.special_summary", { cards, mods });
    $("btnSpecialOpen").disabled = !state.is_host;
    if (!$("specialOverlay").hidden) fillSpecial(state);
  }

  function openSpecial() {
    if (!app.state || !specialChoice(app.state)) return;
    fillSpecial(app.state);
    $("specialOverlay").hidden = false;
  }

  /** Un interruttore per carta e per modificatore, ognuno con la sua regola accanto. */
  function fillSpecial(state) {
    const choice = specialChoice(state);
    if (!choice) return;
    const option = (box, list, id, [nameKey, descKey], icon, field) => {
      const on = list.includes(id);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "special-option" + (on ? " on" : "");
      btn.setAttribute("aria-pressed", String(on));
      btn.disabled = !state.is_host;
      btn.innerHTML =
        `<span class="opt-icon${icon ? " sp-" + id : ""}" aria-hidden="true">${icon || "✦"}</span>` +
        `<span class="opt-copy"><b>${escapeHtml(t(nameKey))}</b><span>${escapeHtml(t(descKey))}</span></span>` +
        `<span class="disc opt-check" aria-hidden="true">${on ? "✓" : ""}</span>`;
      btn.onclick = () => {
        const next = { cards: [...choice.cards], modifiers: [...choice.modifiers] };
        next[field] = on ? next[field].filter((x) => x !== id) : [...next[field], id];
        store.set("special", JSON.stringify(next));
        send({ type: "set_special", cards: next.cards, modifiers: next.modifiers });
      };
      box.appendChild(btn);
    };
    const cards = $("specialCards");
    cards.innerHTML = "";
    for (const kind of Object.keys(SPECIAL_TEXT)) option(cards, choice.cards, kind, SPECIAL_TEXT[kind], SPECIAL_ICONS[kind], "cards");
    const mods = $("specialMods");
    mods.innerHTML = "";
    for (const kind of Object.keys(MODIFIER_TEXT)) option(mods, choice.modifiers, kind, MODIFIER_TEXT[kind], null, "modifiers");
  }

  /** Le scelte dell'ultima Partita speciale, per ritrovarle alla prossima. */
  function savedSpecial() {
    try {
      const saved = JSON.parse(store.get("special", "null"));
      return saved && typeof saved === "object" ? saved : true;
    } catch {
      return true;
    }
  }

  function tag(text, extra = "") {
    const el = document.createElement("span");
    el.className = "pill tag " + extra;
    el.textContent = text;
    return el;
  }

  /* --- partita --- */

  function seatPosition(offset, total) {
    const angle = (90 + (offset * 360) / total) * (Math.PI / 180);
    return { x: 50 + 40 * Math.cos(angle), y: 50 + 36 * Math.sin(angle) };
  }

  function renderGame(state) {
    const g = state.game;
    const me = g.you;

    // In missione al posto del codice del tavolo c'e' l'obiettivo, sempre davanti:
    // toccandolo si vede come stanno andando obiettivo e stelle.
    const mission = runMission();
    $("chipGoal").hidden = !mission;
    $("chipRoom").hidden = !!mission;
    if (mission) {
      $("chipGoal").textContent = "🎯 " + L(mission.goal.text);
      $("chipGoal").title = t("camp.goals_hint");
    } else {
      $("chipRoom").textContent = tableChip(state);
    }
    setFelt(state.felt);
    $("chipRound").textContent = t("chip.round", {
      n: num(g.round.number), total: num(g.round.total), title: tr(g.round.title),
    });
    const trumpChip = $("chipTrump");
    trumpChip.innerHTML = g.round.trump
      ? th("chip.trump", { suitHtml: suitHtml(g.round.trump) })
      : th("chip.no_trump");
    // Partita speciale: il modificatore del round resta scritto in alto per tutto il round.
    const modText = modifierText(g.round.modifier);
    trumpChip.classList.toggle("hot", !g.round.trump || modifierKind(g.round.modifier) === "trump");
    $("chipMod").hidden = !modText;
    $("chipMod").textContent = modText ? t("mod.chip", { name: t(modText[0]) }) : "";
    $("chipMod").title = modText ? t(modText[1]) : "";
    // Sul telefono non ci stanno tutti: il cartellino del tavolo cede il posto.
    $("chipRoom").classList.toggle("spare", !!modText);

    markTurn(myTurnNow(g));
    renderSeats(g, me);
    renderChat(state);
    renderTrick(g, me);
    renderCenter(g);
    renderHand(g);
    renderScores(g, me);
    renderLog(g, state.chat);
    renderOverlays(state, g);
    $("btnLastTrick").hidden = !g.last_trick;
  }

  function renderSeats(g, me) {
    const ring = $("seatsRing");
    ring.innerHTML = "";
    app.seatPos = {};
    const total = g.players.length;
    const anchor = me == null ? 0 : me;

    g.players.forEach((p, i) => {
      const offset = ((i - anchor) % total + total) % total;
      const pos = seatPosition(offset, total);
      if (p.id) app.seatPos[p.id] = pos;
      const el = document.createElement("div");
      el.className = "player-seat" + (p.is_turn ? " turn" : "") + (i === me ? " self" : "");
      el.style.left = pos.x + "%";
      el.style.top = pos.y + "%";

      const marks = [];
      if (p.is_dealer) marks.push(`<span class="dot dealer" title="${escapeHtml(t("seat.dealer"))}">◆</span>`);

      // Chi e' uscito resta al tavolo col suo nome e i suoi punti, ma deve
      // vedersi che al posto suo sta giocando il computer.
      const replaced = !p.is_bot && p.connected === false;
      if (replaced) el.classList.add("replaced");
      const who = p.is_bot
        ? escapeHtml(t("tag.bot", { level: levelLabel(p.bot_level) }))
        : replaced
          ? th("seat.left", { score: num(p.score) })
          : th("seat.score", { score: num(p.score) });

      const bid = renderBidBadge(g, p);
      const title = lookName("title", p.look && p.look.title);
      if (title) el.classList.add("look-" + p.look.title);
      el.innerHTML =
        `<span class="${avatarClass(p.name, i === me)}" aria-hidden="true">${escapeHtml(initialOf(p.name))}</span>` +
        `<div class="seat-body">` +
        `<div class="nm">${escapeHtml(p.name)} ${marks.join("")}</div>` +
        (title ? `<div class="seat-title">${escapeHtml(title)}</div>` : "") +
        `<div class="meta">${who}${p.cards_left ? th("seat.cards", { n: num(p.cards_left) }) : ""}</div>` +
        `</div>` + bid;
      // Toccando una persona si apre il suo riquadro (anche da tastiera). I bot no.
      if (i !== me && !p.is_bot && p.id) {
        el.classList.add("tappable");
        el.tabIndex = 0;
        el.setAttribute("role", "button");
        el.setAttribute("aria-label", t("player.open", { name: p.name }));
        const open = () => openPlayer({ id: p.id, name: p.name });
        el.onclick = open;
        el.onkeydown = (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          open();
        };
      }
      ring.appendChild(el);
    });
  }

  function renderBidBadge(g, p) {
    if (g.round.kind === "misere") {
      const cls = p.tricks > 0 ? "over" : "done";
      return `<div class="bid-badge ${cls}">${th("bid.tricks", { n: num(p.tricks) })}</div>`;
    }
    // Dichiarazioni coperte: si vede che ha dichiarato e quante prese ha fatto, non quante ne ha dette.
    if (p.bid_hidden) {
      const shown = g.phase === "bidding" ? "?" : `${num(p.tricks)}/?`;
      return `<div class="bid-badge covered" title="${escapeHtml(t("bid.hidden_title"))}">${shown}</div>`;
    }
    if (p.bid === null || p.bid === undefined) {
      return g.phase === "bidding" ? `<div class="bid-badge">…</div>` : "";
    }
    let cls = "";
    if (g.phase !== "bidding") cls = p.tricks === p.bid ? "done" : p.tricks > p.bid ? "over" : "";
    return `<div class="bid-badge ${cls}">${num(p.tricks)}/${num(p.bid)}</div>`;
  }

  function trickView(g) {
    if (g.trick.length) { app.heldSignature = ""; return { plays: g.trick, winner: null }; }
    if (g.last_trick) {
      const signature = JSON.stringify(g.last_trick);
      if (signature !== app.heldSignature) {
        app.heldSignature = signature;
        app.heldUntil = Date.now() + TRICK_HOLD_MS;
        clearTimeout(app.holdTimer);
        clearTimeout(app.collectTimer);
        app.holdTimer = setTimeout(render, TRICK_HOLD_MS + 40);
        // Un ridisegno anche poco prima della fine: le carte partono verso chi ha preso.
        app.collectTimer = setTimeout(render, TRICK_HOLD_MS - COLLECT_MS);
      }
      if (Date.now() < app.heldUntil) {
        return { plays: g.last_trick.plays, winner: g.last_trick.winner };
      }
    }
    return { plays: [], winner: null };
  }

  function renderTrick(g, me) {
    const area = $("trickArea");
    area.innerHTML = "";
    const view = trickView(g);
    const total = g.players.length;
    const anchor = me == null ? 0 : me;

    // Piu' siamo, meno spazio angolare c'e' fra un posto e l'altro: le carte
    // vanno spinte verso l'esterno, se no si accavallano.
    const spread = total <= 4 ? 0.44 : 0.44 + (total - 4) * 0.055;

    // Gli ultimi istanti di una presa chiusa: le carte volano al posto di chi l'ha
    // vinta. Se intanto si ridisegna, l'animazione riparte da dove era arrivata.
    const now = Date.now();
    const collectFrom = app.heldUntil - COLLECT_MS;
    const collecting = view.winner !== null && view.winner !== undefined && now >= collectFrom;
    const target = collecting
      ? seatPosition(((view.winner - anchor) % total + total) % total, total)
      : null;

    const shown = [];
    view.plays.forEach((play, n) => {
      const offset = ((play.player - anchor) % total + total) % total;
      const seat = seatPosition(offset, total);
      // Solo l'ultima carta giocata cade sul panno: le altre ci sono gia'.
      const key = play.player + ":" + play.card;
      shown.push(key);
      const motion = collecting ? "collect" : app.trickShown.includes(key) ? "still" : "";
      const el = cardEl(play.card, (play.player === view.winner ? "winning " : "") + motion, play.as);
      // Dal centro verso chi l'ha giocata; il CSS la stringe in verticale dove il
      // panno e' basso (telefono in orizzontale).
      el.style.setProperty("--dx", ((seat.x - 50) * spread).toFixed(2));
      el.style.setProperty("--dy", ((seat.y - 50) * spread).toFixed(2));
      el.style.setProperty("--rot", ((n * 7) % 13 - 6) + "deg");
      if (collecting) {
        el.style.setProperty("--to-x", target.x + "%");
        el.style.setProperty("--to-y", target.y + "%");
        el.style.setProperty("--t0", -(now - collectFrom) + "ms");
      }
      area.appendChild(el);
    });
    app.trickShown = shown;
  }

  function renderCenter(g) {
    const center = $("tableCenter");
    const view = trickView(g);
    const mod = view.plays.length ? "" : modifierLine(g);
    // Sul telefono, col modificatore, il numero del round lascia il posto al suo nome.
    center.classList.toggle("with-mod", !!mod);
    if (view.plays.length) { center.innerHTML = ""; return; }
    const label = g.round.kind === "normal" ? "" : g.round.kind_label;
    center.innerHTML = (label
      ? `${escapeHtml(tr(label))}<span class="sub">${th("center.cards", { n: num(g.round.cards) })}</span>`
      : `<span class="sub">${th("center.round", { n: num(g.round.number), total: num(g.round.total) })}</span>`) +
      mod;
  }

  /** La regola del modificatore del round, come HTML; per la briscola diversa dice il seme. */
  function modifierRule(g) {
    const text = modifierText(g.round.modifier);
    if (!text) return "";
    return modifierKind(g.round.modifier) === "trump" && g.round.trump
      ? th("mod.trump_round", { suitHtml: suitHtml(g.round.trump) })
      : escapeHtml(t(text[1]));
  }

  /** Partita speciale: il modificatore del round al centro del panno, con la sua regola. */
  function modifierLine(g) {
    const text = modifierText(g.round.modifier);
    if (!text) return "";
    return `<span class="mod-line">${escapeHtml(t("mod.chip", { name: t(text[0]) }))}</span><span class="mod-rule">${modifierRule(g)}</span>`;
  }

  function renderHand(g) {
    const hand = $("hand");
    // Ogni ridisegno ricrea le carte: chi gioca da tastiera deve restare dov'era.
    const active = document.activeElement;
    const focused = active && active.dataset && hand.contains(active) ? active.dataset.card : null;
    hand.innerHTML = "";
    const status = $("handStatus");

    // A ogni round le carte arrivano dal mazzo; al buio, si girano quando tutti
    // hanno dichiarato. I ridisegni intanto non le fanno ripartire: --t0 dice
    // quanto dell'animazione e' gia' passato.
    const now = Date.now();
    const round = num(g.round.number);
    if (app.dealtRound !== round) {
      app.dealtRound = round;
      app.dealAt = now;
      app.blindRound = null;
    }
    if (g.hand_hidden) app.blindRound = round;
    else if (app.blindRound === round) {
      app.blindRound = null;
      app.revealAt = now;
    }
    const motion = now - app.dealAt < DEAL_MS ? "deal" : now - app.revealAt < REVEAL_MS ? "reveal" : "";
    const since = motion === "deal" ? now - app.dealAt : now - app.revealAt;
    const count = g.hand_hidden ? g.round.cards : g.hand.length;
    // Il ventaglio: le carte ai lati ruotano e scendono un poco.
    const fan = (el, i) => {
      const off = i - (count - 1) / 2;
      const step = Math.min(4, 26 / Math.max(count, 1));
      el.style.setProperty("--fan", (off * step).toFixed(2) + "deg");
      el.style.setProperty("--arc", (off * off * 0.018).toFixed(3));
      el.style.setProperty("--off", off.toFixed(1));
      el.style.setProperty("--i", String(i));
      if (motion) el.style.setProperty("--t0", -since + "ms");
    };

    if (g.hand_hidden) {
      for (let i = 0; i < g.round.cards; i++) {
        const back = backEl(motion === "deal" ? "deal" : "");
        fan(back, i);
        hand.appendChild(back);
      }
      status.innerHTML = th("hand.blind");
      return;
    }

    const legal = new Set(g.legal_cards);
    const myTurn = g.phase === "playing" && legal.size > 0;
    let first = null;
    let restored = false;
    g.hand.forEach((code, i) => {
      const playable = legal.has(code);
      const picked = code === app.pendingMatto ? "picked " : "";
      const el = cardEl(code, (myTurn ? (playable ? "playable " : "blocked ") : "") + picked + motion);
      fan(el, i);
      if (myTurn && playable) {
        el.onclick = () => playFromHand(code, false);
        // Da tastiera: Tab porta sulle carte giocabili, Invio o spazio le giocano.
        el.tabIndex = 0;
        el.setAttribute("role", "button");
        el.onkeydown = (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          playFromHand(code, true);
        };
        first = first || el;
      }
      hand.appendChild(el);
      if (code === focused && el.tabIndex === 0) { el.focus(); restored = true; }
    });
    // Chi ha giocato da tastiera, al turno dopo si ritrova sulla prima carta giocabile
    // invece di ripartire col Tab dalla barra in alto.
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!restored && first && app.handByKeyboard && lost) first.focus();

    status.innerHTML = handStatusText(g, myTurn);
  }

  /** Una carta dalla mano. Il Matto prima chiede quanto vale: Jolly o Fuga. */
  function playFromHand(code, byKeyboard) {
    app.handByKeyboard = byKeyboard;
    if (specialOf(code) === "M") {
      app.pendingMatto = code;
      render();
      if (byKeyboard) $("btnMattoJolly").focus();
      return;
    }
    app.pendingMatto = null;
    send({ type: "play", card: code });
  }

  function playMatto(as) {
    const card = app.pendingMatto;
    if (!card) return;
    app.pendingMatto = null;
    $("mattoPanel").hidden = true;
    $("handStatus").hidden = false;
    send({ type: "play", card, as });
  }

  function cancelMatto() {
    if (!app.pendingMatto) return;
    app.pendingMatto = null;
    if (app.state) render();
  }

  function handStatusText(g, myTurn) {
    if (g.phase === "game_over") return th("hand.game_over");
    if (g.phase === "round_over") return th("hand.round_over");
    const actor = g.players.find((p) => p.is_turn);
    if (g.phase === "bidding") {
      if (!myTurnToBid(g)) {
        return th("hand.waiting", { name: actor ? actor.name : "…" });
      }
      // Il pannello sopra dice gia' "quante prese?": qui ricordiamo la briscola.
      const cards = g.round.trump
        ? th("hand.cards_trump", { suitHtml: suitHtml(g.round.trump) })
        : th("hand.cards_no_trump");
      // Partita speciale: sul telefono la regola del modificatore al centro non
      // ci sta, e la si legge qui mentre si dichiara (il CSS sceglie quale riga).
      const text = modifierText(g.round.modifier);
      if (!text) return cards;
      const hint = th("mod.hint", { name: t(text[0]), ruleHtml: modifierRule(g) });
      return `<span class="mod-hint">${hint}</span><span class="cards-hint">${cards}</span>`;
    }
    if (myTurn) {
      const lead = g.lead_suit
        ? th("hand.lead", { suitHtml: suitHtml(g.lead_suit) })
        : th("hand.you_lead");
      return `<span class="pill gold turn-badge">${th("hand.your_turn")}</span>` + lead;
    }
    return th("hand.plays", { name: actor ? actor.name : "…" });
  }

  function myTurnToBid(g) {
    return g.phase === "bidding" && g.legal_bids.length > 0;
  }

  /** Tocca a me, che sia da dichiarare o da giocare. */
  function myTurnNow(g) {
    return g.legal_bids.length > 0 || g.legal_cards.length > 0;
  }

  /* Il turno va gridato in tre posti: il tavolo, la riga sopra la mano e il
   * titolo della scheda — perche' spesso si sta guardando un'altra finestra. */
  function markTurn(mine) {
    app.myTurn = mine;
    $("screenGame").classList.toggle("your-turn", mine);
    let wanted;
    if (app.office) wanted = mine ? `(1) ${t("office.title")}` : t("office.title");
    else wanted = mine ? t("title.turn") : t("title.idle");
    if (document.title !== wanted) document.title = wanted;
  }

  /* ------------------------------------------------------ modalita' ufficio */

  function applyMode() {
    const root = document.documentElement;
    if (app.office) root.dataset.mode = "office";
    else delete root.dataset.mode;

    // Prima i testi della pagina nella lingua scelta, poi, in ufficio, quelli
    // neutri al loro posto: marchio e titolone della home, che si leggono da lontano.
    I18N.apply(document);
    document.querySelectorAll("[data-office-key]").forEach((el) => {
      const translated = el.hasAttribute("data-i18n");
      if (app.office) {
        if (!translated && el.dataset.gameHtml === undefined) el.dataset.gameHtml = el.innerHTML;
        el.textContent = t(el.dataset.officeKey);
      } else if (!translated && el.dataset.gameHtml !== undefined) {
        el.innerHTML = el.dataset.gameHtml;
        delete el.dataset.gameHtml;
      }
    });

    document.querySelector('link[rel="icon"]').href = app.office ? OFFICE_ICON : GAME_ICON;
    $("btnOffice").textContent = app.office ? t("top.office_off") : t("top.office");
    markTurn(app.myTurn);
  }

  function setOffice(on) {
    app.office = on;
    store.set("office", on ? "1" : "0");
    applyMode();
  }

  function renderScores(g, me) {
    const table = $("scoreTable");
    table.innerHTML = "";
    g.standings.forEach((row, i) => {
      const tr = document.createElement("tr");
      if (me != null && g.players[me] && g.players[me].id === row.id) tr.className = "me";
      tr.innerHTML =
        `<td class="rank">${i + 1}.</td>` +
        `<td>${escapeHtml(row.name)}</td>` +
        `<td class="pts">${num(row.score)}</td>`;
      table.appendChild(tr);
    });
  }

  /** Chi ha vinto, dalla classifica: "Vince Anna con 113 punti", pareggi compresi. */
  function winnerText(g) {
    const standings = Array.isArray(g.standings) ? g.standings : [];
    if (!standings.length) return "";
    const best = Math.max(...standings.map((s) => Number(s.score) || 0));
    const names = standings.filter((s) => (Number(s.score) || 0) === best).map((s) => String(s.name));
    if (names.length === 1) return t("end.winner", { name: names[0], points: num(best) });
    const list = new Intl.ListFormat(I18N.lang(), { type: "conjunction" }).format(names);
    return t("end.winners", { names: list, points: num(best) });
  }

  // La riga che il motore scrive a fine partita ("Vince Anna (113 punti)"): nel
  // diario la si riscrive dalla classifica, come nella schermata finale.
  const GAME_OVER_LINE = /^Partita finita\. Vince .*\.$/s;

  function renderLog(g, chat) {
    const box = $("log");
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.innerHTML = "";
    const over = g.phase === "game_over" ? winnerText(g) : "";
    g.log.forEach((line) => {
      const div = document.createElement("div");
      div.textContent = over && GAME_OVER_LINE.test(line) ? t("log.game_over", { winner: over }) : tr(line);
      box.appendChild(div);
    });
    const you = app.state ? app.state.you : null;
    (chat || []).forEach((c) => {
      if (c.id && blocked.has(c.id)) return; // chi legge ha scelto di non vederli
      const div = document.createElement("div");
      div.className = "chat-line";
      // Il nome di un altro apre il suo riquadro. Un host vecchio non manda l'id:
      // allora il nome resta solo testo.
      const other = c.id && c.id !== you;
      const who = document.createElement(other ? "button" : "b");
      who.textContent = c.name + ":";
      if (other) {
        who.type = "button";
        who.className = "chat-who";
        who.title = t("player.open", { name: c.name });
        who.onclick = () => openPlayer({ id: c.id, name: c.name });
      }
      const text = document.createElement("span");
      text.textContent = " " + chatText(c);
      div.appendChild(who);
      div.appendChild(text);
      box.appendChild(div);
    });
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  /* --- overlay --- */

  function renderOverlays(state, g) {
    const holding = trickView(g).plays.length > 0;

    // Dichiarazione
    const bidding = myTurnToBid(g);
    $("bidPanel").hidden = !bidding;
    if (bidding) {
      $("bidTitle").textContent = t(g.round.blind ? "bid.title_blind" : "bid.title");
      const declared = g.players.reduce((s, p) => s + (p.bid || 0), 0);
      // A dichiarazioni coperte chi ha gia' parlato ha bid null ma bid_hidden.
      const missing = g.players.filter((p) => p.bid === null && !p.bid_hidden).length - 1;
      const banned = g.forbidden_bid;
      const context = g.round.modifier === "hidden_bids"
        ? t("bid.ctx_hidden", { cards: num(g.round.cards) })
        : t(g.round.blind ? "bid.ctx_blind" : "bid.ctx", { cards: num(g.round.cards), declared: num(declared) });
      $("bidSub").textContent = banned === null || banned === undefined
        ? context + (missing > 0 ? t(missing === 1 ? "bid.missing_one" : "bid.missing", { n: missing }) : "")
        : context + t("bid.banned", { banned: num(banned), cards: num(g.round.cards) });

      // Il numero vietato resta visibile, barrato: sparire e basta confonde.
      const legal = new Set(g.legal_bids);
      if (app.pendingBid !== null && !legal.has(app.pendingBid)) app.pendingBid = null;

      const grid = $("bidGrid");
      grid.innerHTML = "";
      for (let value = 0; value <= g.round.cards; value++) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = value;
        if (legal.has(value)) {
          // Un click sceglie soltanto: a dichiarare ci pensa il secondo passo.
          if (value === app.pendingBid) btn.className = "chosen";
          btn.onclick = () => {
            app.pendingBid = app.pendingBid === value ? null : value;
            render();
          };
        } else {
          btn.disabled = true;
          btn.className = "banned";
          btn.title = t("bid.banned_title", { value, cards: num(g.round.cards) });
        }
        grid.appendChild(btn);
      }
      renderBidConfirm(g);
    } else {
      app.pendingBid = null;
      $("bidConfirm").hidden = true;
    }

    // Il Matto toccato: finche' resta giocabile si sceglie come vale.
    if (app.pendingMatto && !g.legal_cards.includes(app.pendingMatto)) app.pendingMatto = null;
    $("mattoPanel").hidden = !app.pendingMatto;
    // La domanda e' gia' il pannello: la riga "tocca a te" spingerebbe su il panno.
    $("handStatus").hidden = !!app.pendingMatto;

    // Fine round
    const roundOver = g.phase === "round_over" && !holding;
    $("resultOverlay").hidden = !roundOver;
    if (roundOver && g.last_result) {
      const modText = modifierText(g.round.modifier);
      $("resultTitle").textContent = modText
        ? t("res.title_mod", { n: num(g.last_result.round), title: tr(g.round.title), mod: t(modText[0]) })
        : t("res.title", { n: num(g.last_result.round), title: tr(g.round.title) });
      fillResultTable($("resultTable"), g.last_result.rows, g.round.kind === "misere");
      // Partita speciale: perche' i punti di questo round sono diversi dal solito.
      const kind = modifierKind(g.round.modifier);
      const note = kind === "first_last" ? t("res.first_last") + " " : kind === "double" ? t("res.double") + " " : "";
      $("resultHint").textContent = note + t("res.hint");
    }

    // Fine partita. In missione al suo posto c'e' l'esito della campagna.
    const over = g.phase === "game_over" && !app.run;
    $("endOverlay").hidden = !over;
    $("campResultOverlay").hidden = !(app.run && app.run.result);

    if (over) {
      $("endWinner").textContent = winnerText(g);
      const rows = g.standings.map((s) => ({ name: s.name, total: s.score }));
      fillResultTable($("endTable"), rows, false, true);

      // Chi si e' scollegato durante la partita non torna al tavolo: se restano
      // in troppo pochi, rigiocare com'e' non si puo'.
      const staying = g.players.filter((p) => p.is_bot || p.connected !== false).length;
      const canReplay = state.is_host && staying >= state.min_players;
      $("btnRematch").disabled = !canReplay;
      $("btnNewGame").disabled = !state.is_host;
      $("endHint").textContent = !state.is_host
        ? t("end.wait")
        : canReplay
          ? t("end.same")
          : t("end.need", { n: num(state.min_players) });
    }
  }

  /* --- ultima presa --- */

  // Una foto al momento del tocco: se intanto se ne chiude un'altra, il
  // riquadro non cambia sotto gli occhi di chi sta leggendo.
  function openLastTrick(g) {
    if (!g.last_trick) return;
    app.lastTrick = {
      plays: g.last_trick.plays,
      winner: g.last_trick.winner,
      names: g.players.map((p) => p.name),
      me: g.you,
    };
    fillLastTrick();
    $("lastTrickOverlay").hidden = false;
  }

  function closeLastTrick() {
    $("lastTrickOverlay").hidden = true;
    app.lastTrick = null;
  }

  function fillLastTrick() {
    const shot = app.lastTrick;
    if (!shot) return;
    const box = $("lastTrickCards");
    box.innerHTML = "";
    shot.plays.forEach((play) => {
      const won = play.player === shot.winner;
      const figure = document.createElement("figure");
      if (won) figure.className = "winner-seat";
      figure.appendChild(cardEl(play.card, won ? "winning" : "", play.as));
      const caption = document.createElement("figcaption");
      caption.textContent = shot.names[play.player] ?? "?"; // il nome e' di un altro: mai come HTML
      figure.appendChild(caption);
      box.appendChild(figure);
    });
    $("lastTrickWinner").textContent = shot.winner === shot.me
      ? t("last.winner_you")
      : t("last.winner", { name: shot.names[shot.winner] ?? "?" });
  }

  /* --- chat: frasi pronte ed emoji, in una nuvoletta sopra chi parla --- */

  /** La frase nella lingua di chi legge. Senza un id noto (un host vecchio) resta il testo. */
  function chatText(c) {
    if (CHAT_EMOJI.includes(c.say)) return c.say;
    if (CHAT_SAYS.includes(c.say)) return t("say." + c.say);
    return c.text || "";
  }

  /** Solo con un'altra persona al tavolo: ai bot non si scrive. */
  function chatAllowed(state) {
    const people = (state && (state.game ? state.game.players : state.seats)) || [];
    return people.some((p) => p.id !== state.you && !p.is_bot);
  }

  function renderChat(state) {
    const allowed = chatAllowed(state);
    $("btnChat").hidden = !allowed;
    if (!allowed) closeChat();
    // Le nuvolette solo per i messaggi nuovi: entrando, quelli vecchi stanno nel diario.
    if (app.chatRoom !== state.room) {
      app.chatRoom = state.room;
      app.chatSeen = null;
    }
    const chat = state.chat || [];
    const seen = app.chatSeen;
    app.chatSeen = chat.reduce((max, c) => Math.max(max, c.ts || 0), seen ?? 0);
    if (seen === null) return;
    chat.filter((c) => c.ts > seen && c.id && !blocked.has(c.id)).forEach(showBubble);
  }

  function showBubble(c) {
    const pos = app.seatPos[c.id];
    if (!pos) return;
    if (app.bubbles[c.id]) app.bubbles[c.id].remove();
    const el = document.createElement("div");
    // In alto sul tavolo la nuvoletta uscirebbe dal panno: va sotto il posto.
    el.className = "bubble" + (pos.y < 40 ? " below" : "") + (CHAT_EMOJI.includes(c.say) ? " emoji" : "");
    el.style.left = pos.x + "%";
    el.style.top = pos.y + "%";
    const who = document.createElement("span");
    who.className = "sr-only";
    who.textContent = c.name + ": ";
    const text = document.createElement("span");
    text.textContent = chatText(c);
    el.appendChild(who);
    el.appendChild(text);
    $("bubbles").appendChild(el);
    app.bubbles[c.id] = el;
    setTimeout(() => {
      el.remove();
      if (app.bubbles[c.id] === el) delete app.bubbles[c.id];
    }, BUBBLE_MS);
  }

  function openChat() {
    const button = (id, text, cls) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.textContent = text;
      b.onclick = () => sendSay(id);
      return b;
    };
    $("chatEmoji").innerHTML = "";
    CHAT_EMOJI.forEach((e) => $("chatEmoji").appendChild(button(e, e, "ghost say emoji")));
    $("chatSays").innerHTML = "";
    CHAT_SAYS.forEach((id) => $("chatSays").appendChild(button(id, t("say." + id), "ghost say")));
    $("chatOverlay").hidden = false;
  }

  function closeChat() {
    $("chatOverlay").hidden = true;
  }

  /** Manda l'id; il testo serve solo agli host vecchi, che leggono quello. */
  function sendSay(id) {
    closeChat();
    // Una seconda frase entro un secondo la scarta l'host (CHAT_GAP in chat.js).
    send({ type: "chat", say: id, text: CHAT_EMOJI.includes(id) ? id : t("say." + id) });
  }

  /* --- riquadro del giocatore: nascondere, segnalare, escludere --- */

  // Google Play chiede, a chi ha una chat, un modo per bloccare e segnalare chi la
  // usa male. Qui: nascondere i suoi messaggi (solo per te), segnalarlo a chi
  // sviluppa il gioco e, se hai creato il tavolo, escluderlo.
  function openPlayer(target) {
    app.player = target;
    fillPlayer();
    $("playerOverlay").hidden = false;
  }

  function closePlayer() {
    $("playerOverlay").hidden = true;
    app.player = null;
  }

  function fillPlayer() {
    const target = app.player;
    if (!target) return;
    const state = app.state;
    const canExclude = !!(state && state.is_host && target.id !== state.you);
    $("playerDialogName").textContent = target.name;
    $("playerSub").textContent = t(canExclude ? "player.sub_host" : "player.sub");
    $("btnBlock").textContent = t(blocked.has(target.id) ? "player.unblock" : "player.block");
    $("btnExclude").hidden = !canExclude;
  }

  function toggleBlocked() {
    const target = app.player;
    if (!target) return;
    if (blocked.has(target.id)) blocked.delete(target.id);
    else blocked.add(target.id);
    saveBlocked();
    closePlayer();
    if (app.state) render();
  }

  /** Prepara un'email a chi sviluppa il gioco: la scrive e la manda chi segnala. */
  function reportPlayer() {
    const target = app.player;
    if (!target) return;
    const state = app.state || {};
    const said = (state.chat || []).filter((c) => c.id === target.id).slice(-5).map((c) => "- " + chatText(c));
    const room = state.room || "";
    const subject = t("report.subject", { room });
    const body = t("report.body", {
      name: target.name,
      room,
      when: new Date().toISOString(),
      said: said.length ? said.join("\n") : t("report.nothing"),
    });
    closePlayer();
    location.href = `mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  function excludePlayer() {
    const target = app.player;
    if (!target) return;
    // Non si torna indietro: chi viene escluso non rientra a questo tavolo.
    if (!window.confirm(t("player.exclude_confirm", { name: target.name }))) return;
    closePlayer();
    send({ type: "remove_player", player_id: target.id });
  }

  /* Dichiarare non si disfa: prima si sceglie, poi si conferma. */
  function renderBidConfirm(g) {
    const row = $("bidConfirm");
    const chosen = app.pendingBid;
    row.hidden = chosen === null;
    if (chosen === null) return;
    $("bidChosen").innerHTML =
      chosen === 0
        ? th("bid.chosen_zero")
        : th(chosen === 1 ? "bid.chosen_one" : "bid.chosen", { n: num(chosen) });
  }

  function confirmBid() {
    if (app.pendingBid === null) return;
    const value = app.pendingBid;
    app.pendingBid = null;
    $("bidConfirm").hidden = true;
    send({ type: "bid", value });
  }

  function cancelBid() {
    if (app.pendingBid === null) return;
    app.pendingBid = null;
    render();
  }

  function fillResultTable(table, rows, misere, finalOnly = false) {
    table.innerHTML = "";
    const head = document.createElement("tr");
    head.innerHTML = finalOnly
      ? `<th class="eyebrow dim">${th("tbl.player")}</th><th class="eyebrow dim">${th("tbl.points")}</th>`
      : `<th class="eyebrow dim">${th("tbl.player")}</th><th class="eyebrow dim">${misere ? "—" : th("tbl.declared")}</th>` +
        `<th class="eyebrow dim">${th("tbl.tricks")}</th><th class="eyebrow dim">${th("tbl.round")}</th><th class="eyebrow dim">${th("tbl.total")}</th>`;
    table.appendChild(head);

    rows.forEach((row) => {
      const tr = document.createElement("tr");
      if (finalOnly) {
        tr.innerHTML = `<td>${escapeHtml(row.name)}</td><td class="up">${num(row.total)}</td>`;
      } else {
        const cls = row.delta > 0 ? "up" : row.delta < 0 ? "down" : "flat";
        const sign = row.delta > 0 ? "+" : "";
        tr.innerHTML =
          `<td>${escapeHtml(row.name)}</td>` +
          `<td>${row.bid === null || row.bid === undefined ? "—" : num(row.bid)}</td>` +
          `<td>${num(row.tricks)}</td>` +
          `<td class="${cls}">${sign}${num(row.delta)}` +
          // Prima e ultima presa: quanto del round viene dal premio.
          (Number(row.bonus) > 0 ? ` <span class="bonus">★+${num(row.bonus)}</span>` : "") + `</td>` +
          `<td>${num(row.total)}</td>`;
      }
      table.appendChild(tr);
    });
  }

  /* ------------------------------------------------------------- utils -- */

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  let toastTimer = null;
  /** Il messaggio breve in basso: neutro per le conferme, rosso per gli errori (kind "error"). */
  function toast(message, kind) {
    const el = $("toast");
    el.className = kind === "error" ? "toast error" : "toast";
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  function showHomeError(message) {
    if (!$("screenHome").hidden) {
      const el = $("homeError");
      el.textContent = message;
      el.hidden = false;
    }
  }

  /* ------------------------------------------- aggiornamento dell'app -- */

  // Solo nell'app Android: la build include il plugin AppUpdate, che chiede a Play
  // se esiste una versione piu' nuova. Sul sito il plugin non c'e', in un APK
  // installato a mano Play non vede aggiornamenti: in entrambi i casi non si
  // mostra niente.
  const PLAY_UPDATE_AVAILABLE = 2; // updateAvailability
  const UPDATE_DONE = 0;           // esiti di performImmediateUpdate
  const UPDATE_DECLINED = 1;

  async function checkForUpdate() {
    const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AppUpdate;
    if (!plugin) return;
    try {
      const info = await plugin.getAppUpdateInfo();
      // La risposta di Play puo' arrivare a tavolo gia' aperto: niente finestre
      // addosso a chi sta giocando.
      if (info.updateAvailability !== PLAY_UPDATE_AVAILABLE) return;
      if ($("screenHome").hidden || app.wantConnection) return;
      $("btnUpdate").onclick = () => startUpdate(plugin, info);
      $("btnUpdateLater").onclick = () => { $("updateOverlay").hidden = true; };
      $("updateOverlay").hidden = false;
    } catch (err) {
      // Senza Play o senza i servizi Google non c'e' nessuno a cui chiedere.
      console.warn("Dichiaro: controllo aggiornamenti non riuscito", err);
    }
  }

  async function startUpdate(plugin, info) {
    $("updateOverlay").hidden = true;
    try {
      // L'aggiornamento "immediato" e' la schermata di Play: scarica, installa e
      // riavvia l'app. Il risultato arriva solo se l'app non viene riavviata.
      const result = info.immediateUpdateAllowed ? await plugin.performImmediateUpdate() : null;
      if (result && (result.code === UPDATE_DONE || result.code === UPDATE_DECLINED)) return;
    } catch (err) {
      console.warn("Dichiaro: aggiornamento in app non riuscito", err);
    }
    // Play non lo consente o e' fallito: resta la scheda dell'app nello store.
    try {
      await plugin.openAppStore();
    } catch (err) {
      console.warn("Dichiaro: non riesco ad aprire lo store", err);
    }
  }

  /* ----------------------------------------------------------- campagna -- */

  // campaign.js e' un modulo: c'e' solo nel sito statico e nell'app (non col
  // server Python) e arriva dopo questo script, quindi si chiede al momento.
  const camp = () => window.TRANS_CAMPAIGN || null;
  const campaignAvailable = () => !!(camp() && window.TRANS_TRANSPORT);

  /** Il testo nella lingua scelta, da una coppia [italiano, inglese]. */
  const L = (pair) => (Array.isArray(pair) ? pair[I18N.lang() === "en" ? 1 : 0] : "");

  // I nomi dei premi stanno in i18n.js: servono anche a chi non ha la campagna,
  // per leggere i titoli degli altri giocatori.
  const LOOK_NAMES = {
    title: { circolo: "title.circolo", campione: "title.campione", maestro: "title.maestro", leggenda: "title.leggenda" },
    felt: { notte: "felt.notte", bordeaux: "felt.bordeaux", oro: "felt.oro" },
    cards: { quattro: "cards.quattro", antiche: "cards.antiche", figure: "cards.figure", oro: "cards.oro" },
  };

  function lookName(kind, value) {
    const names = LOOK_NAMES[kind];
    return names && typeof value === "string" && Object.hasOwn(names, value) ? t(names[value]) : "";
  }

  function loadProgress() {
    const C = camp();
    return C ? C.parseProgress(store.get("campaign", "")) : null;
  }

  function saveProgress(progress) {
    store.set("campaign", JSON.stringify(progress));
  }

  /** I premi che hai scelto di mostrare, ma solo se li hai davvero sbloccati. */
  function loadLook() {
    const C = camp();
    return C ? C.cleanEquipped(store.get("look", ""), loadProgress()) : {};
  }

  function saveLook(look) {
    store.set("look", JSON.stringify(look));
    applyCards();
  }

  /** Quello che vedono gli altri al tavolo: titolo e tavolo. Lo stile delle carte resta tuo. */
  function visibleLook() {
    const look = loadLook();
    const out = {};
    if (look.title) out.title = look.title;
    if (look.felt) out.felt = look.felt;
    return out;
  }

  function applyCards() {
    const cards = loadLook().cards;
    const root = document.documentElement;
    if (cards) root.dataset.cards = cards;
    else delete root.dataset.cards;
  }

  /** Il tavolo e' di chi lo crea: il colore arriva con lo stato. Fuori dal gioco, quello di sempre. */
  function setFelt(felt) {
    const root = document.documentElement;
    if (typeof felt === "string" && Object.hasOwn(LOOK_NAMES.felt, felt)) root.dataset.felt = felt;
    else delete root.dataset.felt;
  }

  function runMission() {
    const C = camp();
    if (app.run && app.run.daily) return app.run.dailyMission;
    return app.run && C ? C.MISSIONS.find((m) => m.id === app.run.mission) || null : null;
  }

  /** La prossima missione: la prima aperta e non ancora vinta, se no la prima con stelle da prendere. */
  function nextUp(C, progress) {
    const open = C.MISSIONS.filter((m) => C.missionOpen(progress, m.id));
    return open.find((m) => C.missionStars(progress, m.id) === 0)
      || open.find((m) => C.missionStars(progress, m.id) < 3)
      || null;
  }

  /** In home, chi sei: l'iniziale del nome e il titolo che mostri agli altri. */
  function renderProfile() {
    const name = $("playerName").value.trim() || app.name;
    $("profileAvatar").textContent = initialOf(name);
    const title = lookName("title", loadLook().title);
    $("profileTitle").textContent = title;
    $("profileTitle").hidden = !title;
  }

  function renderHomeCampaign() {
    const C = camp();
    renderProfile();
    renderHomeDaily();
    $("campaignPanel").hidden = !campaignAvailable();
    if (!campaignAvailable()) return;
    const progress = loadProgress();
    const stars = C.totalStars(progress);
    const done = C.missionsDone(progress);
    $("campaignMini").textContent = t("camp.stars_of", { stars: num(stars), max: num(C.STAR_TOTAL) });
    $("campaignBarHome").style.width = Math.round((100 * stars) / C.STAR_TOTAL) + "%";
    // Dove eri rimasto: la missione da giocare adesso, e il suo capitolo.
    const next = nextUp(C, progress);
    $("campaignNext").textContent = next
      ? t("camp.mission_n", { n: C.MISSIONS.indexOf(next) + 1, title: L(next.title) })
      : t("camp.all_done");
    const chapter = C.CHAPTERS.findIndex((c) => c.id === (next || C.MISSIONS[C.MISSIONS.length - 1]).chapter);
    $("campaignChapter").textContent = t("camp.chapter_of", { n: chapter + 1, total: C.CHAPTERS.length });
    $("campaignCta").textContent = t(done || stars ? "camp.continue" : "camp.begin");
  }

  function showCampaign() {
    app.view = "campaign";
    showScreen("campaign");
    renderCampaign();
  }

  function showHomeView() {
    app.view = "home";
    app.campChapter = null; // si torna nella campagna dal capitolo della prossima missione
    showScreen("home");
    renderHomeCampaign();
  }

  /** Il sentiero tratteggiato fra le tappe di un capitolo, in percentuale della sua scatola. */
  function trailSvg(points) {
    const stops = [...points, { x: 100, y: points[points.length - 1].y }];
    let prev = { x: 0, y: points[0].y };
    let d = `M 0 ${prev.y}`;
    for (const p of stops) {
      const mid = (prev.x + p.x) / 2;
      d += ` C ${mid} ${prev.y} ${mid} ${p.y} ${p.x} ${p.y}`;
      prev = p;
    }
    return `<svg class="camp-trail" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
  }

  function renderCampaign() {
    const C = camp();
    if (!C) return;
    const progress = loadProgress();
    const stars = C.totalStars(progress);
    $("campSummary").textContent = t("camp.progress", {
      done: num(C.missionsDone(progress)), total: num(C.MISSIONS.length), stars: num(stars), max: num(C.STAR_TOTAL),
    });
    $("campBar").style.width = Math.round((100 * stars) / C.STAR_TOTAL) + "%";
    const chapterTitle = (id) => L((C.CHAPTERS.find((c) => c.id === id) || {}).title);

    // Un capitolo alla volta: si apre su quello della prossima missione, poi resta
    // quello scelto dalle schede dei capitoli.
    const next = nextUp(C, progress);
    if (!C.CHAPTERS.some((c) => c.id === app.campChapter)) {
      app.campChapter = next ? next.chapter : C.CHAPTERS[C.CHAPTERS.length - 1].id;
    }
    $("screenCampaign").dataset.chapter = app.campChapter;

    const box = $("campChapters");
    box.innerHTML = "";
    const tabs = $("campTabs");
    tabs.innerHTML = "";
    C.CHAPTERS.forEach((chapter, ci) => {
      const open = C.chapterOpen(progress, chapter.id);
      const current = chapter.id === app.campChapter;
      const section = document.createElement("section");
      section.className = "camp-chapter" + (open ? "" : " locked");
      section.hidden = !current;

      const head = document.createElement("div");
      head.className = "camp-chapter-head";
      const eyebrow = document.createElement("span");
      eyebrow.className = "eyebrow";
      eyebrow.textContent = t("camp.chapter_of", { n: ci + 1, total: C.CHAPTERS.length });
      head.appendChild(eyebrow);
      const title = document.createElement("h3");
      title.textContent = L(chapter.title);
      head.appendChild(title);
      const story = document.createElement("p");
      story.className = "hint";
      story.textContent = open ? L(chapter.story) : t("camp.locked", { title: L(C.CHAPTERS[ci - 1].title) });
      head.appendChild(story);
      section.appendChild(head);

      // Il sentiero: le missioni una in alto e una in basso, il premio in fondo.
      const missions = C.MISSIONS.filter((m) => m.chapter === chapter.id);
      const points = [];
      for (let i = 0; i <= missions.length; i++) {
        points.push({ x: ((i + 0.5) * 100) / (missions.length + 1), y: i % 2 ? 62 : 30 });
      }
      const path = document.createElement("div");
      path.className = "camp-path";
      path.innerHTML = trailSvg(points);

      missions.forEach((m, i) => {
        const got = C.missionStars(progress, m.id);
        const number = C.MISSIONS.indexOf(m) + 1;
        const state = !open ? "locked" : got ? "done" : m === next ? "now" : "open";
        const card = document.createElement("button");
        card.type = "button";
        card.className = "camp-mission " + state;
        card.disabled = !open;
        card.style.left = points[i].x + "%";
        card.style.top = points[i].y + "%";
        card.title = L(m.goal.text);
        card.setAttribute("aria-label", [
          t("camp.mission_n", { n: number, title: L(m.title) }), L(m.goal.text), t("camp.stars_label", { n: got }),
        ].join(" · "));
        const under = state === "now"
          ? escapeHtml(t("camp.play")) + " ›"
          : state === "locked" ? "" : "★".repeat(got) + "☆".repeat(3 - got);
        card.innerHTML =
          `<span class="disc m-disc">${number}</span>` +
          `<span class="m-stars">${under}</span>` +
          `<span class="m-title">${escapeHtml(L(m.title))}</span>`;
        card.onclick = () => openMission(m.id);
        path.appendChild(card);
      });

      // Il premio si vede da subito: e' quello che fa venire voglia di arrivarci.
      const won = C.REWARDS.filter((r) => r.unlock.chapter === chapter.id);
      const items = won.map((r) => lookName(r.kind, r.value));
      const felt = won.find((r) => r.kind === "felt");
      const cards = won.find((r) => r.kind === "cards");
      const art = felt ? ` data-felt="${escapeHtml(felt.value)}"` : cards ? ` data-cards="${escapeHtml(cards.value)}"` : "";
      const prize = document.createElement("div");
      // Gia' tuo anche se il premio l'avevi vinto con la prima campagna.
      const got = won.length ? won.every((r) => C.rewardUnlocked(progress, r)) : C.chapterDone(progress, chapter.id);
      prize.className = "camp-prize" + (got ? " got" : "");
      prize.style.left = points[missions.length].x + "%";
      prize.style.top = points[missions.length].y + "%";
      prize.title = t("camp.chapter_reward", { items: items.join(", ") });
      prize.innerHTML =
        `<span class="prize-art"${art}><span></span></span>` +
        `<span class="eyebrow">${escapeHtml(t("camp.prize"))}</span>` +
        `<span class="prize-name">${items.map(escapeHtml).join("<br>")}</span>`;
      path.appendChild(prize);
      section.appendChild(path);
      box.appendChild(section);

      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = (current ? "active" : "") + (open ? "" : " locked");
      // Sul telefono in orizzontale le schede stanno nella riga del titolo: li' i
      // capitoli non aperti mostrano solo il numero (il nome intero resta per chi
      // usa un lettore di schermo, e nel titolo sopra il sentiero).
      tab.innerHTML = `<span class="tab-n">${ci + 1}</span><span class="tab-t"> · ${escapeHtml(L(chapter.title))}</span>`;
      tab.setAttribute("aria-label", t("camp.chapter", { n: ci + 1, title: L(chapter.title) }));
      tab.title = L(chapter.title);
      tab.setAttribute("aria-pressed", String(current));
      tab.onclick = () => {
        app.campChapter = chapter.id;
        renderCampaign();
      };
      tabs.appendChild(tab);
    });

    const rewards = $("campRewards");
    rewards.innerHTML = "";
    C.REWARDS.forEach((reward) => {
      const got = C.rewardUnlocked(progress, reward);
      const li = document.createElement("li");
      li.className = got ? "got" : "";
      // Per l'anteprima accanto al nome: il panno, la carta o il nastrino del titolo.
      li.dataset.kind = reward.kind;
      li.dataset.value = reward.value;
      if (reward.kind === "felt") li.dataset.felt = reward.value;
      const need = reward.unlock.chapter
        ? t("camp.need_chapter", { title: chapterTitle(reward.unlock.chapter) })
        : t("camp.need_stars", { n: reward.unlock.stars });
      li.textContent = `${got ? "✓" : "🔒"} ${lookName(reward.kind, reward.value)} — ${need}`;
      rewards.appendChild(li);
    });
  }

  // Per provare la campagna senza giocarla tutta: sette tocchi sul titolo
  // "Campagna" e, dopo una conferma, tutto risulta fatto (o, se lo e' gia', si
  // riparte da zero). Nascosto ma senza segreti: i progressi stanno solo su questo
  // dispositivo, e chi sa usare la console del browser poteva gia' cambiarli.
  const SECRET_TAPS = 7;
  const SECRET_WINDOW_MS = 4000;
  let secretTaps = [];

  function secretTap() {
    const C = camp();
    if (!C) return;
    const now = Date.now();
    secretTaps = secretTaps.filter((at) => now - at < SECRET_WINDOW_MS);
    secretTaps.push(now);
    if (secretTaps.length < SECRET_TAPS) return;
    secretTaps = [];
    const progress = loadProgress();
    const everything = C.totalStars(progress) === C.STAR_TOTAL;
    if (!window.confirm(t(everything ? "camp.reset_confirm" : "camp.unlock_confirm"))) return;
    if (everything) {
      saveProgress(C.emptyProgress());
      saveLook({});
    } else {
      saveProgress(C.completeProgress());
    }
    renderCampaign();
    renderHomeCampaign();
  }

  let pendingMission = null;

  function fillGoals(list, items) {
    list.innerHTML = "";
    for (const [text, done] of items) {
      const li = document.createElement("li");
      li.className = done ? "done" : "";
      li.textContent = (done ? "★ " : "☆ ") + L(text);
      list.appendChild(li);
    }
  }

  /** Prima di partire: la storia, chi c'e' al tavolo, l'obiettivo e le stelle bonus. */
  function openMission(id) {
    const C = camp();
    const mission = C && C.MISSIONS.find((m) => m.id === id);
    if (!mission) return;
    const progress = loadProgress();
    if (!C.missionOpen(progress, id)) return;
    pendingMission = id;
    const saved = progress.missions[id];
    const rounds = mission.schedule ? mission.schedule.length : mission.mode === "long" ? 20 : 10;
    const chapter = C.CHAPTERS.findIndex((c) => c.id === mission.chapter);
    $("missionNumber").textContent = String(C.MISSIONS.indexOf(mission) + 1);
    $("missionChapter").textContent = t("camp.chapter", { n: chapter + 1, title: L(C.CHAPTERS[chapter].title) });
    $("missionTitle").textContent = L(mission.title);
    $("missionStory").textContent = L(mission.story);
    $("missionMeta").textContent =
      t("camp.format", { rounds, players: mission.opponents.length + 1 }) + " · " +
      t("camp.opponents", { names: mission.opponents.map(([name, level]) => `${name} (${levelLabel(level)})`).join(", ") });
    const notes = missionNotes(mission);
    const list = $("missionNotes");
    list.innerHTML = "";
    for (const note of notes) {
      const li = document.createElement("li");
      li.textContent = note;
      list.appendChild(li);
    }
    list.hidden = notes.length === 0;
    fillGoals($("missionGoal"), [[mission.goal.text, !!(saved && saved.done)]]);
    fillGoals($("missionStars"), mission.stars.map((star, i) => [star.text, !!(saved && saved.stars[i])]));
    $("missionOverlay").hidden = false;
  }

  /** Quello che cambia al tavolo: carte del compito, carte speciali, modificatori, mani preparate. */
  function missionNotes(mission) {
    const notes = [];
    const mine = Array.isArray(mission.mine) ? mission.mine : [];
    const marked = Array.isArray(mission.marked) ? mission.marked : [];
    const names = (codes) => codes.map((code) => {
      const { rank, suit } = parseCode(code);
      return cardName(rank, suit);
    }).join(", ");
    const task = marked.filter((code) => mine.includes(code));
    if (task.length) notes.push(t(task.length > 1 ? "camp.note_task_many" : "camp.note_task_one", { cards: names(task) }));
    const shown = marked.filter((code) => !mine.includes(code));
    if (shown.length) notes.push(t(shown.length > 1 ? "camp.note_marked_many" : "camp.note_marked_one", { cards: names(shown) }));
    for (const code of mine) {
      const kind = specialOf(code);
      if (kind) notes.push(t("camp.note_special", { card: t(SPECIAL_TEXT[kind][0]), desc: t(SPECIAL_TEXT[kind][1]) }));
    }
    const inDeck = Object.keys(mission.specials || {})
      .filter((kind) => Object.hasOwn(SPECIAL_TEXT, kind) && !mine.some((code) => specialOf(code) === kind));
    if (inDeck.length) notes.push(t("camp.note_specials", { cards: inDeck.map((kind) => t(SPECIAL_TEXT[kind][0])).join(", ") }));
    const mods = [...new Set((mission.modifiers || []).filter((id) => modifierText(id)))];
    if (mods.length) {
      notes.push(t("camp.note_mods", {
        mods: mods.map((id) => {
          const name = t(modifierText(id)[0]);
          const suit = modifierKind(id) === "trump" ? SUIT_KEYS[id.slice(6)] : null;
          return suit ? `${name} (${t(suit)})` : name;
        }).join(", "),
      }));
    }
    if (mission.puzzle) notes.push(t("camp.note_puzzle"));
    return notes;
  }

  function closeMission() {
    $("missionOverlay").hidden = true;
    pendingMission = null;
  }

  /** La missione si gioca nella pagina, contro i bot: niente rete, niente codice da passare. */
  function startMission(id) {
    if (!campaignAvailable()) return;
    $("missionOverlay").hidden = true;
    $("campResultOverlay").hidden = true;
    pendingMission = null;
    closeGoals();
    if (app.link) app.link.close();
    app.run = { mission: id, result: null, live: null };
    app.state = null;
    app.wantConnection = false;
    const name = homeName() || app.name || t("camp.you");
    app.offline = false;
    app.link = window.TRANS_TRANSPORT.create({
      mission: id,
      onOpen: () => send({ type: "join", room: null, name, player_id: null, secret: null, look: visibleLook() }),
      onMessage: handleMessage,
      onClose: (reason) => {
        if (!reason || !reason.fatal) return;
        toast(reason.message ? tr(reason.message) : t("conn.closed"), "error");
        leaveMission();
      },
    });
  }

  /** A ogni round il tavolo della missione dice come stanno andando obiettivo e stelle. */
  function missionProgress(msg) {
    app.run.live = {
      rounds: Number.isInteger(msg.rounds) ? msg.rounds : 0,
      goal: msg.goal === true,
      stars: Array.isArray(msg.stars) ? msg.stars.map((s) => s === true) : [],
    };
    if (!$("goalsOverlay").hidden) fillGoalsLive();
  }

  function openGoals() {
    if (!runMission()) return;
    fillGoalsLive();
    $("goalsOverlay").hidden = false;
  }

  function closeGoals() {
    $("goalsOverlay").hidden = true;
  }

  /** Obiettivo e stelle, segnati se finora riescono; prima della fine del primo round, nessuno. */
  function fillGoalsLive() {
    const C = camp();
    const mission = runMission();
    if (!mission) return;
    const live = app.run.live || { rounds: 0, goal: false, stars: [] };
    if (app.run.daily) {
      $("goalsChapter").textContent = t("daily.eyebrow", { date: dayName(app.run.daily.date) });
    } else {
      const chapter = C.CHAPTERS.findIndex((c) => c.id === mission.chapter);
      $("goalsChapter").textContent = t("camp.chapter", { n: chapter + 1, title: L(C.CHAPTERS[chapter].title) });
    }
    $("goalsTitle").textContent = L(mission.title);
    fillGoals($("goalsGoal"), [[mission.goal.text, live.goal]]);
    fillGoals($("goalsStars"), mission.stars.map((star, i) => [star.text, !!live.stars[i]]));
    $("goalsNote").textContent = t(live.rounds > 0 ? "camp.goals_now" : "camp.goals_wait");
  }

  /** L'esito arriva dal tavolo della missione: si salva subito, poi si mostra. */
  function missionResult(msg) {
    const C = camp();
    const evaluation = { goal: msg.goal === true, stars: Array.isArray(msg.stars) ? msg.stars.map((s) => s === true) : [] };
    const { progress, unlocked } = C.recordResult(loadProgress(), msg.mission, evaluation, Number(msg.score));
    saveProgress(progress);
    app.campChapter = null; // tornando alla campagna, il capitolo della prossima missione
    app.run.result = { ...msg, ...evaluation, unlocked };
    fillMissionResult();
    if (app.state) render();
  }

  function fillMissionResult() {
    const C = camp();
    const mission = runMission();
    const result = app.run && app.run.result;
    if (!mission || !result) return;
    const day = app.run.daily ? app.run.daily.date : null;
    $("campResultTitle").textContent = t(day ? (result.goal ? "daily.won" : "daily.lost") : result.goal ? "camp.won" : "camp.lost");
    $("campResultTitle").classList.toggle("won", !!result.goal);
    $("campResultWhere").textContent = day
      ? t("daily.eyebrow", { date: dayName(day) })
      : t("camp.mission_n", { n: C.MISSIONS.indexOf(mission) + 1, title: L(mission.title) });

    // Tre stelle, ognuna con la sua frase: l'obiettivo e le due bonus. Quelle
    // prese si accendono una dopo l'altra, quelle mancate arrivano spente.
    const items = [[mission.goal.text, result.goal], ...mission.stars.map((star, i) => [star.text, !!result.stars[i]])];
    const stars = $("campResultStars");
    stars.innerHTML = "";
    items.forEach(([text, done], i) => {
      const li = document.createElement("li");
      li.className = (done ? "lit " : "") + "s" + (i + 1);
      li.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z"/></svg>';
      const label = document.createElement("span");
      label.textContent = L(text);
      const state = document.createElement("span");
      state.className = "sr-only";
      state.textContent = " (" + t(done ? "camp.star_got" : "camp.star_missed") + ")";
      label.appendChild(state);
      li.appendChild(label);
      stars.appendChild(li);
    });
    stars.setAttribute("aria-label", t("camp.stars_label", { n: items.filter(([, done]) => done).length }));

    // La classifica della partita appena finita, con te in evidenza.
    const g = app.state && app.state.game;
    const rank = $("campResultRank");
    rank.innerHTML = "";
    const mine = g && g.players[g.you] ? g.players[g.you].id : null;
    ((g && g.standings) || []).forEach((row, i) => {
      const li = document.createElement("li");
      if (row.id === mine) li.className = "me";
      li.innerHTML = `<span>${i + 1}. ${escapeHtml(row.name)}</span><b>${num(row.score)}</b>`;
      rank.appendChild(li);
    });
    rank.hidden = !rank.children.length;

    // Il premio: in campagna quello appena sbloccato, nella sfida il distintivo.
    const unlocked = (result.unlocked || []).filter((r) => lookName(r.kind, r.value));
    const month = day ? day.slice(0, 7) : null;
    const badge = day && result.badge ? badgeName(result.badge, month) : "";
    const prize = day ? !!badge : unlocked.length > 0;
    $("campResultPrize").hidden = !prize;
    $("campResultSheet").classList.toggle("has-prize", prize);
    $("campResultArt").innerHTML = !prize ? ""
      : (day ? `<span class="won-art won-medal">${medalSvg(result.badge, month, badge).replace(/(id="|#)m(?=[A-Z])/g, "$1w")}</span>` : prizeArt(showcase(unlocked))) +
        '<span class="won-spark s1" aria-hidden="true">✦</span><span class="won-spark s2" aria-hidden="true">✦</span>' +
        '<span class="won-spark s3" aria-hidden="true">✦</span>';
    $("campResultKicker").textContent = t(day ? "daily.badge_kicker" : "camp.unlocked_kicker");
    $("campResultUnlocked").textContent = day ? badge : unlocked.map((r) => lookName(r.kind, r.value)).join(", ");

    // Al massimo un pulsante d'oro, quello da toccare adesso: vinta, la prossima
    // missione (dopo il gran finale nessuno); persa, «Riprova» (la prossima, se
    // e' aperta, resta li' accanto); nella sfida del giorno «Condividi».
    const next = !day && !!C.nextMission(loadProgress(), mission.id);
    $("btnCampNext").hidden = !next;
    $("btnCampNext").className = next && result.goal ? "primary" : "ghost";
    $("btnCampShare").hidden = !day;
    $("btnCampRetry").className = result.goal || day ? "ghost" : "primary";
    $("btnCampBack").hidden = !!day;
    $("btnDailyBack").hidden = !day;
  }

  /** Fra piu' premi insieme si mostra il piu' bello da vedere: il panno, poi le carte, poi il titolo. */
  function showcase(items) {
    return items.find((r) => r.kind === "felt") || items.find((r) => r.kind === "cards") || items[0];
  }

  /** L'anteprima del premio: il panno, due carte di quello stile o il nastrino del titolo. */
  function prizeArt(item) {
    const value = escapeHtml(item.value);
    if (item.kind === "felt") return `<span class="won-art won-felt" data-felt="${value}"><span></span></span>`;
    if (item.kind === "cards") {
      // Col mazzo delle figure il re e' quello disegnato.
      const king = item.value === "figure" ? figureSvg("K", "C") : "";
      return `<span class="won-art won-cards" data-style="${value}">` +
        `<span class="won-card" data-suit="C">${king}K<i>♣\uFE0E</i></span><span class="won-card red" data-suit="H">A<i>♥\uFE0E</i></span></span>`;
    }
    return `<span class="won-art won-title">${escapeHtml(lookName(item.kind, item.value))}</span>`;
  }

  /** «Ho un codice»: al posto dei due pulsanti, il campo del codice ed «Entra». */
  function showJoin(on, focus = true) {
    $("friendsActions").hidden = on;
    $("joinRow").hidden = !on;
    if (focus) $(on ? "codeJoin" : "btnHaveCode").focus();
  }

  /** Il nome scritto in home, una volta sola per tutte le modalita'. */
  function homeName() {
    const name = $("playerName").value.trim();
    if (name && name !== app.name) {
      app.name = name;
      store.set("name", name);
    }
    return name;
  }

  /**
   * "Partita contro i bot": un tavolo nella pagina (localTable), senza rete ne'
   * servizi esterni. Si passa dalla lobby per scegliere bot e durata. Col server
   * Python il tavolo nella pagina non c'e': allora e' un tavolo normale del server.
   *
   * La "Partita speciale" e' lo stesso tavolo, con carte speciali e modificatori
   * scelti in lobby (si riparte dalle scelte dell'ultima volta).
   */
  function startOffline(special = false) {
    const name = homeName() || app.name || t("camp.you");
    if (!window.TRANS_TRANSPORT) return connect("", name);
    if (app.link) app.link.close();
    app.run = null;
    app.offline = true;
    app.state = null;
    app.wantConnection = false;
    app.link = window.TRANS_TRANSPORT.create({
      local: true,
      ...(special ? { special: savedSpecial() } : {}),
      onOpen: () => send({ type: "join", room: null, name, player_id: null, secret: null, look: visibleLook() }),
      onMessage: handleMessage,
      onClose: () => {},
    });
  }

  /** "Esci" o "Campagna" durante una missione: si torna alla campagna (o alla sfida del giorno), non alla home. */
  function leaveMission() {
    const day = app.run && app.run.daily ? app.run.daily.date : null;
    if (app.link) app.link.close();
    app.link = null;
    app.run = null;
    app.state = null;
    $("campResultOverlay").hidden = true;
    closeGoals();
    if (day) showDaily(day);
    else showCampaign();
  }

  function openStyle() {
    fillStyle();
    $("styleOverlay").hidden = false;
  }

  /** Per ogni tipo di premio: quello di sempre e quelli sbloccati, gia' scelti in evidenza. */
  function fillStyle() {
    const C = camp();
    if (!C) return;
    const can = C.equippable(loadProgress());
    const look = loadLook();
    const boxes = { title: "styleTitle", felt: "styleFelt", cards: "styleCards" };
    for (const kind of ["title", "felt", "cards"]) {
      const box = $(boxes[kind]);
      box.innerHTML = "";
      for (const value of [null, ...can[kind]]) {
        const btn = document.createElement("button");
        btn.type = "button";
        const chosen = (look[kind] || null) === value;
        btn.className = "ghost" + (chosen ? " active" : "");
        btn.textContent = value ? lookName(kind, value) : t(kind === "title" ? "camp.none" : "camp.classic");
        btn.setAttribute("aria-pressed", String(chosen));
        // Il campione disegnato nel pulsante: il panno o la carta di quello stile.
        if (value) btn.dataset.value = value;
        if (kind === "felt" && value) btn.dataset.felt = value;
        btn.onclick = () => {
          const next = { ...loadLook() };
          if (value) next[kind] = value;
          else delete next[kind];
          saveLook(next);
          fillStyle();
          renderProfile();
        };
        box.appendChild(btn);
      }
    }

    // L'anteprima: il tuo tavolo, le tue carte e la targhetta che vedono gli altri.
    const preview = $("stylePreview");
    if (look.felt) preview.dataset.felt = look.felt;
    else delete preview.dataset.felt;
    const name = $("playerName").value.trim() || app.name || t("camp.you");
    $("previewAvatar").textContent = initialOf(name);
    $("previewName").textContent = name;
    $("previewTitle").textContent = lookName("title", look.title);
  }

  /* ---------------------------------------------------- sfida del giorno -- */

  // daily.js e' un modulo, come la campagna: c'e' solo nel sito statico e nell'app.
  const daily = () => window.TRANS_DAILY || null;
  // Chiavi scritte per intero, come SUIT_KEYS: il test delle lingue le trova.
  const TIER_KEYS = { bronzo: "daily.tier_bronzo", argento: "daily.tier_argento", oro: "daily.tier_oro", platino: "daily.tier_platino" };
  const NEXT_KEYS = { bronzo: "daily.next_bronzo", argento: "daily.next_argento", oro: "daily.next_oro", platino: "daily.next_platino" };
  const DAILY_LEVELS = { normale: "daily.level_normale", esperto: "daily.level_esperto" };
  const RULE_KEYS = {
    double: "daily.rule_double", no_hook: "daily.rule_no_hook", first_last: "daily.rule_first_last", hidden_bids: "daily.rule_hidden_bids",
  };
  const dailyAvailable = () => !!(daily() && window.TRANS_TRANSPORT);

  function loadDaily() {
    const D = daily();
    return D ? D.parseDaily(store.get("daily", "")) : null;
  }

  function saveDaily(progress) {
    store.set("daily", JSON.stringify(progress));
  }

  /** Le sfide gia' preparate nel mese: si tengono per non rifare i conti. */
  function savedChallenges() {
    try {
      const data = JSON.parse(store.get("challenges", "{}"));
      return data && typeof data === "object" && !Array.isArray(data) ? data : {};
    } catch {
      return {};
    }
  }

  // Le sfide preparate in questa sessione: se il salvataggio non riesce (memoria
  // piena, navigazione privata) non si rifanno i conti a ogni apertura.
  const readyChallenges = new Map();

  function cachedChallenge(date) {
    const D = daily();
    if (readyChallenges.has(date)) return readyChallenges.get(date);
    const saved = savedChallenges();
    return D && Object.hasOwn(saved, date) ? D.parseChallenge(saved[date], date) : null;
  }

  function saveChallenge(spec) {
    // Restano solo quelle del mese in corso: gli altri giorni non si giocano piu'.
    const month = daily().dateKey().slice(0, 7);
    const kept = Object.fromEntries(Object.entries(savedChallenges()).filter(([date]) => date.slice(0, 7) === month));
    kept[spec.date] = spec;
    store.set("challenges", JSON.stringify(kept));
  }

  // Una preparazione alla volta per giorno: riaprire la schermata non rifa' i conti.
  const preparing = new Map();

  /**
   * La sfida di un giorno: dal salvataggio, o preparata in sottofondo. Con
   * mainThread false (all'avvio) solo in un worker: se il worker non c'e', null,
   * e si prepara aprendo la schermata.
   */
  function prepareChallenge(date, mainThread = true) {
    const cached = cachedChallenge(date);
    if (cached) return Promise.resolve(cached);
    let job = preparing.get(date);
    if (!job) {
      job = daily().computeChallenge(date, { mainThread }).then((spec) => {
        preparing.delete(date);
        if (spec) {
          readyChallenges.set(date, spec);
          saveChallenge(spec);
        }
        return spec;
      }, (err) => {
        preparing.delete(date);
        throw err;
      });
      preparing.set(date, job);
    }
    return mainThread ? job.then((spec) => spec || prepareChallenge(date, true)) : job;
  }

  /** Giorno, mese e giorno della settimana nella lingua scelta. */
  function dateParts(date) {
    const [year, month, day] = date.split("-").map(Number);
    const when = new Date(Date.UTC(year, month - 1, day));
    const format = (options) => new Intl.DateTimeFormat(I18N.lang(), { timeZone: "UTC", ...options }).format(when);
    return {
      year,
      day,
      month: format({ month: "long" }),
      monthShort: format({ month: "short" }).replace(".", ""),
      weekday: format({ weekday: "long" }),
    };
  }

  const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

  /** "8 dicembre", "December 8". */
  function dayName(date) {
    const p = dateParts(date);
    return I18N.lang() === "en" ? `${p.month} ${p.day}` : `${p.day} ${p.month}`;
  }

  /** "Bronzo di dicembre", "December Bronze". */
  function badgeName(tier, month) {
    return t("daily.badge_of", { tier: t(TIER_KEYS[tier]), month: dateParts(`${month}-01`).month });
  }

  /** Come va il mese, in una riga: "Dicembre: 3 di 7 per il bronzo". */
  function monthLine(status) {
    const month = capital(dateParts(`${status.month}-01`).month);
    if (!status.next) return t("daily.all_done", { month });
    return t(NEXT_KEYS[status.next.tier], { month, have: num(status.next.have), need: num(status.next.need) });
  }

  /** In home: il foglietto con la data, "Nuova" finche' oggi non hai giocato, e come va il mese. */
  function renderHomeDaily() {
    const D = daily();
    const on = dailyAvailable();
    $("dailyPanel").hidden = !on;
    // Con la sfida i riquadri di "Da solo" sono quattro, due per riga.
    $("soloPanel").classList.toggle("quad", on);
    $("soloPanel").classList.toggle("trio", !!window.TRANS_TRANSPORT && !on);
    if (!on) return;
    const today = D.dateKey();
    const progress = loadDaily();
    const parts = dateParts(today);
    $("dailySlipMonth").textContent = parts.monthShort;
    $("dailySlipDay").textContent = String(parts.day);
    $("dailyNew").hidden = !!progress.days[today];
    $("dailyMini").textContent = monthLine(D.monthStatus(progress, today.slice(0, 7)));
  }

  function showDaily(date = null) {
    if (!dailyAvailable()) return;
    app.view = "daily";
    app.dailyDay = date;
    showScreen("daily");
    renderDaily();
  }

  /** Il biglietto del giorno scelto, il mese, il distintivo da prendere e il risultato da condividere. */
  function renderDaily() {
    const D = daily();
    if (!D) return;
    const today = D.dateKey();
    // A mezzanotte, o tornando un altro giorno, il giorno scelto puo' non valere piu'.
    if (!app.dailyDay || !D.playable(app.dailyDay, today)) app.dailyDay = today;
    const date = app.dailyDay;
    const progress = loadDaily();
    renderTicket(date, progress);
    renderMonth(today, date, progress);
    const status = D.monthStatus(progress, today.slice(0, 7));
    $("dailyNext").textContent = monthLine(status);
    $("dailyBar").style.width = status.next ? Math.round((100 * Math.min(status.next.have, status.next.need)) / status.next.need) + "%" : "100%";
    $("dailyMedal").className = "disc mini-medal " + (status.next ? status.next.tier : "platino");
    const best = progress.days[date] && progress.days[date].best;
    $("dailyShare").hidden = !best;
    if (best) {
      $("dailyShareLabel").textContent = t("daily.share_label", { date: date === today ? t("daily.today") : dayName(date) });
      $("dailyShareText").textContent = D.shareText(date, best, I18N.lang());
    }
  }

  // Le etichette dei round speciali come le scrive il motore: le traduce I18N.engine.
  const ROUND_LABELS = { blind: "BUIO", no_trump: "NO BRISCOLA", misere: "A PERDERE" };

  /** Quello che cambia al tavolo quel giorno: la regola, il round speciale, la carta col sigillo. */
  function dailyNotes(spec, mission) {
    const notes = [];
    if (spec.rule) {
      const kind = modifierKind(spec.rule);
      if (kind === "trump") {
        notes.push(t("daily.rule", { rule: t("daily.rule_trump", { suit: t(SUIT_KEYS[spec.rule.slice(6)]) }) }));
      } else {
        notes.push(`${t("daily.rule", { rule: t(RULE_KEYS[kind]) })} (${t(modifierText(spec.rule)[1])})`);
      }
    }
    spec.schedule.forEach(([, kind], i) => {
      if (ROUND_LABELS[kind]) notes.push(t("daily.special_round", { n: i + 1, kind: tr(ROUND_LABELS[kind]) }));
    });
    return [...notes, ...missionNotes(mission)];
  }

  function renderTicket(date, progress) {
    const D = daily();
    const parts = dateParts(date);
    $("ticketWeekday").textContent = parts.weekday;
    $("ticketDay").textContent = String(parts.day);
    $("ticketMonth").textContent = parts.month;
    const spec = cachedChallenge(date);
    $("ticketWait").hidden = !!spec;
    $("ticketGoals").hidden = !spec;
    $("btnDailyPlay").disabled = !spec;
    if (!spec) {
      // Si prepara (in un worker, se c'e'): intanto il biglietto dice che arriva.
      $("ticketTitle").textContent = "";
      $("ticketMeta").textContent = "";
      $("ticketWait").textContent = t("daily.wait");
      prepareChallenge(date).then(
        () => { if (!$("screenDaily").hidden && app.dailyDay === date) renderDaily(); },
        () => { if (app.dailyDay === date) $("ticketWait").textContent = t("daily.failed"); },
      );
      return;
    }
    const mission = D.dailyMission(spec);
    const saved = progress.days[date];
    $("ticketTitle").textContent = L(mission.title);
    $("ticketMeta").textContent = t("daily.meta", {
      rounds: num(spec.schedule.length), count: num(spec.opponents.length), level: t(DAILY_LEVELS[spec.opponents[0][1]]),
    });
    fillGoals($("ticketGoal"), [[mission.goal.text, !!(saved && saved.done)]]);
    fillGoals($("ticketStars"), mission.stars.map((star, i) => [star.text, !!(saved && saved.stars[i])]));
    const notes = dailyNotes(spec, mission);
    const list = $("ticketNotes");
    list.innerHTML = "";
    for (const note of notes) {
      const li = document.createElement("li");
      li.textContent = note;
      list.appendChild(li);
    }
    list.hidden = notes.length === 0;
    $("btnDailyPlay").textContent = t(saved ? "daily.retry" : "daily.play");
  }

  /** Il calendario del mese: i giorni giocati con le stelle, oggi in evidenza, i giorni dopo spenti. */
  function renderMonth(today, selected, progress) {
    const D = daily();
    const month = today.slice(0, 7);
    const parts = dateParts(today);
    $("monthTitle").textContent = `${capital(parts.month)} ${parts.year}`;
    const week = $("monthWeek");
    week.innerHTML = "";
    for (const letter of t("daily.week").split(" ")) {
      const span = document.createElement("span");
      span.textContent = letter;
      week.appendChild(span);
    }
    const grid = $("monthGrid");
    grid.innerHTML = "";
    const [year, m] = month.split("-").map(Number);
    const offset = (new Date(Date.UTC(year, m - 1, 1)).getUTCDay() + 6) % 7; // da lunedi'
    for (let i = 0; i < offset; i++) grid.appendChild(document.createElement("span"));
    for (const date of D.monthDays(month)) {
      const btn = document.createElement("button");
      btn.type = "button";
      const saved = progress.days[date];
      const stars = D.dayStars(progress, date);
      const later = date > today;
      btn.className = "day" + (saved ? " played" : "") + (date === today ? " today" : "") + (date === selected ? " selected" : "");
      btn.disabled = later;
      const n = document.createElement("span");
      n.className = "day-n";
      n.textContent = String(Number(date.slice(8)));
      const marks = document.createElement("span");
      marks.className = "day-stars";
      marks.textContent = saved ? "★".repeat(stars) + "☆".repeat(3 - stars) : "";
      btn.append(n, marks);
      btn.setAttribute("aria-label", `${dayName(date)}, ${saved ? t("camp.stars_label", { n: stars }) : t(later ? "daily.not_yet" : "daily.not_played")}`);
      btn.setAttribute("aria-pressed", String(date === selected));
      btn.onclick = () => {
        app.dailyDay = date;
        renderDaily();
      };
      grid.appendChild(btn);
    }
  }

  /** La sfida si gioca nella pagina, come le missioni: stesse carte e stessi bot a ogni tentativo. */
  function startDaily(date) {
    const D = daily();
    if (!dailyAvailable() || !D.playable(date, D.dateKey())) return false;
    const spec = cachedChallenge(date);
    if (!spec) return false;
    $("campResultOverlay").hidden = true;
    closeBadges();
    closeGoals();
    if (app.link) app.link.close();
    const mission = D.dailyMission(spec);
    app.run = { mission: mission.id, daily: spec, dailyMission: mission, result: null, live: null };
    app.state = null;
    app.wantConnection = false;
    app.offline = false;
    const name = homeName() || app.name || t("camp.you");
    app.link = window.TRANS_TRANSPORT.create({
      daily: spec,
      onOpen: () => send({ type: "join", room: null, name, player_id: null, secret: null, look: visibleLook() }),
      onMessage: handleMessage,
      onClose: (reason) => {
        if (!reason || !reason.fatal) return;
        toast(reason.message ? tr(reason.message) : t("conn.closed"), "error");
        leaveMission();
      },
    });
    return true;
  }

  /** L'esito della sfida: si salva subito (stelle, partita migliore, distintivo), poi si mostra. */
  function dailyResult(msg) {
    const D = daily();
    const evaluation = { goal: msg.goal === true, stars: Array.isArray(msg.stars) ? msg.stars.map((s) => s === true) : [] };
    const squares = Array.isArray(msg.squares) ? msg.squares.map((s) => s === true) : [];
    const { progress, badge } = D.recordDaily(loadDaily(), app.run.daily.date, evaluation, squares, Number(msg.score), D.dateKey());
    saveDaily(progress);
    app.run.result = { ...msg, ...evaluation, badge };
    fillMissionResult();
    if (app.state) render();
  }

  /** Il risultato da condividere: col menu del telefono dove il browser lo permette, se no si copia. */
  async function shareDay(date) {
    const D = daily();
    const saved = D && loadDaily().days[date];
    if (!saved || !saved.best) return;
    const text = D.shareText(date, saved.best, I18N.lang());
    if (navigator.share) {
      try {
        await navigator.share({ text });
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return; // chiuso senza scegliere: va bene cosi'
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast(t("daily.copied"));
    } catch {
      prompt(t("daily.copy_prompt"), text);
    }
  }

  /* --- la bacheca dei distintivi --- */

  // I colori di ogni distintivo (nastro, metallo, campo, inchiostro, luce, perline,
  // foglie), dalla direzione artistica della Fase 1. Il nastro riprende i panni.
  const MEDALS = {
    bronzo: { rb: "#7a2434", rs: "#c4912b", rc: "#e8c462", metal: ["#5a3418", "#c98a4b", "#8a5426", "#f0b27a", "#7a4520", "#d69a5c", "#5a3418"],
      field: ["#d79a5f", "#8a5426"], ink: "#4a2a12", hl: "#ffd9ae", bead: "#f3c08b", leaf: "#b77a40", iri: 0 },
    argento: { rb: "#1f3f70", rs: "#dfe3ea", rc: "#9fb0c8", metal: ["#5d6570", "#e6e9ee", "#9aa3ad", "#ffffff", "#8a939e", "#d5dae0", "#5d6570"],
      field: ["#f2f4f7", "#9aa3ad"], ink: "#3e4650", hl: "#ffffff", bead: "#ffffff", leaf: "#b8c0c9", iri: 0 },
    oro: { rb: "#1f7351", rs: "#e8c462", rc: "#0d3a2a", metal: ["#9a6a15", "#f2d67a", "#c4912b", "#fff2ad", "#b78722", "#f5da83", "#a5741a"],
      field: ["#fbe7a1", "#c4912b"], ink: "#5e3d05", hl: "#fff6cf", bead: "#fff2ad", leaf: "#d9b04f", iri: 0 },
    platino: { rb: "#15151a", rs: "#dfe7f1", rc: "#e8c462", metal: ["#5e6a78", "#dfe7f1", "#a7b4c4", "#ffffff", "#c7d3e3", "#eef3fa", "#8592a3"],
      field: ["#f7faff", "#b4c0cf"], ink: "#3d4656", hl: "#ffffff", bead: "#ffffff", leaf: "#c9d4e2", iri: 1 },
  };

  // Il motivo di ogni mese, da gennaio: tratto e puntini (su 24x24).
  const MONTH_MOTIFS = [
    ["M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5", ""],
    ["M3 9c3-2 6-2 9 0 3-2 6-2 9 0 0 4-2 7-5 7-2 0-3-1.5-4-3-1 1.5-2 3-4 3-3 0-5-3-5-7zM7 11.5h2.5M14.5 11.5H17", ""],
    ["M5 20C9 15 13 11 19 5M12 12l-3-1M15 9l1 3", "M8 11h.01M10 14h.01M13 10h.01M16 7h.01M17 12h.01M12 16h.01"],
    ["M2 7c5 0 8 3 10 6 2-3 5-6 10-6-4 2-6 5-7 9l-3-2-3 2c-1-4-3-7-7-9z", ""],
    ["M12 21v-7M12 14c-3 0-5-2-5-5 0-2 2-4 5-4s5 2 5 4c0 3-2 5-5 5zM12 5c-1 2-1 4 0 5 1-1 1-3 0-5M9 18c-2 0-3-1-4-3 2 0 3 1 4 3zM15 18c2 0 3-1 4-3-2 0-3 1-4 3z", ""],
    ["M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1", ""],
    ["M2 15c2.5 0 2.5-3 5-3s2.5 3 5 3 2.5-3 5-3 2.5 3 5 3M2 19.5c2.5 0 2.5-3 5-3s2.5 3 5 3 2.5-3 5-3 2.5 3 5 3M13 9c0-3 2.5-5 6-5", ""],
    ["M3 9a9 9 0 0 0 18 0zM5.5 9a6.5 6.5 0 0 0 13 0", "M9 12.5h.01M12 14.5h.01M15 12.5h.01"],
    ["M12 8V3M12 4c2-1 4-1 5 1", "M8 9h.01M12 9h.01M16 9h.01M10 12.5h.01M14 12.5h.01M12 16h.01"],
    ["M5 19C5 10 10 5 19 5c0 9-5 14-14 14zM5 19l9-9", ""],
    ["M12 4c4 3 7 6 7 10a7 7 0 0 1-14 0c0-4 3-7 7-10zM6 15.5c3 1.5 9 1.5 12 0", ""],
    ["M9 13l1.2 2.6 2.8.3-2.1 1.9.6 2.8L9 19.2l-2.5 1.4.6-2.8L5 15.9l2.8-.3zM13 11c3-2 5-4 8-8M14.5 14c2.5-1 4.5-2.5 6.5-5M11 9c1.5-2 3-4 4-6", ""],
  ];

  /** Il motivo del mese, per un medaglione piccolo. */
  function motifSvg(index) {
    const [line, dots] = MONTH_MOTIFS[index];
    return '<svg class="motif" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      `<path d="${line}" stroke-width="1.6"/>` + (dots ? `<path d="${dots}" stroke-width="3.2"/>` : "") + "</svg>";
  }

  let laurel = null;
  /** I due rami d'alloro attorno al campo: si calcolano una volta. */
  function laurelPaths() {
    if (laurel) return laurel;
    const f = (n) => n.toFixed(1);
    const cx = 100, cy = 174, r = 46;
    const branch = (from, to, count) => {
      let leaves = "";
      for (let i = 0; i < count; i++) {
        const th = ((from + ((to - from) * i) / (count - 1)) * Math.PI) / 180;
        const s = to > from ? 1 : -1;
        const bx = cx + r * Math.cos(th), by = cy + r * Math.sin(th);
        const tx = -Math.sin(th) * s, ty = Math.cos(th) * s, nx = Math.cos(th), ny = Math.sin(th);
        const len = 11 - i * 0.6, w = 4;
        for (const side of [1, -1]) {
          const phi = ((42 * Math.PI) / 180) * side;
          const ux = tx * Math.cos(phi) + nx * Math.sin(phi), uy = ty * Math.cos(phi) + ny * Math.sin(phi);
          const ex = bx + ux * len, ey = by + uy * len, mx = (bx + ex) / 2, my = (by + ey) / 2, px = -uy * w, py = ux * w;
          leaves += `M${f(bx)} ${f(by)}Q${f(mx + px)} ${f(my + py)} ${f(ex)} ${f(ey)}Q${f(mx - px)} ${f(my - py)} ${f(bx)} ${f(by)}Z`;
        }
      }
      const a = (from * Math.PI) / 180, b = (to * Math.PI) / 180;
      const stem = `M${f(cx + r * Math.cos(a))} ${f(cy + r * Math.sin(a))}A${r} ${r} 0 0 ${to > from ? 1 : 0} ${f(cx + r * Math.cos(b))} ${f(cy + r * Math.sin(b))}`;
      return { leaves, stem };
    };
    const left = branch(102, 192, 6), right = branch(78, -12, 6);
    laurel = { stems: left.stem + right.stem, leaves: left.leaves + right.leaves };
    return laurel;
  }

  /** La medaglia del mese in grande: nastro, metallo, perline, alloro, mese e anno, motivo. */
  function medalSvg(tier, month, label) {
    const c = MEDALS[tier];
    const index = Number(month.slice(5, 7)) - 1;
    const [line, dots] = MONTH_MOTIFS[index];
    const arc = `${dateParts(`${month}-01`).month} · ${month.slice(0, 4)}`.toUpperCase();
    const { stems, leaves } = laurelPaths();
    const ribbon = [[0, "rb"], [0.17, "rb"], [0.17, "rs"], [0.24, "rs"], [0.24, "rb"], [0.45, "rb"], [0.45, "rc"], [0.55, "rc"],
      [0.55, "rb"], [0.76, "rb"], [0.76, "rs"], [0.83, "rs"], [0.83, "rb"], [1, "rb"]]
      .map(([at, key]) => `<stop offset="${at}" stop-color="${c[key]}"/>`).join("");
    const metal = c.metal.map((color, i) => `<stop offset="${[0, 0.18, 0.36, 0.52, 0.68, 0.84, 1][i]}" stop-color="${color}"/>`).join("");
    const motif = (color, width, shift) => `<g transform="translate(${77 - shift} ${156 - shift}) scale(1.9)" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${shift ? "" : ' opacity=".8"'}>` +
      `<path d="${line}"/>${dots ? `<path d="${dots}" stroke-width="${width * 2}"/>` : ""}</g>`;
    const text = (fill, move) => `<text font-family="Bodoni Moda, Georgia, serif" font-size="10.5" font-weight="700" letter-spacing="1.4" fill="${fill}"${move}>` +
      `<textPath href="#mArc" startOffset="50%" text-anchor="middle">${escapeHtml(arc)}</textPath></text>`;
    return `<svg viewBox="0 0 200 256" role="img" aria-label="${escapeHtml(label)}"><defs>` +
      `<linearGradient id="mRib" x1="0" y1="0" x2="1" y2="0">${ribbon}</linearGradient>` +
      '<linearGradient id="mShade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".38"/></linearGradient>' +
      `<linearGradient id="mMetal" x1="0" y1="0" x2="1" y2="1">${metal}</linearGradient>` +
      '<linearGradient id="mIri" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b7a6ff" stop-opacity=".4"/><stop offset=".35" stop-color="#9ff3e1" stop-opacity=".28"/><stop offset=".7" stop-color="#ffd6f0" stop-opacity=".32"/><stop offset="1" stop-color="#a6c8ff" stop-opacity=".34"/></linearGradient>' +
      `<radialGradient id="mField" cx=".38" cy=".32" r=".8"><stop offset="0" stop-color="${c.field[0]}"/><stop offset="1" stop-color="${c.field[1]}"/></radialGradient>` +
      '<path id="mArc" d="M48 174 A52 52 0 0 1 152 174"/></defs>' +
      '<polygon points="64,0 136,0 136,80 100,100 64,80" fill="url(#mRib)"/>' +
      '<polygon points="64,0 136,0 136,80 100,100 64,80" fill="url(#mShade)"/>' +
      '<circle cx="100" cy="99" r="8" fill="none" stroke="url(#mMetal)" stroke-width="4"/>' +
      '<circle cx="100" cy="174" r="74" fill="url(#mMetal)"/>' +
      (c.iri ? '<circle cx="100" cy="174" r="74" fill="url(#mIri)"/>' : "") +
      `<circle cx="100" cy="174" r="73.2" fill="none" stroke="${c.ink}" stroke-opacity=".55" stroke-width="1.5"/>` +
      `<circle cx="100" cy="174" r="66" fill="none" stroke="${c.bead}" stroke-width="4.6" stroke-linecap="round" stroke-dasharray="0.1 8.2"/>` +
      `<circle cx="100" cy="174" r="59" fill="url(#mField)" stroke="${c.hl}" stroke-opacity=".75" stroke-width="1.2"/>` +
      `<path d="${stems}" fill="none" stroke="${c.ink}" stroke-width="1.6" stroke-linecap="round"/>` +
      `<path d="${leaves}" fill="${c.leaf}" stroke="${c.ink}" stroke-width=".7"/>` +
      text(c.hl, ' transform="translate(.6 .8)"') + text(c.ink, "") +
      motif(c.hl, 1.9, 0) + motif(c.ink, 1.5, 1) +
      '<ellipse cx="72" cy="140" rx="36" ry="10" transform="rotate(-38 72 140)" fill="#fff" opacity=".2"/></svg>';
  }

  /**
   * Il distintivo di un mese nella bacheca: preso, in corso, mancato, prima che
   * la sfida esistesse o ancora da venire. Il mese senza distintivo resta in
   * rilievo, senza rimproveri.
   */
  function badgeInfo(progress, month, today) {
    const D = daily();
    const current = today.slice(0, 7);
    if (month < D.FIRST_MONTH) return { look: "before", caption: t("daily.badge_before"), detail: t("daily.badge_before_long") };
    if (month > current) return { look: "future", caption: t("daily.badge_later"), detail: t("daily.badge_future") };
    const status = D.monthStatus(progress, month);
    if (status.tier) {
      const earned = status.earned[status.tier];
      const stats = t("daily.badge_stats", { done: num(status.done), stars: num(status.stars) });
      return {
        look: status.tier, tier: status.tier, caption: t(TIER_KEYS[status.tier]),
        detail: earned ? `${stats} · ${t("daily.badge_on", { date: dayName(earned) })}` : stats,
      };
    }
    if (month === current) {
      return {
        look: "progress", tier: status.next.tier, share: status.next.have / status.next.need,
        caption: t("daily.badge_progress", { have: num(status.next.have), need: num(status.next.need) }),
        detail: monthLine(status),
      };
    }
    return { look: "none", caption: t("daily.badge_none"), detail: t("daily.badge_missed", { done: num(status.done) }) };
  }

  function openBadges() {
    const D = daily();
    if (!D) return;
    const today = D.dateKey();
    app.badgeYear = Number(today.slice(0, 4));
    app.badgeMonth = today.slice(0, 7);
    renderBadges();
    $("badgesOverlay").hidden = false;
  }

  function closeBadges() {
    $("badgesOverlay").hidden = true;
  }

  /** Cambiando anno si guarda il mese piu' recente che ha senso: quello di oggi, o dicembre. */
  function badgeYear(step) {
    const today = daily().dateKey();
    app.badgeYear += step;
    app.badgeMonth = app.badgeYear === Number(today.slice(0, 4)) ? today.slice(0, 7) : `${app.badgeYear}-12`;
    renderBadges();
  }

  function renderBadges() {
    const D = daily();
    if (!D) return;
    const today = D.dateKey();
    const first = Number(D.FIRST_MONTH.slice(0, 4));
    const now = Number(today.slice(0, 4));
    const year = Math.min(Math.max(app.badgeYear || now, first), now);
    app.badgeYear = year;
    if (!app.badgeMonth || !app.badgeMonth.startsWith(`${year}-`)) app.badgeMonth = year === now ? today.slice(0, 7) : `${year}-12`;
    $("badgesYear").textContent = String(year);
    $("btnYearPrev").disabled = year <= first;
    $("btnYearNext").disabled = year >= now;
    const progress = loadDaily();
    const grid = $("badgesGrid");
    grid.innerHTML = "";
    for (let i = 0; i < 12; i++) {
      const month = `${year}-${String(i + 1).padStart(2, "0")}`;
      const info = badgeInfo(progress, month, today);
      const name = capital(dateParts(`${month}-01`).month);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `badge-cell ${info.look}` + (month === app.badgeMonth ? " selected" : "");
      // Il mese in corso: un anello che si riempie verso il prossimo distintivo.
      const ring = info.look === "progress"
        ? `<svg class="ring" viewBox="0 0 58 58" aria-hidden="true"><circle cx="29" cy="29" r="26" pathLength="100" stroke-dasharray="${Math.round(100 * info.share)} 100"/></svg>`
        : "";
      btn.innerHTML = `<span class="disc badge-disc">${ring}${motifSvg(i)}</span>` +
        `<span class="badge-month">${escapeHtml(name)}</span><span class="badge-caption">${escapeHtml(info.caption)}</span>`;
      btn.setAttribute("aria-label", `${name}: ${info.caption}`);
      btn.setAttribute("aria-pressed", String(month === app.badgeMonth));
      btn.onclick = () => {
        app.badgeMonth = month;
        renderBadges();
      };
      grid.appendChild(btn);
    }
    // Il mese scelto in grande: la medaglia presa, o in rilievo quella che manca.
    const month = app.badgeMonth;
    const info = badgeInfo(progress, month, today);
    const title = info.tier && info.look !== "progress"
      ? badgeName(info.tier, month)
      : `${capital(dateParts(`${month}-01`).month)} ${month.slice(0, 4)}`;
    const big = $("badgeBig");
    big.className = "badge-big" + (info.look === info.tier ? "" : " unearned");
    big.innerHTML = medalSvg(info.tier || "bronzo", month, title);
    $("badgeName").textContent = title;
    $("badgeCaption").textContent = info.detail;
  }

  /* -------------------------------------------------------------- init -- */

  function wire() {
    applyMode();
    $("playerName").value = app.name;
    $("playerName").addEventListener("input", renderProfile);
    const hash = location.hash.replace("#", "").toUpperCase();
    // Arrivati da un link condiviso: il codice e' gia' scritto, manca solo «Entra».
    if (hash) {
      $("codeJoin").value = hash;
      showJoin(true, false);
    }
    $("btnHaveCode").onclick = () => showJoin(true);
    $("btnJoinBack").onclick = () => showJoin(false);

    $("btnCreate").onclick = () => {
      const name = homeName();
      if (!name) return toast(t("toast.name"), "error");
      $("homeError").hidden = true;
      connect("", name);
    };

    $("btnJoin").onclick = () => {
      const name = homeName();
      const code = $("codeJoin").value.trim().toUpperCase();
      if (!name) return toast(t("toast.name"), "error");
      if (code.length !== 4) return toast(t("toast.code"), "error");
      $("homeError").hidden = true;
      connect(code, name);
    };

    $("codeJoin").addEventListener("keydown", (e) => { if (e.key === "Enter") $("btnJoin").click(); });
    $("btnBots").onclick = () => startOffline(false);
    // La Partita speciale vive solo nel tavolo della pagina: col server Python non c'e'.
    $("btnSpecialGame").hidden = !window.TRANS_TRANSPORT;
    $("btnSpecialGame").onclick = () => startOffline(true);
    $("btnSpecialOpen").onclick = openSpecial;
    $("btnCloseSpecial").onclick = () => { $("specialOverlay").hidden = true; };
    $("specialOverlay").onclick = (e) => { if (e.target === $("specialOverlay")) $("specialOverlay").hidden = true; };
    $("btnMattoJolly").onclick = () => playMatto("J");
    $("btnMattoFuga").onclick = () => playMatto("F");
    $("btnMattoCancel").onclick = cancelMatto;
    // "Anche senza rete" e' vero solo dove il tavolo vive nella pagina (sito statico e app).
    $("botsHint").hidden = !window.TRANS_TRANSPORT;

    $("btnLeave").onclick = () => {
      if (app.run) return leaveMission();
      app.offline = false;
      app.wantConnection = false;
      if (app.link) app.link.close();
      app.link = null;
      clearBusy();
      app.state = null;
      app.room = "";
      history.replaceState(null, "", location.pathname);
      showHomeView();
    };

    // Campagna: il pannello in home c'e' solo dove esiste il tavolo nella pagina.
    renderHomeCampaign();
    applyCards();
    $("campTitle").onclick = secretTap;
    $("btnCampaign").onclick = showCampaign;
    $("btnCampHome").onclick = showHomeView;
    $("btnStyle").onclick = openStyle;
    $("btnStyle").hidden = !campaignAvailable() || $("screenHome").hidden; // si parte dalla home
    $("btnCloseStyle").onclick = () => { $("styleOverlay").hidden = true; };
    $("styleOverlay").onclick = (e) => { if (e.target === $("styleOverlay")) $("styleOverlay").hidden = true; };
    $("btnMissionStart").onclick = () => { if (pendingMission) startMission(pendingMission); };
    $("btnMissionCancel").onclick = closeMission;
    $("missionOverlay").onclick = (e) => { if (e.target === $("missionOverlay")) closeMission(); };
    $("btnCampRetry").onclick = () => {
      if (!app.run) return;
      // La sfida di un giorno ormai passato (dopo mezzanotte, a fine mese) non si rigioca.
      if (app.run.daily) {
        if (!startDaily(app.run.daily.date)) leaveMission();
      } else {
        startMission(app.run.mission);
      }
    };
    $("btnCampNext").onclick = () => {
      const C = camp();
      const next = app.run && C ? C.nextMission(loadProgress(), app.run.mission) : null;
      leaveMission();
      if (next) openMission(next.id);
    };
    $("btnCampBack").onclick = leaveMission;

    // Sfida del giorno: anche lei c'e' solo dove il tavolo vive nella pagina.
    $("btnDaily").onclick = () => showDaily();
    $("btnDailyHome").onclick = showHomeView;
    // Dopo mezzanotte il giorno sul biglietto puo' non valere piu': si torna a oggi.
    $("btnDailyPlay").onclick = () => { if (app.dailyDay && !startDaily(app.dailyDay)) renderDaily(); };
    $("btnDailyShare").onclick = () => { if (app.dailyDay) shareDay(app.dailyDay); };
    $("btnCampShare").onclick = () => { if (app.run && app.run.daily) shareDay(app.run.daily.date); };
    $("btnDailyBack").onclick = leaveMission;
    $("btnBadges").onclick = openBadges;
    $("btnCloseBadges").onclick = closeBadges;
    $("badgesOverlay").onclick = (e) => { if (e.target === $("badgesOverlay")) closeBadges(); };
    $("btnYearPrev").onclick = () => badgeYear(-1);
    $("btnYearNext").onclick = () => badgeYear(1);
    // La sfida di oggi si prepara in sottofondo (solo in un worker): aprendola e' gia' pronta.
    if (dailyAvailable()) setTimeout(() => prepareChallenge(daily().dateKey(), false).catch(() => {}), 1500);

    $("btnCopyLink").onclick = async () => {
      // Nell'app l'indirizzo della pagina e' https://localhost: il link da
      // passare e' quello del sito pubblico, che la build dell'app incorpora.
      const url = (window.TRANS_SHARE_URL || location.origin + location.pathname) + "#" + app.room;
      try {
        await navigator.clipboard.writeText(url);
        toast(t("toast.copied", { url }));
      } catch {
        prompt(t("prompt.copy"), url);
      }
    };

    document.querySelectorAll("#botControls .ghost").forEach((btn) => {
      btn.onclick = () => send({ type: "add_bot", level: btn.dataset.level });
    });
    document.querySelectorAll("#modeControls .mode").forEach((btn) => {
      btn.onclick = () => send({ type: "set_mode", mode: btn.dataset.mode });
    });

    $("btnBidConfirm").onclick = confirmBid;
    $("btnBidCancel").onclick = cancelBid;

    $("btnStart").onclick = () => send({ type: "start" });
    $("btnNextRound").onclick = () => send({ type: "next_round" });
    $("btnRematch").onclick = () => send({ type: "rematch" });
    $("btnNewGame").onclick = () => send({ type: "new_game" });

    $("btnOffice").onclick = () => setOffice(!app.office);
    $("btnLang").onclick = () => I18N.toggle();
    // Cambiando lingua si rifa' tutto cio' che e' scritto dal client.
    I18N.onChange(() => {
      applyMode();
      if (app.state) render();
      fillLastTrick();
      fillPlayer();
      renderHomeCampaign();
      if (!$("screenCampaign").hidden) renderCampaign();
      if (!$("missionOverlay").hidden && pendingMission) openMission(pendingMission);
      if (!$("styleOverlay").hidden) fillStyle();
      if (!$("screenDaily").hidden) renderDaily();
      if (!$("badgesOverlay").hidden) renderBadges();
      fillMissionResult();
    });
    $("btnBlock").onclick = toggleBlocked;
    $("btnReport").onclick = reportPlayer;
    $("btnExclude").onclick = excludePlayer;
    $("btnClosePlayer").onclick = closePlayer;
    $("playerOverlay").onclick = (e) => { if (e.target === $("playerOverlay")) closePlayer(); };
    $("btnLastTrick").onclick = () => { if (app.state && app.state.game) openLastTrick(app.state.game); };
    $("btnCloseLastTrick").onclick = closeLastTrick;
    $("lastTrickOverlay").onclick = (e) => { if (e.target === $("lastTrickOverlay")) closeLastTrick(); };
    $("chipGoal").onclick = openGoals;
    $("btnCloseGoals").onclick = closeGoals;
    $("goalsOverlay").onclick = (e) => { if (e.target === $("goalsOverlay")) closeGoals(); };
    $("btnRules").onclick = () => { $("rulesOverlay").hidden = false; };
    $("btnCloseRules").onclick = () => { $("rulesOverlay").hidden = true; };
    $("rulesOverlay").onclick = (e) => { if (e.target === $("rulesOverlay")) $("rulesOverlay").hidden = true; };

    $("btnChat").onclick = openChat;
    $("btnCloseChat").onclick = closeChat;
    $("chatOverlay").onclick = (e) => { if (e.target === $("chatOverlay")) closeChat(); };

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const now = Date.now();
        if (now - app.lastEscape < PANIC_WINDOW_MS) setOffice(true);
        app.lastEscape = now;
        $("rulesOverlay").hidden = true;
        closeLastTrick();
        closeGoals();
        closePlayer();
        closeChat();
        closeMission();
        $("styleOverlay").hidden = true;
        $("specialOverlay").hidden = true;
        closeBadges();
        cancelBid();
        cancelMatto();
        return;
      }
      // Mentre si scrive in chat i tasti sono della chat.
      if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
      if ($("bidPanel").hidden) return;

      if (e.key === "Enter") {
        confirmBid();
        return;
      }
      // Le cifre scelgono, non dichiarano: serve comunque il secondo passo.
      if (/^[0-9]$/.test(e.key)) {
        const value = Number(e.key);
        const g = app.state && app.state.game;
        if (g && g.legal_bids.includes(value)) {
          app.pendingBid = value;
          render();
        }
      }
    });

    // Se ricarichi la pagina mentre sei a un tavolo, ci rientri da solo.
    const previous = store.get("room");
    if (hash && app.playerId && app.name) connect(hash, app.name);
    else if (previous && app.playerId && app.name && !hash) showScreen("home");

    checkForUpdate();
  }

  window.addEventListener("beforeunload", () => { app.wantConnection = false; });
  document.addEventListener("DOMContentLoaded", wire);
})();
