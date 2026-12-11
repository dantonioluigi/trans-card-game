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
// La sfida del giorno, quando il test la carica: il suo tavolo vero. Le mani
// si fotografano appena il tavolo parte, prima che un bot giochi.
let dailyModule = null;
let dailyHandlers = null;
let dailyLink = null;
const dailyDeals = [];

window.TRANS_TRANSPORT = {
  create(handlers) {
    if (handlers.daily && dailyModule) {
      dailyHandlers = handlers;
      const link = dailyModule.dailyTable(handlers, handlers.daily);
      dailyLink = {
        get table() { return link.table; },
        send(msg) {
          link.send(msg);
          if (msg && msg.type === "join" && link.table.game) dailyDeals.push(link.table.game.players.map((p) => [...p.hand]));
        },
        close() { link.close(); },
      };
      return dailyLink;
    }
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
// Tornando in home dal link, il codice e' gia' scritto e la riga per entrare e' aperta.
check(prop("joinRow", "hidden") === false && prop("friendsActions", "hidden") === true && prop("codeJoin", "value") === "ABCD",
      `home dopo il link: riga ${prop("joinRow", "hidden")}, codice ${prop("codeJoin", "value")}`);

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
  // Con un'altra persona al tavolo c'e' la chat: solo frasi pronte.
  check(prop("btnChat", "hidden") === false, "con Anna al tavolo manca il pulsante della chat");

  // In partita Anna manda una frase: una nuvoletta sul suo posto, e nel diario il
  // suo nome apre il riquadro. Il testo libero di un client vecchio non passa.
  created.length = 0;
  annaSays({ type: "chat", text: "brutta frase" });
  check(!created.some((s) => String(s.textContent).includes("brutta frase")), "il testo libero e' arrivato al tavolo");
  annaSays({ type: "chat", say: "ops", text: "Oops!" });
  const name = created.find((s) => s.className === "chat-who");
  check(name && name.textContent === "Anna:", "nel diario il nome di Anna non apre il suo riquadro");
  check(created.some((s) => s.textContent === " Ops!"), "la frase di Anna non compare nel diario");
  const bubble = created.find((s) => typeof s.className === "string" && s.className.startsWith("bubble"));
  check(bubble && created.some((s) => s.className === "sr-only" && s.textContent === "Anna: ")
        && created.some((s) => s.textContent === "Ops!"), "la frase di Anna non compare in una nuvoletta");
  // Lo stato arriva di nuovo (una mossa, un rientro): la stessa frase non fa un'altra nuvoletta.
  created.length = 0;
  table.broadcast();
  check(!created.some((s) => typeof s.className === "string" && s.className.startsWith("bubble")),
        "la stessa frase rifa' la nuvoletta a ogni stato");
  name.onclick();
  check(prop("btnExclude", "hidden") === false, "chi ha creato il tavolo non vede «Escludi dal tavolo»");
  check(prop("btnBlock", "textContent") === "Nascondi i suoi messaggi", "manca «Nascondi i suoi messaggi»");

  // Nascondere vale solo qui: il messaggio sparisce dal diario, la chat del tavolo resta.
  created.length = 0;
  click("btnBlock");
  check(prop("playerOverlay", "hidden") === true, "dopo «Nascondi» il riquadro resta aperto");
  check(!created.some((s) => s.textContent === " Ops!"), "dopo «Nascondi» il messaggio di Anna si vede ancora");
  check(JSON.parse(localStore.get("trans.blocked") || "[]").includes(annaId), "la scelta di nascondere non resta sul dispositivo");
  check(table.chat.length === 1, "nascondere ha toccato la chat degli altri");
  // Le sue frasi nuove non fanno piu' nuvolette, qui.
  await sleep(1050);
  created.length = 0;
  annaSays({ type: "chat", say: "grazie" });
  check(table.chat.length === 2 && !created.some((s) => typeof s.className === "string" && s.className.startsWith("bubble")),
        "dopo «Nascondi» le frasi di Anna fanno ancora nuvolette");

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
  check(text.includes("Anna") && text.includes("Ops!") && text.includes("Grazie!") && text.includes("ABCD"),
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

  // Le mie frasi: si scelgono nel riquadro della chat, e partono con l'id.
  click("btnChat");
  check(prop("chatOverlay", "hidden") === false, "il pulsante della chat non apre le frasi");
  const phrases = created.filter((s) => typeof s.className === "string" && s.className.startsWith("ghost say"));
  check(phrases.length === 32, `nel riquadro della chat ci sono ${phrases.length} frasi ed emoji, non 32`);
  const hello = phrases.find((s) => s.textContent === "Ciao a tutti!");
  created.length = 0;
  hello.onclick();
  check(prop("chatOverlay", "hidden") === true, "mandata la frase, il riquadro della chat resta aperto");
  check(table.chat.at(-1)?.say === "ciao" && table.chat.at(-1)?.name === "Luigi", "la mia frase non arriva al tavolo");
  // I miei messaggi non hanno il pulsante: non ci si segnala da soli.
  check(created.some((s) => s.textContent === "Luigi:") && !created.some((s) => s.className === "chat-who"),
        "il mio nome nel diario apre il riquadro per segnalarmi");
  // Una seconda frase subito dopo non arriva al tavolo: l'host la scarta.
  const sent = table.chat.length;
  click("btnChat");
  created.filter((s) => typeof s.className === "string" && s.className === "ghost say emoji")[0].onclick();
  check(table.chat.length === sent, "due frasi di fila sono partite entrambe");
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

{
  // Chi ha vinto si legge per bene, nella schermata e nel diario, anche in inglese:
  // "Vince Anna con 113 punti", non "Vince Anna (113 punti)". Le carte del diario
  // come sul tavolo: "9♣", non "9C".
  const diary = () => {
    created.length = 0;
    table.broadcast();
    return created.map((s) => s.textContent).filter((text) => typeof text === "string");
  };
  const [first, second] = table.game.standings();
  const best = first.score;
  let lines = diary();
  check(prop("endWinner", "textContent") === `Vince ${first.name} con ${best} punti`,
    `vincitore scritto male: ${prop("endWinner", "textContent")}`);
  check(lines.includes(`Partita finita. Vince ${first.name} con ${best} punti.`),
    `nel diario manca la riga del vincitore: ${lines.filter((l) => l.startsWith("Partita finita")).join(" | ")}`);
  check(lines.some((l) => / gioca (10|[2-9JQKA])[♥♦♣♠]\uFE0E\.$/.test(l)), "nel diario non c'e' nessuna carta col seme");
  check(!lines.some((l) => / gioca (10|[2-9JQKA])[HDCS]\.$/.test(l)), "nel diario ci sono ancora i codici delle carte");

  I18N.toggle();
  lines = diary();
  check(prop("endWinner", "textContent") === `${first.name} wins with ${best} points`,
    `vincitore in inglese: ${prop("endWinner", "textContent")}`);
  check(lines.includes(`Game over. ${first.name} wins with ${best} points.`), "nel diario inglese manca la riga del vincitore");
  check(!lines.some((l) => l.includes("punti")), "nel diario inglese c'e' ancora «punti»");

  // Un pareggio: due nomi e il verbo al plurale, in tutte e due le lingue.
  const tied = table.game.players.find((p) => p.name === second.name);
  const before = tied.score;
  tied.score = best;
  lines = diary();
  const pair = [first.name, second.name].sort((a, b) => table.game.standings().findIndex((p) => p.name === a)
    - table.game.standings().findIndex((p) => p.name === b));
  check(prop("endWinner", "textContent") === `${pair[0]} and ${pair[1]} win with ${best} points`,
    `pareggio in inglese: ${prop("endWinner", "textContent")}`);
  I18N.toggle();
  diary();
  check(prop("endWinner", "textContent") === `Vincono ${pair[0]} e ${pair[1]} con ${best} punti`,
    `pareggio in italiano: ${prop("endWinner", "textContent")}`);
  tied.score = before;
  table.broadcast();
}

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
  // Chi non ha mai giocato: capitolo 1, nessuna stella, il pulsante dice «Inizia».
  localStore.delete("trans.campaign");
  loc.hash = "";
  loadApp();
  await sleep(10);
  check(prop("campaignChapter", "textContent") === "Capitolo 1 di 5" && prop("campaignMini", "textContent") === "0 stelle su 90"
        && prop("campaignCta", "textContent") === "Inizia",
        `campagna nuova in home: ${prop("campaignChapter", "textContent")} / ${prop("campaignMini", "textContent")} / ${prop("campaignCta", "textContent")}`);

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
  check(prop("campaignMini", "textContent") === "12 stelle su 90" && prop("campaignCta", "textContent") === "Continua",
        `avanzamento in home: ${prop("campaignMini", "textContent")} / ${prop("campaignCta", "textContent")}`);
  check(prop("campaignChapter", "textContent") === "Capitolo 1 di 5" && prop("campaignNext", "textContent") === "Missione 2 · L'impiccato",
        `missione da giocare in home: ${prop("campaignChapter", "textContent")} / ${prop("campaignNext", "textContent")}`);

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
  check(!created.some((s) => ["Tavolo bordeaux", "Carte con le figure"].includes(s.textContent)), "in Personalizza c'e' un premio non ancora sbloccato");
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
  // Le tre stelle (obiettivo e due bonus) accese come quelle salvate, la classifica
  // con te in evidenza, e un solo pulsante d'oro: avanti se vinta, «Riprova» se persa.
  const starRows = created.filter((s) => /^(lit )?s[123]$/.test(s.className)).slice(-3);
  check(starRows.length === 3 && starRows.map((s) => s.className.startsWith("lit ")).join() === [saved.done, ...saved.stars].join(),
        `stelle all'esito: ${starRows.map((s) => s.className)} invece di ${[saved.done, ...saved.stars]}`);
  const rankRows = created.filter((s) => /^<span>\d+\. /.test(s.innerHTML));
  const lastRank = rankRows.slice(rankRows.findLastIndex((s) => s.innerHTML.startsWith("<span>1. ")));
  check(lastRank.length > 1 && lastRank.filter((s) => s.className === "me").map((s) => s.innerHTML.includes(". Luigi<")).join() === "true",
        `classifica all'esito senza te in evidenza: ${lastRank.map((s) => s.className + " " + s.innerHTML)}`);
  check(prop("btnCampNext", "className") === (saved.done ? "primary" : "ghost")
        && prop("btnCampRetry", "className") === (saved.done ? "ghost" : "primary"),
        `pulsante d'oro all'esito: avanti ${prop("btnCampNext", "className")}, riprova ${prop("btnCampRetry", "className")}`);

  check(String(prop("goalsNote", "textContent")).startsWith("★ = riuscito"), "durante la missione il riquadro aperto non si aggiorna");

  // Chiudere il torneo sblocca un titolo e un panno: all'esito si vede il panno,
  // che e' il premio piu' bello da guardare, con i nomi di tutti e due.
  const keep = ["trans.campaign", "trans.look"].map((k) => [k, localStore.get(k)]);
  const almost = JSON.parse(localStore.get("trans.campaign"));
  for (const m of campaignModule.MISSIONS.filter((m) => m.chapter === "torneo")) {
    almost.missions[m.id] = { done: true, stars: [false, false], best: 30, tries: 1 };
  }
  delete almost.missions["mani-pulite"];
  localStore.set("trans.campaign", JSON.stringify(almost));
  // Persa: niente premio, la prossima resta li' accanto ma l'oro va a «Riprova».
  campaignHandlers.onMessage({ type: "campaign_result", mission: "mani-pulite", goal: false, stars: [false, false], score: 5, margin: -20, won: false });
  check(prop("campResultPrize", "hidden") === true && prop("btnCampNext", "hidden") === false
        && prop("btnCampNext", "className") === "ghost" && prop("btnCampRetry", "className") === "primary",
        `missione persa: premio nascosto ${prop("campResultPrize", "hidden")}, avanti ${prop("btnCampNext", "className")}, riprova ${prop("btnCampRetry", "className")}`);
  campaignHandlers.onMessage({ type: "campaign_result", mission: "mani-pulite", goal: true, stars: [false, false], score: 30, margin: 1, won: true });
  check(prop("campResultPrize", "hidden") === false && prop("campResultKicker", "textContent") === "Hai sbloccato"
        && prop("campResultUnlocked", "textContent") === "Campione del torneo, Tavolo bordeaux",
        `premio all'esito: ${prop("campResultKicker", "textContent")} / ${prop("campResultUnlocked", "textContent")}`);
  check(String(prop("campResultArt", "innerHTML")).includes('class="won-art won-felt" data-felt="bordeaux"'),
        `il premio mostrato non e' il panno: ${prop("campResultArt", "innerHTML")}`);
  check(prop("btnCampNext", "className") === "primary" && prop("btnCampRetry", "className") === "ghost",
        `missione vinta: avanti ${prop("btnCampNext", "className")}, riprova ${prop("btnCampRetry", "className")}`);
  for (const [k, v] of keep) v === undefined ? localStore.delete(k) : localStore.set(k, v);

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
  check(prop("campaignMini", "textContent") === "90 stelle su 90" && prop("campaignChapter", "textContent") === "Capitolo 5 di 5",
        `dopo lo sblocco la home mostra ancora i vecchi progressi: ${prop("campaignMini", "textContent")} / ${prop("campaignChapter", "textContent")}`);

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
  // Re, donne e fanti portano la figura (si vede solo col mazzo delle figure); le altre carte no.
  const queen = marked.find((s) => s.dataset.card === "QS");
  const ace = marked.find((s) => s.dataset.card === "AS");
  check(queen && queen.className.split(" ").includes("court") && String(queen.innerHTML).includes('href="#fig-Q"')
        && String(queen.innerHTML).includes('href="#fig-medal-S"'), `la donna di picche non ha la figura: ${queen && queen.innerHTML}`);
  check(ace && !ace.className.split(" ").includes("court") && !String(ace.innerHTML).includes("figure"),
        "l'asso ha la figura come le carte di corte");
  const others = created.filter((s) => s.dataset && /^[2-9JQKA1]/.test(s.dataset.card || "") && !["AS", "QS"].includes(s.dataset.card));
  check(others.length > 0 && others.every((s) => !s.className.split(" ").includes("task")), "il sigillo finisce anche su carte che non sono del compito");
  click("btnLeave");
  check(prop("screenCampaign", "hidden") === false, "«Esci» dai compiti non torna alla campagna");

  // Vinto il gran finale non c'e' una prossima missione, e «Riprova» non e' d'oro.
  created.length = 0;
  renderCampaignAgain();
  const last = campaignModule.MISSIONS[campaignModule.MISSIONS.length - 1];
  created.filter((s) => typeof s.className === "string" && s.className.startsWith("camp-mission")).find((c) => String(c.innerHTML).includes("Il gran finale")).onclick();
  click("btnMissionStart");
  check(await until(() => prop("screenGame", "hidden") === false), "il gran finale non parte");
  campaignHandlers.onMessage({ type: "campaign_result", mission: last.id, goal: true, stars: [true, true], score: 90, margin: 30, won: true });
  check(prop("campResultOverlay", "hidden") === false && prop("btnCampNext", "hidden") === true && prop("btnCampRetry", "className") === "ghost",
        `dopo il gran finale: prossima nascosta ${prop("btnCampNext", "hidden")}, riprova ${prop("btnCampRetry", "className")}`);
  click("btnCampBack");
  check(prop("screenCampaign", "hidden") === false, "dopo il gran finale «Campagna» non torna alla campagna");

  // La sessantesima stella sblocca le figure: all'esito il re disegnato, poi il mazzo in Personalizza.
  const before60 = ["trans.campaign", "trans.look"].map((k) => [k, localStore.get(k)]);
  const fiftyNine = campaignModule.completeProgress();
  let off = campaignModule.STAR_TOTAL - 59;
  for (const m of campaignModule.MISSIONS) for (let i = 0; i < 2; i++) if (off > 0) { fiftyNine.missions[m.id].stars[i] = false; off--; }
  localStore.set("trans.campaign", JSON.stringify(fiftyNine));
  check(stars() === 59, `stelle prima della sessantesima: ${stars()}`);
  created.length = 0;
  renderCampaignAgain();
  const first = campaignModule.MISSIONS[0];
  created.filter((s) => typeof s.className === "string" && s.className.startsWith("camp-mission")).find((c) => String(c.innerHTML).includes(first.title[0])).onclick();
  click("btnMissionStart");
  check(await until(() => prop("screenGame", "hidden") === false), "la missione della sessantesima stella non parte");
  campaignHandlers.onMessage({ type: "campaign_result", mission: first.id, goal: true, stars: [true, false], score: 40, margin: 5, won: true });
  check(stars() === 60 && prop("campResultUnlocked", "textContent") === "Carte con le figure",
        `con 60 stelle: ${stars()} / ${prop("campResultUnlocked", "textContent")}`);
  check(String(prop("campResultArt", "innerHTML")).includes('data-style="figure"') && String(prop("campResultArt", "innerHTML")).includes('href="#fig-K"'),
        `il premio delle figure non mostra il re disegnato: ${prop("campResultArt", "innerHTML")}`);
  click("btnCampBack");
  created.length = 0;
  click("btnStyle");
  const figureButton = created.filter((s) => s.textContent === "Carte con le figure").pop();
  check(!!figureButton, "con 60 stelle in Personalizza manca il mazzo con le figure");
  if (figureButton) figureButton.onclick();
  check(rootStore.dataset.cards === "figure" && JSON.parse(localStore.get("trans.look") || "{}").cards === "figure",
        `il mazzo con le figure non si applica: ${rootStore.dataset.cards} / ${localStore.get("trans.look")}`);
  click("btnCloseStyle");
  for (const [k, v] of before60) v === undefined ? localStore.delete(k) : localStore.set(k, v);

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
  // «Ho un codice» apre la riga del codice al posto dei due pulsanti; la × la richiude.
  click("btnHaveCode");
  check(prop("joinRow", "hidden") === false && prop("friendsActions", "hidden") === true, "«Ho un codice» non apre la riga del codice");
  click("btnJoinBack");
  check(prop("joinRow", "hidden") === true && prop("friendsActions", "hidden") === false, "la × non richiude la riga del codice");
  // Un errore si vede come errore; la conferma di una copia no (piu' sotto, la sfida del giorno).
  element("playerName").value = "";
  click("btnJoin");
  check(prop("toast", "textContent") === "Scrivi il tuo nome." && prop("toast", "className") === "toast error",
        `nome mancante: ${prop("toast", "textContent")} / ${prop("toast", "className")}`);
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
  check(prop("btnChat", "hidden") === true, "contro i soli bot c'e' il pulsante della chat");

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

/* ------------------------------------------------------- sfida del giorno */

{
  // Col server Python il modulo non c'e': niente riquadro in home.
  localStore.delete("trans.daily");
  localStore.delete("trans.challenges");
  await openOnHome();
  check(prop("dailyPanel", "hidden") === true, "senza il modulo della sfida il riquadro in home c'e' lo stesso");

  dailyModule = await import("../js/daily.js"); // mette window.TRANS_DAILY
  const D = dailyModule;
  const today = D.dateKey();
  const month = today.slice(0, 7);
  const monthName = new Intl.DateTimeFormat("it", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));
  const Month = monthName[0].toUpperCase() + monthName.slice(1);

  // Dati rovinati in memoria: la home si apre lo stesso, da zero.
  localStore.set("trans.daily", "{rotto");
  localStore.set("trans.challenges", "[1,2");
  await openOnHome();
  check(prop("dailyPanel", "hidden") === false, "in home manca la sfida del giorno");
  check(prop("dailySlipDay", "textContent") === String(Number(today.slice(8))), `il foglietto non ha la data di oggi: ${prop("dailySlipDay", "textContent")}`);
  check(prop("dailyNew", "hidden") === false, "prima di giocare manca «Nuova»");
  check(prop("dailyMini", "textContent") === `${Month}: 0 di 7 per il bronzo`, `come va il mese in home: ${prop("dailyMini", "textContent")}`);

  // La schermata: il biglietto si prepara (qui senza worker, nella pagina), poi si gioca.
  created.length = 0;
  click("btnDaily");
  check(prop("screenDaily", "hidden") === false && prop("screenHome", "hidden") === true, "«Sfida del giorno» non apre la sua schermata");
  check(prop("ticketWait", "hidden") === false && prop("btnDailyPlay", "disabled") === true, "mentre si prepara la sfida si puo' gia' giocare");
  check(await until(() => prop("ticketWait", "hidden") === true, 60000), "la sfida di oggi non arriva");
  const saved = JSON.parse(localStore.get("trans.challenges") || "{}");
  const spec = D.challengeFor(today);
  check(JSON.stringify(saved[today]) === JSON.stringify(spec), "la sfida preparata nella pagina non e' quella di tutti");
  const mission = D.dailyMission(spec);
  check(prop("ticketTitle", "textContent") === mission.title[0], `titolo del biglietto: ${prop("ticketTitle", "textContent")}`);
  check(prop("btnDailyPlay", "disabled") === false && prop("btnDailyPlay", "textContent") === "Gioca la sfida", "il biglietto pronto non si gioca");
  // Il calendario si disegna mentre la sfida si prepara e di nuovo quando arriva: conta l'ultimo.
  const drawn = created.filter((s) => typeof s.className === "string" && /^day( |$)/.test(s.className));
  check(drawn.length === 2 * D.monthDays(month).length, `giorni nel calendario: ${drawn.length}`);
  const days = drawn.slice(-D.monthDays(month).length);
  check(days.filter((d) => d.className.includes("today")).length === 1 && days.find((d) => d.className.includes("today")).className.includes("selected"),
        "nel calendario oggi non e' evidenziato e scelto");
  check(days.filter((d) => d.disabled === true).length === D.monthDays(month).filter((d) => d > today).length,
        "i giorni dopo oggi si possono scegliere");

  // Una partita vera, fino all'esito: si salva subito, una casella per round.
  dailyDeals.length = 0;
  click("btnDailyPlay");
  check(await until(() => prop("screenGame", "hidden") === false), "la sfida non parte");
  check(String(prop("chipGoal", "textContent")).startsWith("🎯 " + mission.goal.text[0]), `obiettivo in alto: ${prop("chipGoal", "textContent")}`);
  const prep = D.prepare(D.format(today, spec.k));
  check(JSON.stringify(dailyDeals[0]) === JSON.stringify(prep.hands[0]), "al tavolo le carte non sono quelle della sfida");
  let guard = 0;
  while (!dailyLink.table.game.isOver) {
    if (++guard > 5000) throw new Error("la sfida non finisce");
    const game = dailyLink.table.game;
    if (game.phase === "round_over") { dailyLink.send({ type: "next_round" }); continue; }
    bots.act(game, game.currentActor());
    dailyLink.table.broadcast();
  }
  check(await until(() => prop("campResultOverlay", "hidden") === false), "a fine sfida non compare l'esito");
  const record = () => JSON.parse(localStore.get("trans.daily") || "{}");
  const day = record().days && record().days[today];
  check(day && day.tries === 1 && day.best && day.best.squares.length === spec.schedule.length, `sfida non salvata: ${JSON.stringify(day)}`);
  check(prop("campResultTitle", "textContent") === (day.done ? "Sfida riuscita!" : "Sfida non riuscita"), "il titolo dell'esito non e' quello salvato");
  check(prop("btnCampShare", "hidden") === false && prop("btnDailyBack", "hidden") === false
        && prop("btnCampNext", "hidden") === true && prop("btnCampBack", "hidden") === true, "i pulsanti dell'esito sono quelli della campagna");

  // Condividere: menu del telefono se c'e', se no si copia (e chiudere il menu non copia).
  const copied = [];
  const shared = [];
  navigator.clipboard = { writeText: async (text) => { copied.push(text); } };
  click("btnCampShare");
  await sleep(5);
  const text = D.shareText(today, record().days[today].best, "it");
  check(copied.length === 1 && copied[0] === text && text.startsWith("Dichiaro · "), `testo copiato: ${copied}`);
  check(prop("toast", "textContent") === "Risultato copiato: incollalo dove vuoi.", "copiando non si dice niente");
  check(prop("toast", "className") === "toast", `la copia riuscita ha il colore di un errore: ${prop("toast", "className")}`);
  navigator.share = async (data) => { shared.push(data.text); };
  click("btnCampShare");
  await sleep(5);
  check(shared.length === 1 && shared[0] === text && copied.length === 1, "col menu del telefono si copia anche");
  navigator.share = async () => { throw Object.assign(new Error("chiuso"), { name: "AbortError" }); };
  click("btnCampShare");
  await sleep(5);
  check(copied.length === 1, "chiudendo il menu senza scegliere il risultato si copia lo stesso");
  navigator.share = async () => { throw new Error("non va"); };
  click("btnCampShare");
  await sleep(5);
  check(copied.length === 2, "se il menu non va non si copia");
  delete navigator.share;

  // Riprova: stesse carte. Col settimo giorno riuscito del mese arriva il bronzo.
  const others = D.monthDays(month).filter((d) => d !== today).slice(0, 6);
  localStore.set("trans.daily", JSON.stringify({
    v: 1, earned: {},
    // Oggi conta come non riuscita (la partita qui sopra e' a caso): il settimo giorno e' quello che arriva.
    days: {
      ...Object.fromEntries(others.map((d) => [d, { done: true, stars: [false, false], tries: 1, best: { stars: 1, score: 10, squares: [true] } }])),
      [today]: { ...record().days[today], done: false, stars: [false, false] },
    },
  }));
  click("btnCampRetry");
  check(await until(() => dailyDeals.length === 2), "«Riprova» non riparte dalla sfida");
  check(JSON.stringify(dailyDeals[1]) === JSON.stringify(dailyDeals[0]), "riprovando le carte cambiano");
  created.length = 0;
  dailyHandlers.onMessage({
    type: "campaign_result", mission: mission.id, goal: true, stars: [true, false], score: 40, margin: 6, won: true,
    squares: spec.schedule.map(() => true),
  });
  check(prop("campResultPrize", "hidden") === false && prop("campResultKicker", "textContent") === "Nuovo distintivo"
        && prop("campResultUnlocked", "textContent") === `Bronzo di ${monthName}` && String(prop("campResultArt", "innerHTML")).includes("<svg"),
        `distintivo all'esito: ${prop("campResultKicker", "textContent")} / ${prop("campResultUnlocked", "textContent")}`);
  check(prop("btnCampShare", "className") !== "ghost" && prop("btnCampRetry", "className") === "ghost",
        "nella sfida il pulsante d'oro non e' «Condividi»");
  check(record().earned[month] && record().earned[month].bronzo === today && record().days[today].tries === 2, "il bronzo non e' stato salvato");
  // Anche persa, nella sfida il pulsante d'oro resta «Condividi».
  dailyHandlers.onMessage({
    type: "campaign_result", mission: mission.id, goal: false, stars: [false, false], score: 0, margin: -20, won: false,
    squares: spec.schedule.map(() => false),
  });
  check(prop("campResultTitle", "textContent") === "Sfida non riuscita" && prop("campResultPrize", "hidden") === true
        && prop("btnCampRetry", "className") === "ghost", `sfida persa: ${prop("campResultTitle", "textContent")}, riprova ${prop("btnCampRetry", "className")}`);

  // Indietro alla sfida: "Riprova", e il risultato da condividere.
  created.length = 0;
  click("btnDailyBack");
  check(prop("screenDaily", "hidden") === false && prop("campResultOverlay", "hidden") === true, "dall'esito non si torna alla sfida");
  check(prop("btnDailyPlay", "textContent") === "Riprova", "dopo aver giocato il biglietto non dice «Riprova»");
  check(prop("dailyShare", "hidden") === false && prop("dailyShareText", "textContent") === D.shareText(today, record().days[today].best, "it"),
        "nella schermata manca il risultato da condividere");
  check(prop("dailyNext", "textContent") === `${Month}: 7 di 15 per l'argento`, `distintivo da prendere: ${prop("dailyNext", "textContent")}`);

  // "Esci" durante la sfida riporta alla sfida, non alla campagna.
  click("btnDailyPlay");
  check(await until(() => dailyDeals.length === 3 && prop("screenGame", "hidden") === false), "dal biglietto non si riprova");
  click("btnLeave");
  check(prop("screenDaily", "hidden") === false && prop("screenCampaign", "hidden") === true, "«Esci» dalla sfida non torna alla sfida");

  // La bacheca: dodici mesi, quello in corso col bronzo, e si chiude con Esc.
  created.length = 0;
  click("btnBadges");
  check(prop("badgesOverlay", "hidden") === false, "«Distintivi» non si apre");
  const cells = created.filter((s) => typeof s.className === "string" && s.className.startsWith("badge-cell"));
  check(cells.length === 12, `mesi nella bacheca: ${cells.length}`);
  const here = cells[Number(month.slice(5)) - 1];
  check(here.className.split(" ").includes("bronzo") && here.className.includes("selected"), `il mese in corso nella bacheca: ${here.className}`);
  check(cells.slice(Number(month.slice(5))).every((c) => c.className.includes("future")), "i mesi che vengono non sono «da giocare»");
  check(prop("badgeName", "textContent") === `Bronzo di ${monthName}` && String(prop("badgeBig", "innerHTML")).includes("<svg"),
        `distintivo in grande: ${prop("badgeName", "textContent")}`);
  check(prop("badgesYear", "textContent") === today.slice(0, 4) && prop("btnYearNext", "disabled") === true, "l'anno della bacheca");
  for (const fn of listeners.keydown || []) fn({ key: "Escape", preventDefault() {} });
  check(prop("badgesOverlay", "hidden") === true, "Esc non chiude la bacheca");

  // In inglese il biglietto cambia lingua.
  I18N.setLang("en");
  check(prop("ticketTitle", "textContent") === mission.title[1] && prop("btnDailyPlay", "textContent") === "Try again", `il biglietto non passa all'inglese: ${prop("ticketTitle", "textContent")} / ${prop("btnDailyPlay", "textContent")} / ${mission.title[1]}`);
  I18N.setLang("it");

  // Se il salvataggio non riesce (memoria piena, navigazione privata) la sfida si
  // prepara una volta sola e si gioca lo stesso.
  const setItem = localStorage.setItem;
  localStorage.setItem = (k, v) => { if (k === "trans.challenges") throw new Error("QuotaExceededError"); setItem(k, v); };
  localStore.delete("trans.challenges");
  const compute = window.TRANS_DAILY.computeChallenge;
  let computed = 0;
  window.TRANS_DAILY.computeChallenge = (...args) => { computed++; return compute(...args); };
  await openOnHome();
  click("btnDaily");
  check(await until(() => prop("ticketWait", "hidden") === true, 60000), "senza salvataggio la sfida non arriva");
  await sleep(300);
  check(computed === 1 && prop("ticketWait", "hidden") === true && prop("btnDailyPlay", "disabled") === false,
        `senza salvataggio la sfida si rifa' di continuo: ${computed} volte`);
  window.TRANS_DAILY.computeChallenge = compute;
  localStorage.setItem = setItem;
  localStore.set("trans.challenges", JSON.stringify({ [today]: spec })); // per le copie dell'app aperte prima

  // In home: oggi giocato, niente piu' «Nuova».
  click("btnDailyHome");
  check(prop("screenHome", "hidden") === false && prop("dailyNew", "hidden") === true, "dopo aver giocato in home resta «Nuova»");
  check(prop("dailyMini", "textContent") === `${Month}: 7 di 15 per l'argento`, `come va il mese dopo il bronzo: ${prop("dailyMini", "textContent")}`);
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
