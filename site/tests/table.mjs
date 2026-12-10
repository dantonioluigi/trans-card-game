/* Test dell'arbitro peer-to-peer: un host e un ospite simulati contro lo
 * stesso Table, senza WebRTC di mezzo.
 *
 * WebRTC e' solo il tubo; le decisioni — chi puo' fare cosa, cosa vede
 * ciascuno — stanno tutte qui. Sono le stesse cose che tests/test_server.py
 * verifica sul server Python.
 *
 *   node site/tests/table.mjs
 */

import {
  BOT_NAMES, BOT_PLAY_DELAY, TRICK_PAUSE,
  Table, cleanName, handleClientMessage, localTable, newPlayerId, newRoomCode, newSecret, silentSessions,
} from "../js/room.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
const failures = [];

function check(condition, message) {
  checks++;
  if (!condition) failures.push(message);
}

/** Un giocatore collegato al tavolo: raccoglie quello che gli arriva. */
function makeSession(table, name, playerId = null, secret = null) {
  const inbox = [];
  const session = { playerId: null, sink: (msg) => inbox.push(msg) };
  const deliver = (msg) => inbox.push(msg);
  const send = (msg) => handleClientMessage(table, session, msg, deliver);
  return {
    session,
    inbox,
    send,
    join(joinName = name) {
      send({ type: "join", room: table.code, name: joinName, player_id: playerId, secret });
    },
    get id() {
      return session.playerId;
    },
    get secret() {
      return session.secret;
    },
    last(type) {
      for (let i = inbox.length - 1; i >= 0; i--) if (inbox[i].type === type) return inbox[i];
      return null;
    },
    errors() {
      return inbox.filter((m) => m.type === "error");
    },
  };
}

/* ------------------------------------------------------------------ lobby */

{
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  check(host.last("welcome") !== null, "l'host non ha ricevuto il benvenuto");
  check(table.hostId === host.id, "chi apre la stanza dovrebbe essere l'host");
  check(host.last("state").is_host === true, "lo stato non dice che e' host");

  const guest = makeSession(table, "Anna");
  guest.join();
  check(guest.last("state").is_host === false, "l'ospite non dovrebbe essere host");
  check(guest.last("state").seats.length === 2, "l'ospite non vede due posti");

  // Un ospite non comanda.
  guest.send({ type: "add_bot", level: "normale" });
  check(guest.errors().at(-1)?.message.includes("solo chi ha creato"),
        "un ospite ha potuto aggiungere un bot");
  guest.send({ type: "start" });
  check(guest.errors().at(-1)?.message.includes("solo chi ha creato"),
        "un ospite ha potuto far partire la partita");

  // Nomi uguali: si disambiguano.
  const twin = makeSession(table, "Luigi");
  twin.join();
  check(twin.last("welcome").name === "Luigi 2", "i nomi doppi non sono stati distinti");
}

/* ------------------------------------------------- privatezza e permessi */

{
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const guest = makeSession(table, "Anna");
  guest.join();
  host.send({ type: "start" });

  const hostHand = host.last("state").game.hand;
  const guestHand = guest.last("state").game.hand;
  check(hostHand.length === 7 && guestHand.length === 7, "mani non da 7 carte");
  check(hostHand.every((c) => !guestHand.includes(c)),
        "le due mani si sovrappongono: qualcuno vede le carte dell'altro");
  check(host.last("state").game.players.every((p) => p.hand === undefined),
        "lo stato contiene la mano di un altro giocatore");

  // A partita iniziata, senza bot al tavolo, non c'e' posto.
  const late = makeSession(table, "Tardi");
  late.join();
  check(late.errors().at(-1)?.message.includes("non ci sono posti liberi"),
        "senza posti liberi il ritardatario dovrebbe restare fuori");

  // Mosse fuori turno o fuori fase.
  host.send({ type: "play", card: "AH" });
  check(host.errors().at(-1)?.message.includes("momento di giocare"),
        "si e' potuto giocare durante le dichiarazioni");
  host.send({ type: "banana" });
  check(host.errors().at(-1)?.message.includes("sconosciuto"),
        "un messaggio inventato non e' stato rifiutato");
}

/* --------------------------------------------------------- partita intera */

