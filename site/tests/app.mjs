/* L'interfaccia vera (web/app.js) contro il tavolo vero (site/js/room.js).
 *
 * Non c'e' un browser: il DOM e' un finto che si limita a ricordare cosa gli
 * viene assegnato (hidden, textContent...). Basta per vedere se l'app mostra o
 * nasconde i pannelli giusti mentre il tavolo cambia stato. Nasce da un guasto
 * reale: dopo "Torna alla lobby" il pannello della fine partita restava sopra
 * la lobby e non lasciava toccare niente.
 *
 *   node site/tests/app.mjs
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");

/* ------------------------------------------------------------- il finto DOM */

const stores = new Map(); // id -> proprieta' assegnate all'elemento

/** Un oggetto che accetta qualunque uso: legge e chiama senza rompersi. */
function ghost(store = {}) {
  const fn = function () { return ghost(); };
  return new Proxy(fn, {
    get(_, prop) {
      if (prop in store) return store[prop];
      if (prop === Symbol.toPrimitive) return () => "";
      if (prop === Symbol.iterator) return function* () {};
      if (prop === "length") return 0;
      if (prop === "then") return undefined;
      return ghost();
    },
    set(_, prop, value) { store[prop] = value; return true; },
    apply() { return ghost(); },
  });
}

function element(id) {
  if (!stores.has(id)) {
    const store = {};
    stores.set(id, { store, proxy: ghost(store) });
  }
  return stores.get(id).proxy;
}
const prop = (id, name) => (stores.get(id) || { store: {} }).store[name];

const created = []; // gli elementi che l'app crea (carte, didascalie...) con quello che gli assegna
const listeners = {};
const rootStore = { dataset: {} }; // <html>: modalita' ufficio, tavolo e dorso
const localStore = new Map([["trans.pid", "p-test"], ["trans.name", "Luigi"]]);

// Node ha gia' alcuni di questi nomi (navigator...) come proprieta' di sola lettura.
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

define("window", globalThis);
define("document", {
  getElementById: element,
  createElement: () => {
    const store = { dataset: {} };
    store.setAttribute = (name, value) => { store["attr:" + name] = String(value); };
    created.push(store);
    return ghost(store);
  },
  querySelector: () => ghost({ href: "" }),
  querySelectorAll: () => [],
  addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
  documentElement: ghost(rootStore),
  visibilityState: "visible",
  title: "",
});
define("navigator", { language: "it-IT", languages: ["it-IT"] });
define("addEventListener", (type, fn) => { (listeners[type] ||= []).push(fn); });
define("localStorage", {
  getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
  setItem: (k, v) => localStore.set(k, String(v)),
});
const loc = { hash: "#ABCD", pathname: "/", origin: "https://gioco.example", search: "", hostname: "gioco.example", port: "" };
define("location", loc);
const historyCalls = [];
define("history", { replaceState: (...args) => historyCalls.push(args) });
define("Peer", class {});
define("requestAnimationFrame", (fn) => setTimeout(fn, 0));

define("I18N", createRequire(import.meta.url)("../../web/i18n.js"));

// Il trasporto finto: i messaggi dell'app vanno dritti al tavolo, quelli del
// tavolo dritti all'app.
const { Table, handleClientMessage, localTable } = await import("../js/room.js");
const bots = await import("../js/bots.js");

const table = new Table("ABCD");
let appHandlers = null;
const session = { playerId: null, sink: (msg) => appHandlers && appHandlers.onMessage(msg) };
const deliver = (msg) => session.sink(msg);

// La campagna, quando il test la carica: le missioni usano il loro tavolo vero.
let campaignModule = null;
let campaignLink = null;
let campaignHandlers = null;
let offlineLink = null;
let offlineHandlers = null;

window.TRANS_TRANSPORT = {
  create(handlers) {
    if (handlers.mission && campaignModule) {
      campaignHandlers = handlers;
      campaignLink = campaignModule.campaignTable(handlers, handlers.mission);
      return campaignLink;
    }
    // "Partita contro i bot": il tavolo nella pagina, quello vero.
    if (handlers.local) {
      offlineHandlers = handlers;
      offlineLink = localTable(handlers);
      return offlineLink;
    }
    appHandlers = handlers;
    setTimeout(() => handlers.onOpen(), 0);
    return {
      send: (msg) => handleClientMessage(table, session, msg, deliver),
      close() {},
    };
  },
};

// L'app si puo' "riaprire" piu' volte nello stesso processo: ogni volta parte
// da una pagina nuova, come dopo aver chiuso e riaperto l'app sul telefono.
const appSource = fs.readFileSync(path.join(root, "web", "app.js"), "utf8");
function loadApp() {
  stores.clear();
  element("screenHome").hidden = false; // come in index.html: la home e' lo schermo di partenza
  listeners.DOMContentLoaded = [];
  vm.runInThisContext(appSource, { filename: "web/app.js" });
  for (const fn of listeners.DOMContentLoaded) fn();
}

/* ----------------------------------------------------------------- il test */

let checks = 0;
const failures = [];
function check(condition, message) {
  checks++;
  if (!condition) failures.push(message);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (condition()) return true;
    await sleep(20);
  }
  return condition();
}
const click = (id) => prop(id, "onclick")();

/* ------------------------------------------------ avviso di aggiornamento */

// Play parla solo con l'app installata dallo store: qui un plugin finto che
// annota cosa gli si chiede. Sul sito (window.Capacitor assente) non esiste.
function playSays(info, { result = { code: 0 }, failInfo = false } = {}) {
  const calls = [];
  globalThis.Capacitor = {
    Plugins: {
      AppUpdate: {
        getAppUpdateInfo: async () => { calls.push("info"); if (failInfo) throw new Error("niente Play"); return info; },
        performImmediateUpdate: async () => { calls.push("immediato"); return result; },
        openAppStore: async () => { calls.push("store"); },
      },
    },
  };
  return calls;
}
async function openOnHome() { loc.hash = ""; loadApp(); await sleep(30); }
const updateShown = () => prop("updateOverlay", "hidden") === false;
const AVAILABLE = { updateAvailability: 2, immediateUpdateAllowed: true };

