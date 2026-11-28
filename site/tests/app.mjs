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
  documentElement: ghost(),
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
define("history", { replaceState() {} });
define("Peer", class {});
define("requestAnimationFrame", (fn) => setTimeout(fn, 0));

define("I18N", createRequire(import.meta.url)("../../web/i18n.js"));

// Il trasporto finto: i messaggi dell'app vanno dritti al tavolo, quelli del
// tavolo dritti all'app.
const { Table, handleClientMessage } = await import("../js/room.js");
const bots = await import("../js/bots.js");

const table = new Table("ABCD");
let appHandlers = null;
const session = { playerId: null, sink: (msg) => appHandlers && appHandlers.onMessage(msg) };
const deliver = (msg) => session.sink(msg);

window.TRANS_TRANSPORT = {
  create(handlers) {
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
check(prop("playerOverlay", "hidden") === false && prop("playerName", "textContent") === "Anna",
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

if (failures.length) {
  console.error(`${failures.length} controlli falliti su ${checks}:`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`app.mjs: ${checks} controlli ok`);
process.exit(0);