{
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const guest = makeSession(table, "Anna");
  guest.join();
  host.send({ type: "add_bot", level: "esperto" });
  host.send({ type: "set_mode", mode: "fast" });
  host.send({ type: "start" });

  // I bot qui vanno mossi a mano: il pump usa i timer, e non vogliamo attese.
  const seats = [host, guest];
  const bots = await import("../js/bots.js");

  let guard = 0;
  while (!table.game.isOver) {
    if (++guard > 20000) throw new Error("la partita non finisce");
    const game = table.game;

    if (game.phase === "round_over") {
      host.send({ type: "next_round" });
      continue;
    }
    const actor = game.currentActor();
    const seat = table.seats[actor];
    if (seat.isBot) {
      bots.act(game, actor);
      table.broadcast();
      continue;
    }
    const who = seats.find((s) => s.id === seat.id);
    const view = who.last("state").game;
    if (view.legal_bids.length) who.send({ type: "bid", value: view.legal_bids[0] });
    else if (view.legal_cards.length) who.send({ type: "play", card: view.legal_cards[0] });
    else throw new Error("un umano di turno senza mosse legali");
  }

  const final = host.last("state").game;
  check(final.round.number === 10, `la partita veloce non ha fatto 10 round (${final.round.number})`);
  check(!!final.winner, "nessun vincitore alla fine");
  check(final.players.every((p) => p.cards_left === 0), "restano carte in mano a fine partita");
  check(host.errors().length === 0 && guest.errors().length === 0,
        `errori inattesi durante la partita: ${JSON.stringify([...host.errors(), ...guest.errors()].slice(0, 3))}`);

  // Ogni round ha assegnato esattamente le prese in palio.
  for (const result of table.game.results) {
    const spec = table.game.schedule[result.roundNumber - 1];
    const total = result.rows.reduce((s, r) => s + r.tricks, 0);
    check(total === spec.cards, `round ${result.roundNumber}: ${total} prese invece di ${spec.cards}`);
  }
}

/* --------------------------------------------------- rigiocare senza rifare */

{
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const guest = makeSession(table, "Anna");
  guest.join();
  host.send({ type: "set_mode", mode: "long" });
  host.send({ type: "start" });

  const bots = await import("../js/bots.js");
  const names = table.game.players.map((p) => p.name);

  // A meta' strada non si rigioca.
  host.send({ type: "rematch" });
  check(host.errors().at(-1)?.message.includes("non e' ancora finita"),
        "ha accettato il rematch a partita in corso");

  let guard = 0;
  while (!table.game.isOver) {
    if (++guard > 40000) throw new Error("la partita non finisce");
    if (table.game.phase === "round_over") { table.game.advanceRound(); continue; }
    bots.act(table.game, table.game.currentActor());
  }
  check(table.game.players.some((p) => p.score !== 0), "nessuno ha fatto punti");

  // Un ospite non decide per il tavolo.
  guest.send({ type: "rematch" });
  check(guest.errors().at(-1)?.message.includes("solo chi ha creato"),
        "un ospite ha potuto far ripartire la partita");

  host.send({ type: "rematch" });
  check(host.errors().length === 1, `rematch rifiutato: ${JSON.stringify(host.errors())}`);
  check(table.game !== null && !table.game.isOver, "la nuova partita non e' partita");
  check(table.game.roundIndex === 0, "non e' ripartita dal primo round");
  check(table.game.players.map((p) => p.name).join() === names.join(),
        "i giocatori al tavolo sono cambiati");
  check(table.game.players.every((p) => p.score === 0), "i punteggi non sono azzerati");
  check(table.game.schedule.length === 20, "la durata scelta non e' stata mantenuta");
  check(guest.last("state").game.hand.length === 7, "l'ospite non ha ricevuto carte nuove");
}

/* ------------------------------------- chi arriva tardi prende posto a un bot */