delete globalThis.Capacitor;
await openOnHome();
check(!updateShown(), "sul sito (senza plugin) e' comparso l'avviso di aggiornamento");

let calls = playSays({ updateAvailability: 1 });
await openOnHome();
check(calls.join() === "info" && !updateShown(), "senza aggiornamenti e' comparso l'avviso");

calls = playSays(AVAILABLE);
await openOnHome();
check(updateShown(), "con un aggiornamento disponibile l'avviso non compare");
await click("btnUpdateLater");
check(!updateShown() && calls.join() === "info", "\"Piu' tardi\" non chiude l'avviso o avvia l'aggiornamento");

calls = playSays(AVAILABLE);
await openOnHome();
await click("btnUpdate");
check(!updateShown() && calls.join() === "info,immediato", `"Aggiorna" doveva avviare l'aggiornamento di Play, ha fatto: ${calls}`);

calls = playSays(AVAILABLE, { result: { code: 1 } });
await openOnHome();
await click("btnUpdate");
check(calls.join() === "info,immediato", `chi annulla la schermata di Play non deve finire nello store, ha fatto: ${calls}`);

calls = playSays(AVAILABLE, { result: { code: 2 } });
await openOnHome();
await click("btnUpdate");
check(calls.join() === "info,immediato,store", `se Play non riesce si apre lo store, ha fatto: ${calls}`);

calls = playSays({ updateAvailability: 2, immediateUpdateAllowed: false });
await openOnHome();
await click("btnUpdate");
check(calls.join() === "info,store", `senza aggiornamento immediato si apre lo store, ha fatto: ${calls}`);

{
  const warn = console.warn;
  console.warn = () => {}; // l'app lo segnala, ed e' quello che deve fare
  calls = playSays(AVAILABLE, { failInfo: true });
  await openOnHome();
  console.warn = warn;
  check(calls.join() === "info" && !updateShown(), "senza i servizi di Play l'app dovrebbe restare muta");
}

// Con un tavolo che si apre da solo non si butta una finestra addosso a chi gioca.
calls = playSays(AVAILABLE);
loc.hash = "#ABCD";
loadApp();

// L'app entra al tavolo da sola (indirizzo #ABCD, nome e id gia' salvati).
check(await until(() => prop("screenLobby", "hidden") === false), "l'app non e' arrivata alla lobby");
check(prop("screenGame", "hidden") === true, "in lobby lo schermo di gioco dovrebbe essere nascosto");
check(!updateShown(), "l'avviso di aggiornamento e' comparso mentre l'app entrava al tavolo");

/* ------------------------------------------- nascondere, segnalare, escludere */

// Anna entra in lobby: per chi ha creato il tavolo, accanto a lei c'e' "⋯".
const annaInbox = [];
const annaSession = { playerId: null, sink: (m) => annaInbox.push(m) };
const annaSays = (msg) => handleClientMessage(table, annaSession, msg, (m) => annaInbox.push(m));
created.length = 0;
annaSays({ type: "join", room: "ABCD", name: "Anna" });
const annaId = annaSession.playerId;
const more = created.find((s) => s.className === "kick more");
check(more && typeof more.onclick === "function", "in lobby accanto a un'altra persona manca il pulsante ⋯");
more.onclick();
check(prop("playerOverlay", "hidden") === false && prop("playerDialogName", "textContent") === "Anna",
      "il pulsante ⋯ non apre il riquadro di Anna");
click("btnClosePlayer");
check(prop("playerOverlay", "hidden") === true, "«Chiudi» non chiude il riquadro del giocatore");

table.addBot(table.hostId, "normale");
table.broadcast();
click("btnStart");
check(await until(() => prop("screenGame", "hidden") === false), "la partita non e' partita");

