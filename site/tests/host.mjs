/* L'host peer-to-peer con un finto PeerJS: ospiti che inondano, messaggi enormi,
 * troppe connessioni, furto di un posto via rete.
 *
 * WebRTC e' solo il tubo, ma i limiti vivono nel codice che sta fra il tubo e il
 * tavolo (hostTable in net-p2p.js): e' quel cablaggio che si prova qui.
 *
 *   node site/tests/host.mjs
 */

let checks = 0;
const failures = [];
function check(condition, message) {
  checks++;
  if (!condition) failures.push(message);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------ finto browser */

class Emitter {
  constructor() {
    this.handlers = {};
  }
  on(event, fn) {
    (this.handlers[event] ||= []).push(fn);
  }
  emit(event, ...args) {
    for (const fn of this.handlers[event] || []) fn(...args);
  }
}

class FakePeer extends Emitter {
  constructor(id, options) {
    super();
    // L'host crea il Peer con un id, l'ospite solo con le opzioni.
    this.id = typeof id === "string" ? id : null;
    this.options = typeof id === "string" ? options : id;
    FakePeer.last = this;
    setTimeout(() => this.emit("open"), 0);
  }
  connect() {
    const conn = new FakeConn();
    FakePeer.lastConn = conn;
    setTimeout(() => conn.emit("open"), 0);
    return conn;
  }
  destroy() {
    this.destroyed = true;
  }
  reconnect() {}
}

class FakeConn extends Emitter {
  constructor() {
    super();
    this.open = true;
    this.sent = [];
    this.closed = false;
  }
  send(message) {
    this.sent.push(message);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    this.emit("close");
  }
  last(type) {
    return this.sent.findLast((m) => m && m.type === type) ?? null;
  }
}

globalThis.window = globalThis;
globalThis.location = { hostname: "gioco.example", port: "", search: "?broker=https://evil.example" };
globalThis.Peer = FakePeer;
const warnings = [];
console.warn = (...args) => warnings.push(args.join(" "));

const { PROTOCOL, MESSAGES } = await import("../js/net-p2p.js");

function openHost() {
  const received = [];
  const link = window.TRANS_TRANSPORT.create({
    onOpen: () => link.send({ type: "join", room: null, name: "Luigi", player_id: null, secret: null }),
    onMessage: (m) => received.push(m),
    onClose: () => {},
  });
  return { link, received, last: (t) => received.findLast((m) => m.type === t) ?? null };
}

async function connectGuest(name, extra = {}) {
  const conn = new FakeConn();
  FakePeer.last.emit("connection", conn);
  conn.emit("data", { type: "join", name, proto: PROTOCOL, ...extra });
  await sleep(5);
  return conn;
}

/* ---------------------------------------------------------------- scenari */

{
  const host = openHost();
  await sleep(20);
  check(host.last("welcome") !== null, "l'host non si e' seduto al suo tavolo");
  check(FakePeer.last.id.startsWith("trans-") && FakePeer.last.id.length === "trans-".length + 4,
        `id del peer inatteso: ${FakePeer.last.id}`);
  const hostId = host.last("welcome").player_id;
  // Il pagina e' pubblica e l'indirizzo contiene ?broker=: non deve cambiare il broker.
  check(FakePeer.last.options.host === undefined && FakePeer.last.options.secure === undefined,
        "un ?broker= nell'indirizzo ha cambiato il broker su una pagina pubblica");

  // Un ospite normale entra, parla, e non viene toccato dai limiti.
  const anna = await connectGuest("Anna");
  check(anna.last("welcome") !== null && anna.last("welcome").secret, "l'ospite non ha ricevuto benvenuto e segreto");
  for (let i = 0; i < 12; i++) anna.emit("data", { type: "chat", say: "ciao" });
  await sleep(10);
  check(!anna.closed, "un ospite che manda 12 frasi e' stato escluso");
  check(host.last("state").chat.filter((m) => m.say === "ciao").length === 1,
        "12 frasi di fila sono passate tutte: manca la frase al secondo");

  // Furto di posto via rete: Bob ha visto l'id dell'host in uno stato, ma non il segreto.
  const bob = await connectGuest("Bob", { player_id: hostId });
  check(bob.last("welcome") !== null && bob.last("welcome").player_id !== hostId,
        "Bob ha preso il posto dell'host con il solo id pubblico");
  check(bob.last("state")?.is_host === false, "Bob e' diventato host via rete");
  bob.emit("data", { type: "add_bot", level: "facile" });
  await sleep(10);
  check(bob.last("error")?.message.includes("solo chi ha creato"), "Bob ha potuto aggiungere un bot");
  const heard = host.received.length;
  anna.emit("data", { type: "chat", say: "pensare" });
  await sleep(10);
  check(host.received.length > heard, "l'host vero ha smesso di ricevere gli stati");

  // Il secondo join sulla stessa connessione non crea un posto fantasma.
  anna.emit("data", { type: "join", name: "Fantasma" });
  await sleep(10);
  check(anna.last("error")?.message.includes("gia' al tavolo"), "un secondo join e' stato accettato");

  // Un'inondazione chiude la connessione, e il posto passa a un bot.
  const flood = await connectGuest("Mallory");
  for (let i = 0; i < 200; i++) flood.emit("data", { type: "ping" });
  check(flood.closed, "200 messaggi di colpo non hanno chiuso la connessione");
  check(warnings.some((w) => w.includes("troppi messaggi")), "manca l'avviso di esclusione per frequenza");
  const before = flood.sent.length;
  flood.emit("data", { type: "chat", say: "ciao" });
  await sleep(10);
  check(flood.sent.length === before, "una connessione esclusa ha ricevuto risposte");

  // Un messaggio enorme chiude la connessione.
  const big = await connectGuest("Eve");
  big.emit("data", { type: "chat", text: "x".repeat(10_000) });
  check(big.closed, "un messaggio da 10000 caratteri non ha chiuso la connessione");
  check(warnings.some((w) => w.includes("troppo grande")), "manca l'avviso di esclusione per dimensione");

  // Un messaggio senza forma di oggetto viene ignorato senza rompere niente.
  anna.emit("data", "testo");
  anna.emit("data", 42);
  anna.emit("data", null);
  anna.emit("data", { type: 5 });
  await sleep(10);
  check(!anna.closed, "messaggi senza forma hanno chiuso una connessione che si comporta bene");

  host.link.close();
}

{
  // Versioni diverse al tavolo: chi non parla lo stesso "protocollo" viene
  // rifiutato con il motivo, senza sedersi, e smette di essere ascoltato.
  const host = openHost();
  await sleep(20);
  const seated = () => host.last("state").seats.length;
  const before = seated();

  const same = await connectGuest("Anna");
  check(same.last("welcome")?.proto === PROTOCOL, "il benvenuto non porta la versione del tavolo");
  check(seated() === before + 1, "un ospite della stessa versione non si e' seduto");

  // Fino alla rc6 il "join" non portava nessuna versione: vale 1, quindi e' piu' vecchia.
  const old = await connectGuest("Vecchio", { proto: undefined });
  check(old.last("welcome") === null, "un ospite senza versione si e' seduto");
  check(old.last("error")?.message === MESSAGES.guestOutdated && old.last("error")?.fatal === true,
        "all'ospite vecchio non e' stato detto di aggiornare");
  check(!old.closed, "l'ospite vecchio e' stato chiuso subito: la sua app scriverebbe 'l'host ha chiuso la stanza'");
  check(seated() === before + 1, "un ospite rifiutato ha preso un posto");

  // Rifiutato, non viene piu' ascoltato: ne' chat, ne' un secondo tentativo.
  const heard = host.received.length;
  old.emit("data", { type: "chat", say: "ciao" });
  old.emit("data", { type: "join", name: "Vecchio", proto: PROTOCOL });
  await sleep(10);
  check(host.received.length === heard && old.last("welcome") === null && old.sent.length === 1,
        "un ospite rifiutato ha continuato a essere ascoltato");

  const older = await connectGuest("Anziano", { proto: PROTOCOL - 1 });
  check(older.last("error")?.message === MESSAGES.guestOutdated, "una versione piu' bassa non e' stata rifiutata");

  // Una versione piu' nuova della nostra: ad aggiornare e' chi ha creato il tavolo.
  const newer = await connectGuest("Futuro", { proto: PROTOCOL + 1 });
  check(newer.last("welcome") === null && newer.last("error")?.message === MESSAGES.hostOutdated,
        "una versione piu' nuova non ha fatto dire all'host di aggiornare");

  // Una versione scritta in un altro modo non vale: e' un valore preso da fuori.
  const text = await connectGuest("Testo", { proto: String(PROTOCOL) });
  check(text.last("welcome") === null && text.last("error")?.message === MESSAGES.guestOutdated,
        "una versione che non e' un numero e' stata accettata");

  check(seated() === before + 1, "gli ospiti rifiutati hanno preso posto");
  host.link.close();
}

{
  // L'host esclude un ospite: l'ospite riceve il motivo, definitivo, non viene piu'
  // ascoltato e, lasciato il tempo al motivo di arrivare, il collegamento si chiude.
  const host = openHost();
  await sleep(20);
  const anna = await connectGuest("Anna");
  const annaId = anna.last("welcome").player_id;
  anna.emit("data", { type: "chat", say: "ops" });
  await sleep(10);
  check(host.last("state").chat.some((m) => m.id === annaId), "la frase dell'ospite non e' arrivata all'host");
  host.link.send({ type: "remove_player", player_id: annaId });
  await sleep(10);
  check(anna.last("error")?.fatal === true && anna.last("error")?.message === "chi ha creato il tavolo ti ha escluso",
        "l'ospite escluso non ha ricevuto il motivo, definitivo");
  check(!anna.closed, "l'ospite escluso e' stato chiuso prima che il motivo potesse arrivare");
  check(host.last("state").seats.length === 1 && host.last("state").chat.length === 0,
        "dopo l'esclusione l'host vede ancora l'ospite o i suoi messaggi");
  await sleep(1050);
  anna.emit("data", { type: "chat", say: "ciao" });
  await sleep(10);
  check(host.last("state").chat.length === 0, "l'ospite escluso continua a scrivere in chat");
  await sleep(1600);
  check(anna.closed, "l'ospite escluso resta collegato");
  host.link.close();
}

{
  // Dal lato dell'ospite: la versione parte nel "join", e un host che non la
  // dichiara (fino alla rc6) o che ci rifiuta chiude la partita col suo motivo.
  const join = async () => {
    const out = { received: [], closed: null };
    const link = window.TRANS_TRANSPORT.create({
      room: "ABCD",
      onOpen: () => link.send({ type: "join", room: "ABCD", name: "Anna", player_id: null, secret: null }),
      onMessage: (m) => out.received.push(m),
      onClose: (reason) => { out.closed = reason; },
    });
    await sleep(20);
    out.conn = FakePeer.lastConn;
    out.hears = async (msg) => { out.conn.emit("data", msg); await sleep(10); };
    return out;
  };
  const welcome = { type: "welcome", room: "ABCD", player_id: "p1", secret: "s", name: "Anna" };

  let guest = await join();
  check(guest.conn.sent[0]?.type === "join" && guest.conn.sent[0].proto === PROTOCOL,
        "il join dell'ospite non porta la sua versione");
  await guest.hears({ ...welcome, proto: PROTOCOL });
  check(guest.received.some((m) => m.type === "welcome") && guest.closed === null,
        "un host della stessa versione non viene accettato");
  await guest.hears({ type: "error", message: "mossa non valida" });
  check(guest.received.some((m) => m.type === "error") && guest.closed === null,
        "un errore di gioco normale ha chiuso la partita");

  guest = await join();
  await guest.hears(welcome); // un host fino alla rc6: nessuna versione
  check(guest.closed?.fatal === true && guest.closed.message === MESSAGES.hostOutdated,
        "un host senza versione non e' stato riconosciuto come vecchio");
  check(!guest.received.some((m) => m.type === "welcome"), "l'app e' stata fatta entrare a un tavolo di una versione vecchia");

  guest = await join();
  await guest.hears({ type: "error", message: MESSAGES.guestOutdated, fatal: true });
  check(guest.closed?.fatal === true && guest.closed.message === MESSAGES.guestOutdated,
        "il rifiuto dell'host non e' arrivato come motivo della chiusura");
}

{
  // Troppe connessioni: oltre il tetto si chiude subito, senza seduta.
  const host = openHost();
  await sleep(20);
  const conns = [];
  for (let i = 0; i < 16; i++) {
    const conn = new FakeConn();
    FakePeer.last.emit("connection", conn);
    conns.push(conn);
  }
  const refused = conns.filter((c) => c.closed).length;
  check(refused === 4, `con 16 connessioni dovevano essere rifiutate 4, sono state ${refused}`);
  host.link.close();
}

{
  // Un host che chiude il tavolo non lascia timer: il processo puo' finire.
  const host = openHost();
  await sleep(20);
  host.link.close();
  check(FakePeer.last.destroyed === true, "chiudendo il tavolo il peer non e' stato distrutto");
}

if (failures.length) {
  console.error(`\n✗ ${failures.length} problemi su ${checks} controlli:\n`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`✓ host peer-to-peer con limiti — ${checks} controlli superati`);