{
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  host.send({ type: "add_bot", level: "facile" });
  host.send({ type: "start" });

  const before = table.game.players.map((p) => p.name);
  check(before[1] === "Nonna Pina", `il bot facile doveva chiamarsi Nonna Pina: ${before[1]}`);

  const late = makeSession(table, "Anna");
  late.join();
  check(late.errors().length === 0,
        `il ritardatario e' stato rifiutato: ${JSON.stringify(late.errors())}`);

  const view = late.last("state");
  check(view.screen === "game", "il ritardatario non e' entrato in partita");
  check(view.game.players[view.game.you].name === "Anna", "non ha preso il nome giusto");
  check(view.game.players[view.game.you].is_bot === false, "risulta ancora un bot");
  check(view.game.hand.length > 0, "non ha ricevuto le carte del bot");
  check(table.playsItself(table.seats[1]) === false,
        "il computer continua a giocare al posto suo");
  check(table.game.players[1].name === "Anna", "il nome non e' cambiato anche nella partita");
}

/* ------------------------------------------ chi esce lascia il posto a un bot */

{
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const guest = makeSession(table, "Anna");
  guest.join();
  const annaId = guest.id;
  host.send({ type: "start" });

  table.leave(annaId);
  table.leave(annaId); // "close" ed "error" arrivano spesso insieme
  const seat = table.seatById(annaId);
  check(table.playsItself(seat), "dopo l'uscita il posto di Anna non e' giocato dal computer");
  const exits = table.game.log.filter((l) => l.includes("Anna esce: al suo posto gioca un bot."));
  check(exits.length === 1, `avviso d'uscita ripetuto ${exits.length} volte invece di una`);

  const view = host.last("state");
  table.broadcast();
  const anna = host.last("state").game.players.find((p) => p.name === "Anna");
  check(anna.connected === false && anna.auto === true, "la UI non riceve che Anna e' sostituita");

  // Chi arriva si siede li', con un id nuovo.
  const late = makeSession(table, "Marco");
  late.join();
  check(late.errors().length === 0, `Marco rifiutato: ${JSON.stringify(late.errors())}`);
  check(late.id !== annaId, "Marco ha ereditato l'id di Anna");
  check(table.game.players.map((p) => p.name).join() === "Luigi,Marco", "Marco non e' al posto di Anna");
  check(table.game.log.some((l) => l.includes("Marco prende il posto di Anna.")), "manca l'avviso del cambio");

  // Anna col vecchio id non puo' riprenderselo.
  const back = makeSession(table, "Anna", annaId);
  back.join();
  check(back.errors().at(-1)?.message.includes("non ci sono posti liberi"),
        "Anna ha scalzato Marco dal posto");
}

{
  // Se rientra prima che qualcuno si sieda, il posto torna suo.
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const guest = makeSession(table, "Anna");
  guest.join();
  const annaId = guest.id;
  const annaSecret = guest.secret;
  host.send({ type: "start" });
  table.leave(annaId);

  const back = makeSession(table, "Anna", annaId, annaSecret);
  back.join();
  check(back.id === annaId, "rientrando Anna non ha riavuto il suo posto");
  check(!table.playsItself(table.seatById(annaId)), "il bot continua a giocare anche dopo il rientro");
  check(table.game.log.some((l) => l.includes("Anna rientra al tavolo.")), "manca l'avviso del rientro");
}

{
  // Il silenzio conta come uscita: la rete che cade non avvisa nessuno.
  const now = 100000;
  const sessions = [
    { playerId: "a", lastHeard: now - 2000 },
    { playerId: "b", lastHeard: now - 20000 },
    { playerId: null, lastHeard: now - 99999 }, // non ancora entrato: non conta
  ];
  const quiet = silentSessions(sessions, now, 15000).map((s) => s.playerId);
  check(quiet.join() === "b", `sessioni mute sbagliate: ${JSON.stringify(quiet)}`);
}

/* ------------------------------------------- l'host che se ne va e ritorna */

{
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const guest = makeSession(table, "Anna");
  guest.join();
  const guestId = guest.id;
  const guestSecret = guest.secret;
  host.send({ type: "start" });

  table.leave(guestId);
  check(table.seatById(guestId).connected === false, "l'ospite risulta ancora collegato");
  check(table.playsItself(table.seatById(guestId)) === true,
        "un disconnesso dovrebbe essere giocato dal computer");

  const back = makeSession(table, "Anna", guestId, guestSecret);
  back.join();
  check(back.id === guestId, "rientrando col segreto non ha riavuto il suo posto");
  check(back.last("state").screen === "game", "rientrando non e' tornato in partita");
}