{
  // In partita Anna scrive una brutta frase: il suo nome nel diario apre il riquadro.
  created.length = 0;
  annaSays({ type: "chat", text: "brutta frase" });
  const name = created.find((s) => s.className === "chat-who");
  check(name && name.textContent === "Anna:", "nel diario il nome di Anna non apre il suo riquadro");
  check(created.some((s) => s.textContent === " brutta frase"), "il messaggio di Anna non compare nel diario");
  name.onclick();
  check(prop("btnExclude", "hidden") === false, "chi ha creato il tavolo non vede «Escludi dal tavolo»");
  check(prop("btnBlock", "textContent") === "Nascondi i suoi messaggi", "manca «Nascondi i suoi messaggi»");

  // Nascondere vale solo qui: il messaggio sparisce dal diario, la chat del tavolo resta.
  created.length = 0;
  click("btnBlock");
  check(prop("playerOverlay", "hidden") === true, "dopo «Nascondi» il riquadro resta aperto");
  check(!created.some((s) => s.textContent === " brutta frase"), "dopo «Nascondi» il messaggio di Anna si vede ancora");
  check(JSON.parse(localStore.get("trans.blocked") || "[]").includes(annaId), "la scelta di nascondere non resta sul dispositivo");
  check(table.chat.length === 1, "nascondere ha toccato la chat degli altri");

  // Il suo posto sul tavolo apre lo stesso riquadro: da li' si segnala.
  const seat = created.find((s) => typeof s.className === "string" && s.className.startsWith("player-seat")
    && String(s.innerHTML).includes("Anna"));
  check(seat && typeof seat.onclick === "function", "toccando Anna sul tavolo non si apre niente");
  const openSeat = () => (seat && typeof seat.onclick === "function" ? seat.onclick() : null);
  openSeat();
  check(prop("btnBlock", "textContent") === "Mostra di nuovo i suoi messaggi", "manca il modo di rivedere i suoi messaggi");
  loc.href = "";
  click("btnReport");
  const mail = String(loc.href || "");
  check(mail.startsWith("mailto:luigidantonii98@gmail.com?subject="), `«Segnala» non prepara l'email allo sviluppatore: ${mail.slice(0, 60)}`);
  const text = decodeURIComponent(mail);
  check(text.includes("Anna") && text.includes("brutta frase") && text.includes("ABCD"),
        "l'email di segnalazione non dice chi, cosa e a quale tavolo");

  // Escludere chiede conferma: senza, non succede niente.
  openSeat();
  globalThis.confirm = () => false;
  click("btnExclude");
  check(table.seats[1].id === annaId && !annaInbox.some((m) => m.fatal), "Anna e' stata esclusa senza conferma");
  globalThis.confirm = () => true;
  click("btnExclude");
  check(annaInbox.some((m) => m.type === "error" && m.fatal), "Anna non ha saputo di essere stata esclusa");
  check(table.seats[1].isBot && table.seats[1].id !== annaId && table.chat.length === 0,
        "dopo l'esclusione il posto di Anna non e' passato a un bot, o i suoi messaggi restano");

  // I miei messaggi non hanno il pulsante: non ci si segnala da soli.
  created.length = 0;
  element("chatInput").value = "ciao";
  prop("chatForm", "onsubmit")({ preventDefault() {} });
  check(created.some((s) => s.textContent === "Luigi:") && !created.some((s) => s.className === "chat-who"),
        "il mio nome nel diario apre il riquadro per segnalarmi");
}

// Una mossa di chi tocca: l'umano con la prima mossa legale, il bot col suo cervello.
function step() {
  const game = table.game;
  if (game.phase === "round_over") { handleClientMessage(table, session, { type: "next_round" }, deliver); return; }
  const actor = game.currentActor();
  const seat = table.seats[actor];
  if (seat.isBot) { bots.act(game, actor); table.broadcast(); return; }
  const view = table.snapshotFor(seat.id).game;
  const move = view.legal_bids.length
    ? { type: "bid", value: view.legal_bids[0] }
    : { type: "play", card: view.legal_cards[0] };
  handleClientMessage(table, session, move, deliver);
}

/* ------------------------------------------------------------ ultima presa */

// A inizio round non c'e' ancora niente da rivedere.
check(prop("btnLastTrick", "hidden") === true, "il pulsante \"Ultima presa\" compare prima che si chiuda una presa");

let guard = 0;
while (!table.game.lastTrick) {
  if (++guard > 200) throw new Error("la prima presa non si chiude");
  step();
}
check(await until(() => prop("btnLastTrick", "hidden") === false, 500), "chiusa una presa il pulsante \"Ultima presa\" non compare");

// Da qui niente attese: il bot del tavolo ha i suoi timer e farebbe altre prese.
{
  const shot = table.game.lastTrick;
  const mine = table.snapshotFor(table.hostId).game;
  created.length = 0;
  click("btnLastTrick");
  check(prop("lastTrickOverlay", "hidden") === false, "\"Ultima presa\" non apre il riquadro");

  const cards = created.filter((s) => typeof s.className === "string" && s.className.startsWith("card"));
  const names = created.filter((s) => "textContent" in s && !("className" in s)).map((s) => s.textContent);
  check(cards.length === shot.plays.length, `il riquadro ha ${cards.length} carte, la presa ne aveva ${shot.plays.length}`);
  check(
    JSON.stringify(names) === JSON.stringify(shot.plays.map((p) => mine.players[p.player].name)),
    `i nomi sotto le carte non seguono l'ordine di gioco: ${names}`,
  );
  const ringed = cards.map((s, i) => (s.className.includes("winning") ? i : -1)).filter((i) => i >= 0);
  check(
    ringed.length === 1 && shot.plays[ringed[0]].player === shot.winner,
    `la carta evidenziata non e' quella di chi ha vinto: ${ringed}`,
  );
  const winnerName = mine.players[shot.winner].name;
  const line = shot.winner === mine.you ? "L'hai presa tu" : `Ha preso ${winnerName}`;
  check(prop("lastTrickWinner", "textContent") === line, `chi ha preso: atteso "${line}", scritto "${prop("lastTrickWinner", "textContent")}"`);

  // Cambiando lingua col riquadro aperto cambia anche la frase scritta dal client.
  I18N.toggle();
  const english = shot.winner === mine.you ? "You took it" : `${winnerName} took it`;
  check(prop("lastTrickWinner", "textContent") === english, `in inglese: atteso "${english}", scritto "${prop("lastTrickWinner", "textContent")}"`);
  I18N.toggle();

  click("btnCloseLastTrick");
  check(prop("lastTrickOverlay", "hidden") === true, "\"Chiudi\" non chiude il riquadro dell'ultima presa");
}

/* ------------------------------------------------------------- da tastiera */

// La prima carta dell'umano si gioca come farebbe chi non usa il mouse: Tab per
// arrivarci, Invio per giocarla. E deve avere un nome per i lettori di schermo.
function playFromKeyboard(mine) {
  created.length = 0;
  I18N.toggle(); I18N.toggle(); // ridisegna la mano e torna all'italiano
  const target = mine.legal_cards[0];
  const el = created.filter((s) => s.dataset.card === target && s.tabIndex === 0).pop();
  check(el, `la carta giocabile ${target} non si raggiunge col Tab`);
  if (!el) return step();
  check(el["attr:role"] === "button", "la carta giocabile non si presenta come pulsante");
  const label = el["attr:aria-label"] || "";
  check(/^(\d+|Fante|Donna|Re|Asso) di (cuori|quadri|fiori|picche)$/.test(label), `nome della carta per i lettori di schermo: "${label}"`);
  const blocked = created.filter((s) => typeof s.className === "string" && s.className.includes("blocked"));
  check(blocked.every((s) => s.tabIndex !== 0), "una carta che non si puo' giocare si raggiunge col Tab");

  const before = mine.hand.length;
  el.onkeydown({ key: "a", preventDefault() {} });
  check(table.snapshotFor(table.hostId).game.hand.length === before, "un tasto qualsiasi ha giocato la carta");
  let prevented = false;
  el.onkeydown({ key: "Enter", preventDefault() { prevented = true; } });
  const after = table.snapshotFor(table.hostId).game;
  check(after.hand.length === before - 1 && !after.hand.includes(target), "Invio sulla carta giocabile non l'ha giocata");
  check(prevented, "Invio sulla carta deve fermare l'azione predefinita del browser");
}

// Si gioca fino in fondo.
let sawNewRound = false;
let keyboardPlayed = false;
while (!table.game.isOver) {
  if (++guard > 20000) throw new Error("la partita non finisce");
  const mine = table.snapshotFor(table.hostId).game;
  if (!keyboardPlayed && mine.legal_cards.length) {
    keyboardPlayed = true;
    playFromKeyboard(mine);
    continue;
  }
  const passing = table.game.phase === "round_over";
  step();
  // Col round nuovo la presa di prima non vale piu': il pulsante sparisce.
  if (passing && !sawNewRound) {
    sawNewRound = true;
    check(prop("btnLastTrick", "hidden") === true, "nel round nuovo il pulsante \"Ultima presa\" mostra ancora la presa del round prima");
  }
}

check(keyboardPlayed, "all'umano non e' mai toccato giocare una carta");
check(await until(() => prop("endOverlay", "hidden") === false), "a fine partita il pannello finale non si vede");
check(prop("btnNewGame", "disabled") === false, "chi ha creato il tavolo non puo' tornare alla lobby");

// "Torna alla lobby": il pannello finale deve sparire e la lobby deve restare libera.
click("btnLastTrick"); // anche il riquadro dell'ultima presa, se e' aperto
click("btnNewGame");
check(await until(() => prop("screenLobby", "hidden") === false), "non si e' tornati alla lobby");
check(prop("lastTrickOverlay", "hidden") === true, "il riquadro dell'ultima presa copre ancora la lobby");
check(prop("endOverlay", "hidden") === true, "il pannello della fine partita copre ancora la lobby");
check(prop("resultOverlay", "hidden") === true, "il pannello del round copre la lobby");
check(prop("bidPanel", "hidden") === true, "il pannello delle dichiarazioni copre la lobby");

// Dalla lobby si riparte, e in partita il pannello della fine non si vede piu'.
click("btnStart");
check(await until(() => prop("screenGame", "hidden") === false), "dopo la lobby la nuova partita non e' partita");
check(prop("endOverlay", "hidden") === true, "il pannello della fine partita e' rimasto aperto nella nuova partita");

/* ---------------------------------------------------------------- campagna */