/* ----------------------------------------------- id pubblico e segreto di rientro */

{
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const bob = makeSession(table, "Bob");
  bob.join();
  const hostId = bob.last("state").host;
  check(hostId === host.id, "l'id dell'host dovrebbe essere visibile a tutti (e' pubblico)");
  check(typeof host.last("welcome").secret === "string" && host.last("welcome").secret.length >= 32,
        "il benvenuto non porta un segreto abbastanza lungo");

  // Chi conosce solo l'id pubblico non prende il posto, ne' quello dell'host.
  const mallory = makeSession(table, "Mallory", hostId);
  mallory.join();
  check(mallory.id !== hostId, "Mallory ha preso l'id dell'host");
  check(mallory.last("state").is_host === false, "Mallory e' diventata host con un id pubblico");
  const seats = table.seats.length;
  mallory.send({ type: "add_bot", level: "facile" });
  check(mallory.errors().at(-1)?.message.includes("solo chi ha creato"), "Mallory ha potuto aggiungere un bot");
  check(table.seats.length === seats, "Mallory ha cambiato il tavolo");
  const heard = host.inbox.length;
  table.broadcast();
  check(host.inbox.length > heard, "l'host vero non riceve piu' gli stati");
  check(table.hostId === host.id, "l'host non e' piu' quello di prima");

  // Un segreto sbagliato vale come nessun segreto.
  const wrong = makeSession(table, "Wrong", hostId, "0".repeat(32));
  wrong.join();
  check(wrong.id !== hostId && wrong.last("state").is_host === false, "un segreto sbagliato ha dato il posto dell'host");

  // Il segreto non compare in nessuno stato, ne' per se' ne' per gli altri.
  const secrets = [host, bob, mallory, wrong].map((s) => s.secret);
  check(new Set(secrets).size === 4 && secrets.every(Boolean), "i segreti non sono tutti diversi");
  const states = JSON.stringify([host, bob, mallory, wrong].flatMap((s) => s.inbox.filter((m) => m.type === "state")));
  check(secrets.every((secret) => !states.includes(secret)), "un segreto e' finito in uno stato");

  // Col segreto giusto, invece, si riprende il proprio posto (a partita iniziata il posto resta).
  host.send({ type: "start" });
  table.leave(hostId);
  const back = makeSession(table, "Luigi", hostId, host.secret);
  back.join();
  check(back.id === hostId, "l'host col suo segreto non ha ripreso il posto");
  check(table.seatById(hostId).connected === true, "il posto dell'host non e' tornato collegato");
  const stolen = makeSession(table, "Mallory2", hostId);
  stolen.join();
  check(stolen.id !== hostId, "col solo id pubblico si e' preso il posto di chi e' appena rientrato");
}

{
  // Chi prende il posto di un bot o di chi e' uscito ha id e segreto nuovi: i vecchi non rientrano.
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const anna = makeSession(table, "Anna");
  anna.join();
  host.send({ type: "start" });
  const annaId = anna.id;
  const annaSecret = anna.secret;
  table.leave(annaId);

  const marco = makeSession(table, "Marco");
  marco.join();
  check(marco.id !== annaId && marco.secret !== annaSecret, "il posto preso non ha id e segreto nuovi");
  const old = makeSession(table, "Anna", annaId, annaSecret);
  old.join();
  check(old.errors().length > 0 && old.id === null, "chi era uscito ha scalzato chi si e' seduto al suo posto");
}