{
  campaignModule = await import("../js/campaign.js"); // mette window.TRANS_CAMPAIGN
  // Chi arriva dalla prima campagna (progressi v1): il primo capitolo di allora finito
  // con tutte le stelle. Le missioni ora stanno in capitoli diversi, ma stelle e premi
  // di allora restano.
  localStore.set("trans.campaign", JSON.stringify({
    v: 1,
    missions: Object.fromEntries(["prima-mano", "zero", "al-buio", "partita-circolo"]
      .map((id) => [id, { done: true, stars: [true, true], best: 50, tries: 1 }])),
  }));
  localStore.delete("trans.look");
  loc.hash = "";
  loadApp();
  await sleep(10);
  check(prop("campaignPanel", "hidden") === false, "in home manca il pannello della campagna");
  check(prop("btnStyle", "hidden") === false, "in home manca Personalizza in alto");
  check(String(prop("campaignMini", "textContent")).startsWith("4/30 missioni · 12/90"), `avanzamento in home: ${prop("campaignMini", "textContent")}`);

  created.length = 0;
  click("btnCampaign");
  check(prop("screenCampaign", "hidden") === false && prop("screenHome", "hidden") === true, "«Apri la campagna» non apre la campagna");
  const isCard = (s) => typeof s.className === "string" && s.className.split(" ")[0] === "camp-mission";
  const cards = created.filter(isCard);
  check(cards.length === 30, `missioni nella schermata: ${cards.length}`);
  // Aperti il circolo e il torneo (dove ora sta "Al buio", gia' vinta); chiusi gli altri tre.
  check(cards.filter((c) => c.disabled === true).length === 18, "capitoli aperti sbagliati per chi arriva dalla prima campagna");

  // Personalizza: solo i premi sbloccati, e quello scelto si applica subito.
  const pick = (text) => {
    const button = created.filter((s) => s.textContent === text).pop();
    if (button) { created.length = 0; button.onclick(); }
    return !!button;
  };
  // Personalizza sta in alto, accanto a Regole: in home e nella campagna, non a un tavolo.
  check(prop("btnStyle", "hidden") === false, "nella campagna manca Personalizza in alto");
  created.length = 0;
  click("btnStyle");
  check(prop("styleOverlay", "hidden") === false, "«Personalizza» non si apre");
  check(!created.some((s) => s.textContent === "Tavolo bordeaux"), "in Personalizza c'e' un premio non ancora sbloccato");
  check(pick("Tavolo blu notte") && pick("Carte a quattro colori") && pick("Giocatore di circolo"), "in Personalizza mancano i premi sbloccati");
  const look = JSON.parse(localStore.get("trans.look") || "{}");
  check(look.felt === "notte" && look.cards === "quattro" && look.title === "circolo", `premi scelti non salvati: ${JSON.stringify(look)}`);
  check(rootStore.dataset.cards === "quattro", "lo stile delle carte scelto non si applica");
  click("btnCloseStyle");

  // Una missione del secondo capitolo: riquadro, partita offline, esito salvato.
  const card = cards.find((c) => String(c.innerHTML).includes("Mani pulite"));
  card.onclick();
  check(prop("missionOverlay", "hidden") === false && prop("missionTitle", "textContent") === "Mani pulite",
        "la missione non apre il suo riquadro");
  click("btnMissionStart");
  check(await until(() => prop("screenGame", "hidden") === false), "la missione non parte");
  check(String(prop("chipGoal", "textContent")).startsWith("🎯 Prendi al massimo 4 prese") && prop("chipGoal", "hidden") === false
        && prop("chipRoom", "hidden") === true, `obiettivo in alto: ${prop("chipGoal", "textContent")}`);

  // Toccando l'obiettivo: obiettivo e stelle, nessuno ancora riuscito prima della fine del primo round.
  const goalsShown = () => created.filter((s) => typeof s.textContent === "string" && /^[★☆] /.test(s.textContent))
    .map((s) => (s.className === "done" ? "+" : "-") + s.textContent.slice(2));
  created.length = 0;
  click("chipGoal");
  check(prop("goalsOverlay", "hidden") === false && prop("goalsTitle", "textContent") === "Mani pulite",
        "toccando l'obiettivo non si apre il riquadro della missione");
  check(JSON.stringify(goalsShown()) === JSON.stringify(["-Prendi al massimo 4 prese in tutto", "-Prendine al massimo 2", "-Vinci la partita"]),
        `obiettivo e stelle prima del primo round: ${goalsShown()}`);
  check(String(prop("goalsNote", "textContent")).startsWith("Come stanno andando si vede dalla fine del primo round"),
        `nota prima del primo round: ${prop("goalsNote", "textContent")}`);
  // Il tavolo dice com'e' andata finora: il riquadro aperto si aggiorna.
  created.length = 0;
  campaignHandlers.onMessage({ type: "campaign_progress", mission: "mani-pulite", rounds: 1, goal: true, stars: [false, true] });
  check(JSON.stringify(goalsShown()) === JSON.stringify(["+Prendi al massimo 4 prese in tutto", "-Prendine al massimo 2", "+Vinci la partita"]),
        `obiettivo e stelle dopo un round: ${goalsShown()}`);
  check(String(prop("goalsNote", "textContent")).startsWith("★ = riuscito se la partita finisse adesso"),
        `nota dopo un round: ${prop("goalsNote", "textContent")}`);
  created.length = 0;
  campaignHandlers.onMessage({ type: "campaign_progress", mission: "zero", rounds: 2, goal: false, stars: [false, false] });
  check(goalsShown().length === 0, "il riquadro prende lo stato di un'altra missione");
  click("btnCloseGoals");
  check(prop("goalsOverlay", "hidden") === true, "il riquadro degli obiettivi non si chiude");
  click("chipGoal");
  for (const fn of listeners.keydown || []) fn({ key: "Escape", preventDefault() {} });
  check(prop("goalsOverlay", "hidden") === true, "Esc non chiude il riquadro degli obiettivi");
  // Resta aperto mentre si gioca: lo aggiornano i messaggi veri del tavolo (si riparte da zero).
  click("chipGoal");
  campaignHandlers.onMessage({ type: "campaign_progress", mission: "mani-pulite", rounds: 0, goal: false, stars: [false, false] });
  check(String(prop("goalsNote", "textContent")).startsWith("Come stanno andando"), "il riquadro non torna allo stato iniziale");
  check(rootStore.dataset.felt === "notte", "nella missione il tavolo non ha il colore scelto");
  check(prop("btnStyle", "hidden") === true, "durante la partita Personalizza occupa la barra in alto");
  const table = campaignLink.table;
  check(JSON.stringify(table.seats[0].look) === JSON.stringify({ title: "circolo", felt: "notte" }),
        `il tavolo non ha ricevuto i premi da mostrare: ${JSON.stringify(table.seats[0].look)}`);
  check(table.seats.slice(1).map((s) => s.name).join() === "Il Ragioniere,La Professoressa,Il Conte", "avversari della missione sbagliati");

  let guard = 0;
  while (!table.game.isOver) {
    if (++guard > 5000) throw new Error("la missione non finisce");
    const game = table.game;
    if (game.phase === "round_over") { campaignLink.send({ type: "next_round" }); continue; }
    bots.act(game, game.currentActor()); // anche al posto di chi gioca
    table.broadcast();
  }
  check(await until(() => prop("campResultOverlay", "hidden") === false), "a fine missione non compare l'esito");
  check(prop("endOverlay", "hidden") === true, "in missione compare anche il pannello normale di fine partita");
  const saved = JSON.parse(localStore.get("trans.campaign")).missions["mani-pulite"];
  check(saved && saved.tries === 1, "l'esito della missione non e' stato salvato");
  check(prop("campResultTitle", "textContent") === (saved.done ? "Missione compiuta!" : "Missione non riuscita"),
        "il titolo dell'esito non corrisponde a quello salvato");
  check(prop("btnCampNext", "hidden") === false, "dopo una missione aperta manca «Prossima missione»");

  check(String(prop("goalsNote", "textContent")).startsWith("★ = riuscito"), "durante la missione il riquadro aperto non si aggiorna");

  click("btnCampBack");
  check(prop("screenCampaign", "hidden") === false && prop("campResultOverlay", "hidden") === true,
        "«Campagna» non riporta alla campagna");
  check(prop("goalsOverlay", "hidden") === true, "fuori dalla missione resta aperto il riquadro degli obiettivi");
  check(!("felt" in rootStore.dataset), "fuori dal tavolo resta il colore del tavolo");

  // "Esci" durante una missione: si torna alla campagna, non alla home.
  created.length = 0;
  renderCampaignAgain();
  const again = created.filter(isCard).find((c) => String(c.innerHTML).includes("Prima mano"));
  again.onclick();
  const pidBefore = localStore.get("trans.pid");
  historyCalls.length = 0;
  click("btnMissionStart");
  check(await until(() => prop("screenGame", "hidden") === false), "la seconda missione non parte");
  click("btnLeave");
  check(prop("screenCampaign", "hidden") === false && prop("screenHome", "hidden") === true,
        "«Esci» in missione non torna alla campagna");
  // Una missione non e' un tavolo a cui tornare: ne' id salvato, ne' codice nell'indirizzo.
  check(localStore.get("trans.pid") === pidBefore && historyCalls.length === 0,
        "la missione ha salvato un id o scritto un codice di tavolo nell'indirizzo");
}

{
  // Il gesto nascosto: sette tocchi sul titolo "Campagna", con conferma.
  const stars = () => campaignModule.totalStars(campaignModule.parseProgress(localStore.get("trans.campaign") || ""));
  const tap = (n) => { for (let i = 0; i < n; i++) click("campTitle"); };
  const before = stars();
  globalThis.confirm = () => true;
  tap(6);
  check(stars() === before, "sei tocchi bastano gia' a sbloccare tutto");
  globalThis.confirm = () => false;
  tap(7);
  check(stars() === before, "rifiutando la conferma la campagna e' cambiata lo stesso");
  globalThis.confirm = () => true;
  tap(7);
  check(stars() === campaignModule.STAR_TOTAL, "sette tocchi e conferma non sbloccano tutto");
  check(String(prop("campaignMini", "textContent")).startsWith("30/30"), "dopo lo sblocco la home mostra ancora i vecchi progressi");

  // Una missione dei compiti: le note nella scheda, e in mano le carte del compito col sigillo.
  created.length = 0;
  renderCampaignAgain();
  const tasks = created.filter((s) => typeof s.className === "string" && s.className.startsWith("camp-mission"))
    .find((c) => String(c.innerHTML).includes("Due compiti"));
  tasks.onclick();
  check(prop("missionOverlay", "hidden") === false && prop("missionNotes", "hidden") === false, "la scheda dei compiti non ha le note");
  const notes = created.filter((s) => s.textContent && String(s.textContent).startsWith("Le carte del compito ti arrivano"));
  check(notes.length === 1 && notes[0].textContent.includes("Asso di picche, Donna di picche"),
        `nota delle carte del compito: ${notes.map((n) => n.textContent)}`);
  created.length = 0;
  click("btnMissionStart");
  check(await until(() => prop("screenGame", "hidden") === false), "la missione dei compiti non parte");
  check(await until(() => created.some((s) => s.dataset && s.dataset.card === "AS")), "in mano non compare l'Asso di picche");
  const marked = created.filter((s) => s.dataset && ["AS", "QS"].includes(s.dataset.card));
  check(marked.length >= 2 && marked.every((s) => s.className.split(" ").includes("task") && String(s.innerHTML).includes("task-mark")),
        "le carte del compito in mano non hanno il sigillo");
  check(marked.some((s) => s["attr:aria-label"] === "Asso di picche, carta del compito"), "il lettore di schermo non dice che e' la carta del compito");
  const others = created.filter((s) => s.dataset && /^[2-9JQKA1]/.test(s.dataset.card || "") && !["AS", "QS"].includes(s.dataset.card));
  check(others.length > 0 && others.every((s) => !s.className.split(" ").includes("task")), "il sigillo finisce anche su carte che non sono del compito");
  click("btnLeave");
  check(prop("screenCampaign", "hidden") === false, "«Esci» dai compiti non torna alla campagna");

  // Dalla missione alla lobby contro i bot, senza riaprire l'app: in alto niente obiettivo.
  click("btnCampHome");
  click("btnBots");
  check(await until(() => prop("screenLobby", "hidden") === false), "dopo una missione la lobby contro i bot non si apre");
  check(prop("chipRoom", "hidden") === false && prop("chipGoal", "hidden") === true,
        "nella lobby dopo una missione resta in alto l'obiettivo");
  click("btnLeave");
  click("btnCampaign");

  tap(7);
  check(stars() === 0 && !localStore.get("trans.look")?.includes("quattro"), "con tutto sbloccato il gesto non riparte da zero");
}

/* ------------------------------------------------- partita contro i bot, offline */