{
  // Una sessione, un posto; messaggi che non hanno la forma giusta.
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  host.send({ type: "join", room: table.code, name: "Fantasma" });
  check(host.errors().at(-1)?.message.includes("gia' al tavolo"), "un secondo join e' stato accettato");
  check(table.seats.length === 1, "il secondo join ha creato un posto fantasma");

  for (const bad of [null, 5, "testo", [1, 2], {}, { type: 5 }]) {
    const before = host.errors().length;
    host.send(bad);
    check(host.errors().length === before + 1, `il messaggio ${JSON.stringify(bad)} non ha avuto risposta`);
  }
  host.send({ type: "set_mode", mode: "constructor" });
  host.send({ type: "set_mode", mode: "__proto__" });
  host.send({ type: "set_mode", mode: ["fast"] });
  check(table.mode === "fast", `modalita' cambiata da un nome non valido: ${table.mode}`);
  check(host.errors().filter((e) => e.message.includes("modalita'")).length === 3,
        "set_mode con nomi non validi non ha dato errore");

  const huge = makeSession(table, "x".repeat(10000));
  huge.join();
  check(huge.last("welcome")?.name === "Ospite", "un nome enorme non e' stato ridotto a un nome di riserva");
  const weird = makeSession(table, { toString() { return "x"; } }, { id: 1 }, 7);
  weird.join();
  check(weird.last("welcome") !== null && weird.id !== null, "campi di tipo sbagliato nel join hanno rotto l'ingresso");
}

{
  // Nomi: niente caratteri invisibili o di direzione, niente doppioni per aspetto.
  check(cleanName("A​B‮  C\n") === "AB C", "zero-width o override non tolti dal nome");
  check(cleanName("Ｌｕｉｇｉ") === "Luigi", "il nome a larghezza piena non e' stato normalizzato");
  check(cleanName("​‮") === "", "un nome fatto solo di caratteri invisibili e' rimasto");
  check(cleanName("x".repeat(40)).length === 16, "il nome non e' stato tagliato a 16");
  const table = new Table(newRoomCode());
  const a = makeSession(table, "Anna");
  a.join();
  const b = makeSession(table, "An​na");
  b.join();
  check(a.last("welcome").name !== b.last("welcome").name, "due nomi che sembrano uguali sono rimasti uguali");
}

/* ------------------------------------------- la chat: solo frasi pronte ed emoji */

{
  const table = new Table(newRoomCode());
  const a = makeSession(table, "Anna");
  a.join();
  const b = makeSession(table, "Bruno");
  b.join();
  // Una frase nota passa con il suo id, e il testo italiano per i client vecchi.
  a.send({ type: "chat", say: "bella_mano", text: "Nice hand!" });
  const said = table.chat.at(-1);
  check(said && said.id === a.id && said.name === "Anna" && said.say === "bella_mano" && said.text === "Bella mano!",
        `la frase pronta non arriva come dovrebbe: ${JSON.stringify(said)}`);
  check(b.last("state").chat.at(-1)?.say === "bella_mano", "gli altri non ricevono la frase");
  // Anche un'emoji della lista; ognuno ha il suo secondo.
  b.send({ type: "chat", say: "👏" });
  check(table.chat.at(-1)?.say === "👏" && table.chat.at(-1)?.text === "👏", "l'emoji non arriva");
  // Il testo libero di un client vecchio, un id sconosciuto o storpiato: niente.
  const count = table.chat.length;
  await sleep(1050);
  a.send({ type: "chat", text: "brutta frase" });
  a.send({ type: "chat", say: "insulto", text: "brutta frase" });
  a.send({ type: "chat", say: "ciao\u200b" });
  a.send({ type: "chat", say: { ciao: 1 } });
  for (const say of ["", "ok", "💩", "toString", "__proto__", "constructor"]) a.send({ type: "chat", say });
  check(table.chat.length === count, `la chat ha preso testo libero o un id sconosciuto: ${JSON.stringify(table.chat.slice(count))}`);
  // Una frase al secondo a testa: la seconda di fila si perde, dopo un secondo passa.
  a.send({ type: "chat", say: "ops" });
  a.send({ type: "chat", say: "scusa" });
  check(table.chat.length === count + 1 && table.chat.at(-1).say === "ops", "due frasi di fila sono passate entrambe");
  await sleep(1050);
  a.send({ type: "chat", say: "scusa" });
  check(table.chat.at(-1)?.say === "scusa", "dopo un secondo la frase non passa");
}