{
  // La home chiede il nome una volta sola: vale per tutte le strade.
  loc.hash = "";
  loadApp();
  await sleep(10);
  check(prop("botsHint", "hidden") === false, "manca 'anche senza rete' dove il tavolo vive nella pagina");
  element("playerName").value = "Mario";
  const pidBefore = localStore.get("trans.pid");
  historyCalls.length = 0;
  click("btnBots");
  check(await until(() => prop("screenLobby", "hidden") === false), "«Partita contro i bot» non porta alla lobby");
  check(localStore.get("trans.name") === "Mario", "il nome della home non e' stato usato e ricordato");
  check(prop("lobbyCode", "hidden") === true && prop("lobbyShare", "hidden") === true,
        "offline la lobby mostra ancora codice e link d'invito");
  check(localStore.get("trans.pid") === pidBefore && historyCalls.length === 0,
        "la partita offline ha salvato un tavolo a cui tornare");

  // La lobby disegna tutti i posti, anche quelli liberi: un bot in piu' riempie
  // un posto che c'era gia', cosi' la griglia non si allunga e non spinge i
  // pulsanti fuori dallo schermo. In alto il conto dei giocatori.
  check(await until(() => prop("seatCount", "textContent") === "Giocatori 1/7"),
        `conto dei giocatori nella lobby: ${prop("seatCount", "textContent")}`);
  const before = created.length;
  offlineLink.send({ type: "add_bot", level: "facile" });
  check(await until(() => prop("seatCount", "textContent") === "Giocatori 2/7"),
        `dopo un bot il conto dice: ${prop("seatCount", "textContent")}`);
  const rows = created.slice(before).filter((s) => /^seat-row\b/.test(String(s.className || "")));
  const empty = rows.filter((s) => s.className === "seat-row empty");
  const renders = rows.length / 7;
  check(rows.length > 0 && Number.isInteger(renders), `ogni lobby deve disegnare 7 posti, non ${rows.length}`);
  check(empty.length === renders * 5, `con 2 giocatori i posti liberi disegnati sono ${empty.length / renders}, non 5`);
  const free = created.slice(before).filter((s) => s.className === "who" && s.textContent === "Posto libero");
  check(free.length === empty.length, "i posti liberi non dicono «Posto libero»");

  // Bot e partita si scelgono dalla lobby come sempre; in alto niente codice del tavolo.
  offlineLink.send({ type: "start" });
  check(await until(() => prop("screenGame", "hidden") === false), "la partita offline non parte");
  check(prop("chipRoom", "textContent") === "Contro i bot", `in alto: ${prop("chipRoom", "textContent")}`);
  check(prop("chipRoom", "hidden") === false && prop("chipGoal", "hidden") === true, "contro i bot in alto c'e' un obiettivo da missione");

  click("btnLeave");
  check(prop("screenHome", "hidden") === false, "«Esci» dalla partita offline non torna alla home");
}

/* ---------------------------------------------------------- partita speciale */