{
  // Id, segreti e codici vengono da un generatore sicuro: formato giusto e mai uguali.
  const ids = new Set(Array.from({ length: 200 }, newPlayerId));
  const secrets = new Set(Array.from({ length: 200 }, newSecret));
  const codes = Array.from({ length: 200 }, newRoomCode);
  check(ids.size === 200 && secrets.size === 200, "id o segreti ripetuti in 200 estrazioni");
  check([...ids].every((v) => /^[0-9a-f]{12}$/.test(v)), "formato dell'id inatteso");
  check([...secrets].every((v) => /^[0-9a-f]{32}$/.test(v)), "formato del segreto inatteso");
  check(codes.every((c) => /^[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{4}$/.test(c)), "un codice stanza fuori dall'alfabeto");
  check(new Set(codes).size > 150, "i codici stanza si ripetono troppo");
}

/* ------------------------------------------- tavolo locale (offline, campagna) */

{
  const inbox = [];
  let opened = 0;
  const link = localTable({
    onOpen: () => {
      opened++;
      link.send({ type: "join", room: null, name: "Luigi", player_id: null });
    },
    onMessage: (msg) => inbox.push(msg),
    onClose: () => failures.push("il tavolo locale non dovrebbe chiudersi da solo"),
  });
  const last = (type) => inbox.findLast((m) => m.type === type) ?? null;

  check(opened === 0, "onOpen e' arrivato in modo sincrono: chi chiama non ha ancora il collegamento");
  await sleep(10);
  check(opened === 1, "onOpen non e' arrivato");
  check(last("welcome")?.room?.length === 4, "il tavolo locale non ha dato il benvenuto");
  check(last("state")?.is_host === true, "chi gioca da solo dovrebbe essere l'host");

  link.send({ type: "add_bot", level: "facile" });
  link.send({ type: "add_bot", level: "facile" });
  // Nel gioco vero i messaggi arrivano in momenti diversi; qui, mandati tutti
  // di fila, pump() scarterebbe la chiamata dopo "start" e i bot non partirebbero.
  await sleep(20);
  link.send({ type: "start" });
  check(last("state").screen === "game", "la partita locale non e' partita");
  check(last("state").game.players.length === 3, "dovevano esserci tre giocatori");
  await sleep(20);

  // Un messaggio sbagliato torna come errore, non come eccezione.
  link.send({ type: "play", card: "2H" });
  check(inbox.some((m) => m.type === "error"), "una mossa fuori turno doveva dare errore");

  // Apre il primo bot (il mazziere e' l'host, quindi parla il bot dopo di lui):
  // il suo timer e' gia' in corso, e senza la guardia scatterebbe dopo close().
  await sleep(100);
  check(last("state").game.phase === "bidding" && last("state").game.legal_bids.length === 0,
        "il test presume che a muovere sia un bot");

  // Dopo close() non arriva piu' niente, nemmeno dai bot che hanno timer in giro.
  link.close();
  const before = inbox.length;
  await sleep(1800);
  check(inbox.length === before, `arrivati ${inbox.length - before} messaggi dopo close()`);
  link.send({ type: "chat", say: "ciao" });
  check(inbox.length === before, "un tavolo chiuso ha risposto a un messaggio");
}

/* ---------------------------------------- l'host esclude chi si comporta male */

{
  // In lobby: chi viene escluso lo sa subito, sparisce coi suoi messaggi e non rientra.
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const anna = makeSession(table, "Anna");
  anna.join();
  const annaId = anna.id;
  const annaSecret = anna.secret;
  anna.send({ type: "chat", say: "ops" });
  check(table.chat.length === 1 && table.chat[0].id === annaId, "il messaggio in chat non porta l'id di chi l'ha scritto");

  const guestTry = anna.inbox.length;
  anna.send({ type: "remove_player", player_id: host.id });
  check(anna.errors().length > 0 && table.seats.length === 2, "un ospite ha potuto escludere qualcuno");
  anna.inbox.length = guestTry;

  host.send({ type: "remove_player", player_id: annaId });
  const told = anna.inbox.find((m) => m.type === "error" && m.fatal);
  check(told && told.message === "chi ha creato il tavolo ti ha escluso", "chi viene escluso non riceve il motivo, definitivo");
  check(table.seats.length === 1 && !table.seatById(annaId), "in lobby chi viene escluso resta seduto");
  check(table.chat.length === 0, "i messaggi di chi viene escluso restano in chat");
  check(host.last("state").seats.length === 1, "l'host non vede la lobby aggiornata");

  // Ancora collegata: quello che manda non conta piu'.
  await sleep(1050);
  anna.send({ type: "chat", say: "ciao" });
  check(table.chat.length === 0, "chi e' stato escluso continua a scrivere in chat");

  // Rientrare con lo stesso id e il suo segreto non serve: errore definitivo.
  const back = makeSession(table, "Anna", annaId, annaSecret);
  back.join();
  const refused = back.errors()[0];
  check(refused && refused.fatal === true && !back.id, "chi e' stato escluso e' rientrato col suo id");
}

{
  // A partita iniziata il posto resta, ma lo gioca un bot con un nome da bot.
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const anna = makeSession(table, "Anna");
  anna.join();
  const annaId = anna.id;
  host.send({ type: "start" });
  host.send({ type: "remove_player", player_id: annaId });
  const seat = table.seats[1];
  const player = table.game.players[1];
  check(seat.isBot && seat.id !== annaId && !seat.secret, "in partita il posto di chi e' escluso non passa a un bot con id nuovo");
  check(player.id === seat.id && player.isBot && player.name === seat.name, "il motore non sa che al posto c'e' un bot");
  check(seat.name === "Il Ragioniere", `il nome di chi e' escluso resta sul tavolo: ${seat.name}`);
  check(table.game.log.some((l) => l.includes("gioca al posto di chi e' stato escluso")), "il diario non dice dell'esclusione");
  check(table.banned.has(annaId), "l'id di chi e' escluso non e' bloccato");

  // Bot e host stesso: in partita non si toglie nessuno, come prima.
  const errorsBefore = host.errors().length;
  host.send({ type: "remove_player", player_id: seat.id });
  check(host.errors().length === errorsBefore + 1 && table.seats.length === 2, "in partita l'host ha tolto un bot");
}

/* ------------------------------------- i premi della campagna, visibili a tutti */

{
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.send({ type: "join", room: table.code, name: "Luigi", player_id: null, secret: null,
              look: { title: "maestro", felt: "oro", back: "oro" } });
  const anna = makeSession(table, "Anna");
  anna.send({ type: "join", room: table.code, name: "Anna", player_id: null, secret: null,
              look: { title: "<b>Re</b>", felt: "rosa", extra: 1 } });
  const lobby = anna.last("state");
  check(JSON.stringify(lobby.seats[0].look) === JSON.stringify({ title: "maestro", felt: "oro" }),
        `il titolo dell'host non arriva agli altri: ${JSON.stringify(lobby.seats[0].look)}`);
  check(JSON.stringify(lobby.seats[1].look) === "{}", "valori sconosciuti nel look sono arrivati al tavolo");
  check(lobby.felt === "oro", "il tavolo non ha il colore scelto da chi l'ha creato");

  host.send({ type: "add_bot", level: "facile" });
  host.send({ type: "start" });
  const game = anna.last("state").game;
  check(game.players[0].look.title === "maestro" && JSON.stringify(game.players[2].look) === "{}",
        "in partita i titoli non arrivano, o un bot ne ha uno");
  check(anna.last("state").felt === "oro", "in partita il tavolo perde il colore dell'host");

  // Rientrando col proprio id e segreto si puo' cambiare quello che si mostra.
  const back = makeSession(table, "Anna", anna.id, anna.secret);
  back.send({ type: "join", room: table.code, name: "Anna", player_id: anna.id, secret: anna.secret, look: { title: "circolo" } });
  check(back.last("state").game.players[1].look.title === "circolo", "rientrando il titolo scelto non si aggiorna");

  // Senza look (versioni vecchie) non cambia niente: nessun titolo, tavolo di sempre.
  const plain = new Table(newRoomCode());
  const old = makeSession(plain, "Vecchio");
  old.join();
  check(JSON.stringify(old.last("state").seats[0].look) === "{}" && old.last("state").felt === null,
        "un giocatore senza premi ha un titolo o un tavolo colorato");
}

/* ----------------------------- i bot muovono anche se tutto parte in un colpo */

{
  // Come fa la campagna: si siede, si aggiunge un bot e si avvia senza aspettare
  // niente. Il primo pump (senza partita) finiva dopo, e il secondo andava perso:
  // il bot non dichiarava mai.
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();                       // dentro c'e' gia' un pump, a tavolo vuoto
  table.addBot(host.id, "facile");
  table.start(host.id);              // dichiara per primo chi siede dopo il mazziere: il bot
  table.broadcast();
  table.pump();
  const deadline = Date.now() + 4000;
  while (table.game.players[1].bid === null && Date.now() < deadline) await sleep(50);
  check(table.game.players[1].bid !== null, "avviando tutto in un colpo il bot non dichiara mai");
}

/* -------------------- la presa chiusa da una persona resta sul panno anche lei */

{
  // Se la presa la chiude un bot, il tavolo aspetta TRICK_PAUSE prima della carta
  // dopo. Se la chiudeva una persona no: il bot che l'aveva vinta apriva la
  // prossima dopo BOT_PLAY_DELAY e la presa spariva prima di volare da chi l'ha presa.
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Luigi");
  host.join();
  const guest = makeSession(table, "Anna");
  guest.join();
  host.send({ type: "start" });
  const game = table.game;
  const hostAt = game.players.findIndex((p) => p.id === host.id);
  const guestAt = 1 - hostAt;
  const sessions = { [hostAt]: host, [guestAt]: guest };

  // A mano e senza timer (sono due persone): fino a una presa chiusa dall'host e
  // vinta dall'ospite, che quindi apre la prossima.
  const ready = () => game.phase === "playing" && game.currentTrick.length === 0 && game.lastTrick
    && game.lastTrick.winner === guestAt && game.lastTrick.plays.at(-1).player === hostAt;
  let guard = 0;
  while (!ready()) {
    if (++guard > 2000 || game.isOver) throw new Error("nessuna presa chiusa dall'host e vinta dall'ospite");
    if (game.phase === "round_over") { host.send({ type: "next_round" }); continue; }
    const who = sessions[game.currentActor()];
    const view = who.last("state").game;
    if (view.legal_bids.length) who.send({ type: "bid", value: view.legal_bids[0] });
    else who.send({ type: "play", card: view.legal_cards[0] });
  }

  // L'ospite se ne va: al suo posto gioca il computer, che deve aspettare.
  const start = Date.now();
  table.leave(guest.id);
  table.pump();
  while (game.currentTrick.length === 0 && Date.now() - start < TRICK_PAUSE + BOT_PLAY_DELAY + 2000) await sleep(20);
  const waited = Date.now() - start;
  check(game.currentTrick.length === 1, "il posto rimasto senza giocatore non ha aperto la presa");
  check(waited >= TRICK_PAUSE, `dopo una presa chiusa da una persona il bot ha aperto dopo ${waited} ms`);
  table.leave(host.id);
}

{
  // I bot si chiamano come i personaggi del circolo, secondo il livello: il primo
  // libero della lista, anche se una persona ha gia' preso un nome.
  const table = new Table(newRoomCode());
  const host = makeSession(table, "Il Ragioniere");
  host.join();
  for (const level of ["normale", "normale", "facile", "esperto", "esperto"]) host.send({ type: "add_bot", level });
  const names = table.seats.map((s) => s.name);
  check(JSON.stringify(names) === JSON.stringify(
    ["Il Ragioniere", "La Professoressa", "Il Conte", "Nonna Pina", "La Sfinge", "Il Maestro"]),
  `nomi dei bot sbagliati: ${names.join(", ")}`);
  check(new Set(names).size === names.length, "due posti con lo stesso nome");

  // Finita la lista, il primo nome con un numero, come per le persone.
  const full = new Table(newRoomCode());
  const sfinge = makeSession(full, "La Sfinge");
  sfinge.join();
  for (let i = 0; i < 6; i++) sfinge.send({ type: "add_bot", level: "esperto" });
  const last = full.seats.at(-1).name;
  check(full.seats.length === 7 && last === "La Sfinge 2", `con la lista finita il bot si chiama ${last}`);
  check(Object.values(BOT_NAMES).every((list) => list.every((n) => n === cleanName(n))),
    "un nome della lista non sopravvive a cleanName");
}

if (failures.length) {
  console.error(`\n✗ ${failures.length} problemi su ${checks} controlli:\n`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`✓ arbitro peer-to-peer — ${checks} controlli superati`);