{
  loc.hash = "";
  localStore.delete("trans.special");
  loadApp();
  await sleep(10);
  check(prop("btnSpecialGame", "hidden") === false, "manca la Partita speciale dove il tavolo vive nella pagina");
  click("btnSpecialGame");
  check(await until(() => prop("screenLobby", "hidden") === false), "«Partita speciale» non porta alla lobby");
  check(prop("chipRoom", "textContent") === "Partita speciale", `in alto nella lobby: ${prop("chipRoom", "textContent")}`);
  check(prop("specialControls", "hidden") === false, "nella lobby mancano carte e modificatori");
  check(prop("specialSummary", "textContent") === "Jolly, Fuga, Matto · 5 modificatori",
        `riassunto delle scelte: ${prop("specialSummary", "textContent")}`);

  // Il riquadro: un interruttore per carta e per modificatore, ognuno con la sua regola.
  created.length = 0;
  click("btnSpecialOpen");
  check(prop("specialOverlay", "hidden") === false, "il riquadro delle scelte non si apre");
  const options = created.filter((e) => e.className === "special-option on");
  check(options.length === 8 && options.every((e) => e["attr:aria-pressed"] === "true"), `interruttori accesi: ${options.length}`);
  check(options.some((e) => String(e.innerHTML).includes("chi centra la dichiarazione prende il doppio")),
        "nel riquadro manca la regola della doppia posta");
  const table = offlineLink.table;
  const jolly = options.find((e) => String(e.innerHTML).includes("<b>Jolly</b>"));
  check(!!jolly, "nel riquadro manca il Jolly");
  if (jolly) jolly.onclick();
  check(JSON.stringify(table.special?.cards) === '["F","M"]', `spegnere il Jolly non arriva al tavolo: ${JSON.stringify(table.special)}`);
  check(prop("specialSummary", "textContent") === "Fuga, Matto · 5 modificatori", `riassunto dopo: ${prop("specialSummary", "textContent")}`);
  check(JSON.parse(localStore.get("trans.special") || "{}").cards?.join() === "F,M", "la scelta non viene ricordata per la prossima volta");

  // A partita iniziata il riquadro si chiude da solo.
  offlineLink.send({ type: "add_bot", level: "facile" });
  offlineLink.send({ type: "start" });
  check(prop("screenGame", "hidden") === false && prop("specialOverlay", "hidden") === true,
        "a partita iniziata il riquadro delle scelte resta aperto");
  check(prop("chipRoom", "textContent") === "Partita speciale", `in alto in partita: ${prop("chipRoom", "textContent")}`);
  check(prop("chipRoom", "hidden") === false && prop("chipGoal", "hidden") === true, "nella Partita speciale in alto c'e' un obiettivo da missione");

  // Un round a dichiarazioni coperte, con il Matto in mano a chi gioca.
  const game = table.game;
  const me = game.players.findIndex((p) => !p.isBot);
  const bot = 1 - me;
  game.schedule[game.roundIndex] = { ...game.spec, modifier: "hidden_bids" };
  game.players[me].hand[0] = "*M1";
  created.length = 0;
  table.broadcast();
  check(prop("chipMod", "hidden") === false && prop("chipMod", "textContent") === "✦ Dichiarazioni coperte",
        `modificatore in alto: ${prop("chipMod", "textContent")}`);
  check(String(prop("tableCenter", "innerHTML")).includes("quelle degli altri si scoprono a fine round"),
        "al centro del tavolo manca la regola del modificatore");
  const matto = created.find((e) => e.dataset && e.dataset.card === "*M1");
  check(matto && /^card special sp-M\b/.test(matto.className) && matto["attr:aria-label"] === "Matto: vale come Jolly o come Fuga, scegli tu",
        `il Matto in mano: ${matto && matto.className} / ${matto && matto["attr:aria-label"]}`);

  if (game.currentActor() === bot) bots.act(game, bot);
  created.length = 0;
  table.broadcast();
  check(created.some((e) => String(e.innerHTML).includes('class="bid-badge covered"')), "la dichiarazione coperta del bot non si vede come tale");
  check(String(prop("bidSub", "textContent")).includes("Le dichiarazioni degli altri sono coperte"),
        `riga della dichiarazione: ${prop("bidSub", "textContent")}`);
  // Sul telefono la regola si legge sopra la mano: le due righe ci sono, il CSS sceglie.
  const status = String(prop("handStatus", "innerHTML"));
  check(status.includes('<span class="mod-hint">✦ <b>Dichiarazioni coperte</b>: quelle degli altri si scoprono a fine round.</span>') &&
        status.includes('<span class="cards-hint">Queste sono le tue carte.'), `riga sopra la mano: ${status}`);
  offlineLink.send({ type: "bid", value: 1 });
  while (game.phase === "bidding") { bots.act(game, game.currentActor()); table.broadcast(); }
  if (game.currentActor() === bot) { bots.act(game, bot); table.broadcast(); }

  // Il Matto: toccarlo chiede come vale, la scelta arriva al tavolo.
  created.length = 0;
  table.broadcast();
  const playable = created.find((e) => e.dataset && e.dataset.card === "*M1" && typeof e.onclick === "function");
  check(!!playable, "il Matto non e' giocabile quando tocca a chi gioca");
  if (playable) {
    playable.onclick();
    check(prop("mattoPanel", "hidden") === false, "toccando il Matto non si sceglie come vale");
    check(prop("handStatus", "hidden") === true, "con la scelta del Matto aperta resta la riga «tocca a te»");
    created.length = 0;
    click("btnMattoJolly");
    check(prop("handStatus", "hidden") === false, "dopo la scelta del Matto la riga sopra la mano non torna");
    check(created.some((e) => e.dataset && e.dataset.card === "*M1" && e["attr:aria-label"] === "Matto, giocato come Jolly"),
          "sul tavolo il Matto non dice come e' stato giocato");
    const plays = game.currentTrick.length ? game.currentTrick : (game.lastTrick ? game.lastTrick.plays : []);
    check(plays.some((p) => p.card === "*M1" && p.as === "J"), "il Matto non e' stato giocato come Jolly");
    check(prop("mattoPanel", "hidden") === true, "dopo la scelta il riquadro del Matto resta aperto");
  }

  // Briscola diversa: il seme del round si legge al centro e sopra la mano.
  const trumpSnap = table.snapshotFor(game.players[me].id);
  Object.assign(trumpSnap.game, { phase: "bidding", trick: [], last_trick: null, legal_bids: [0, 1], legal_cards: [] });
  trumpSnap.game.round = { ...trumpSnap.game.round, modifier: "trump_S", trump: "S" };
  offlineHandlers.onMessage(trumpSnap);
  const centerHtml = String(prop("tableCenter", "innerHTML"));
  check(centerHtml.includes("✦ Briscola diversa") && centerHtml.includes("questo round la briscola è") && centerHtml.includes("♠"),
        `al centro con la briscola diversa: ${centerHtml}`);
  const trumpHint = String(prop("handStatus", "innerHTML"));
  check(trumpHint.includes("✦ <b>Briscola diversa</b>: questo round la briscola è") && trumpHint.includes("♠"),
        `sopra la mano con la briscola diversa: ${trumpHint}`);

  // Fine round con prima e ultima presa: il premio si vede, e si spiega.
  const snap = table.snapshotFor(game.players[me].id);
  snap.game.phase = "round_over";
  snap.game.trick = [];
  snap.game.last_trick = null;
  snap.game.round.modifier = "first_last";
  snap.game.last_result = {
    round: snap.game.round.number,
    rows: [
      { name: "Mario", bid: 1, tricks: 1, delta: 20, total: 20, bonus: 5 },
      { name: "Bot", bid: 0, tricks: 1, delta: 1, total: 1, bonus: 0 },
    ],
  };
  created.length = 0;
  offlineHandlers.onMessage(snap);
  check(prop("resultOverlay", "hidden") === false, "il riquadro di fine round non compare");
  check(String(prop("resultTitle", "textContent")).endsWith("· Prima e ultima presa"), `titolo del round: ${prop("resultTitle", "textContent")}`);
  check(created.some((e) => String(e.innerHTML).includes('<span class="bonus">★+5</span>')), "nella tabella del round manca il premio");
  check(String(prop("resultHint", "textContent")).startsWith("★ punti della prima e ultima presa"), `nota: ${prop("resultHint", "textContent")}`);

  click("btnLeave");
  check(prop("screenHome", "hidden") === false, "«Esci» dalla Partita speciale non torna alla home");

  // La prossima Partita speciale riparte dalle scelte dell'ultima volta.
  click("btnSpecialGame");
  check(await until(() => prop("screenLobby", "hidden") === false), "la seconda Partita speciale non parte");
  check(JSON.stringify(offlineLink.table.special?.cards) === '["F","M"]', "la Partita speciale non riparte dalle ultime scelte");
  click("btnLeave");

  // La partita contro i bot di sempre non ha niente di tutto questo.
  click("btnBots");
  check(await until(() => prop("screenLobby", "hidden") === false), "«Partita contro i bot» non porta alla lobby");
  check(prop("specialControls", "hidden") === true && offlineLink.table.special === null, "la partita classica ha le scelte speciali");
  click("btnLeave");
}

function renderCampaignAgain() {
  click("btnCampHome");
  click("btnCampaign");
}

if (failures.length) {
  console.error(`${failures.length} controlli falliti su ${checks}:`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`app.mjs: ${checks} controlli ok`);
process.exit(0);
