/* La Partita speciale nel motore: carte speciali, modificatori, storia delle
 * prese, compiti e mani ripetibili da un seme. Le partite normali non devono
 * accorgersi di niente (quello lo garantisce anche run.mjs).
 *
 *   node site/tests/specials.mjs
 */

import {
  FIRST_LAST_BONUS, Game, IllegalMove, MODIFIERS, Phase, RoundKind, Special, buildDeck, buildSchedule, customSchedule,
  deal, drawModifiers, fullDeck, isSpecial, leadOf, legalFrom, modifierFits, rankOf, sortHand, specialOf, suitOf,
  trickWinner,
} from "../js/engine.js";
import * as bots from "../js/bots.js";
import { hashSeed, seededRandom } from "../js/rng.js";
import { TASKS, winningCard } from "../js/tasks.js";

let checks = 0;
const failures = [];
function check(condition, message) {
  checks++;
  if (!condition) failures.push(message);
}
function throws(fn, kind = Error) {
  try { fn(); } catch (e) { return e instanceof kind; }
  return false;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const PEOPLE = [
  { id: "a", name: "Ada" },
  { id: "b", name: "Bea" },
  { id: "c", name: "Cleo" },
  { id: "d", name: "Dora" },
];
const people = (n) => PEOPLE.slice(0, n).map((p) => ({ ...p }));

/** Mani decise a mano, una lista per round. */
function scripted(rounds) {
  let r = 0;
  return () => rounds[r++].map((hand) => [...hand]);
}
const plays = (...cards) => cards.map((card, player) => (typeof card === "string" ? { player, card } : { player, ...card }));

/* ------------------------------------------------------------- il mazzo */

check(same(buildDeck(), fullDeck()) && same(buildDeck(null), fullDeck()), "senza speciali il mazzo non e' quello di sempre");
const big = buildDeck({ J: 2, F: 2, M: 1 });
check(big.length === 57 && ["*J1", "*J2", "*F1", "*F2", "*M1"].every((c) => big.includes(c)), `mazzo con speciali: ${big.slice(52)}`);
check(new Set(big).size === big.length, "carte doppie nel mazzo");
for (const bad of [{ X: 1 }, { J: 5 }, { J: -1 }, { F: 1.5 }, { M: "2" }]) {
  check(throws(() => buildDeck(bad)), `mazzo accettato con ${JSON.stringify(bad)}`);
}
check(isSpecial("*J1") && !isSpecial("JH") && !isSpecial("10S"), "isSpecial confonde le carte");
check(specialOf("*M2") === "M" && specialOf("QS") === null, "specialOf sbaglia");
check(suitOf("*F1") === null && rankOf("*F1") === 0 && suitOf("10D") === "D", "seme o valore di una speciale");
check(same(sortHand(["2S", "*F1", "AH", "*J1", "*M1", "KH"]), ["*J1", "*M1", "*F1", "AH", "KH", "2S"]),
      `ordine della mano: ${sortHand(["2S", "*F1", "AH", "*J1", "*M1", "KH"])}`);
const dealt = deal(4, 7, seededRandom(1), buildDeck({ J: 4, F: 4, M: 4 }));
check(dealt.flat().length === 28 && new Set(dealt.flat()).size === 28, "distribuzione dal mazzo con speciali");
check(throws(() => deal(7, 8, Math.random, fullDeck())), "distribuite piu' carte di quelle del mazzo");

/* ------------------------------------------------------ chi prende la presa */

check(trickWinner(plays("AS", "*J1", "AH"), "H") === 1, "il Jolly non batte l'Asso di briscola");
check(trickWinner(plays("5S", "*J1", "*J2"), "H") === 1, "con due Jolly deve vincere il primo");
check(trickWinner(plays("*J2", "*J1"), "H") === 0, "con due Jolly deve vincere il primo (anche in apertura)");
check(trickWinner(plays("*F1", "2S", "3D"), "H") === 1, "la Fuga in apertura prende o decide il seme");
check(trickWinner(plays("*F1", "2S", "KS", "AD"), "H") === 2, "il seme lo decide la prima carta normale");
check(trickWinner(plays("2S", "*F1"), "H") === 0, "la Fuga ha preso");
check(trickWinner(plays("*F1", "*F2", "*F3"), "H") === 0, "presa di sole Fughe: deve prenderla chi apre");
check(trickWinner(plays("AH", { card: "*M1", as: "J" }), "H") === 1, "il Matto come Jolly non prende");
check(trickWinner(plays({ card: "*M1", as: "F" }, "2S"), "H") === 1, "il Matto come Fuga prende");
check(trickWinner(plays("2S", "3S", "4S"), null) === 2 && trickWinner(plays("AS", "2H"), "H") === 1,
      "le prese normali non vanno piu' come prima");
check(leadOf(plays("*J1", "*F1")) === null && leadOf(plays("*J1", "7C", "2D")) === "C", "seme da seguire");

/* ------------------------------------------------------------- cosa si gioca */

check(same(legalFrom(["2S", "9D", "*F1"], "S"), ["2S", "*F1"]), "le speciali si giocano anche quando si risponde al seme");
check(same(legalFrom(["2S", "9D", "*F1"], "H"), ["2S", "9D", "*F1"]), "senza il seme si gioca tutto");
check(same(legalFrom(["2S", "*J1"], null), ["2S", "*J1"]), "in apertura si gioca tutto");

{
  // Il Matto vuole una scelta, e la scelta finisce nella presa.
  const game = new Game(people(2), {
    schedule: [[2, RoundKind.NORMAL]],
    specials: { M: 1 },
    dealFn: scripted([[["*M1", "AS"], ["2S", "3S"]]]),
  });
  game.placeBid("b", 0);
  game.placeBid("a", 1);
  game.playCard("b", "2S");
  check(same(game.legalCards(0), ["*M1", "AS"]), `il Matto non si puo' giocare sul seme: ${game.legalCards(0)}`);
  check(throws(() => game.playCard("a", "*M1"), IllegalMove), "Matto giocato senza scegliere");
  check(throws(() => game.playCard("a", "*M1", "M"), IllegalMove), "Matto giocato come Matto");
  game.playCard("a", "AS", "X"); // una scelta su una carta normale non conta
  check(same(game.lastTrick.plays[1], { player: 0, card: "AS" }), "una carta normale si porta dietro una scelta");
}
{
  const game = new Game(people(2), {
    schedule: [[2, RoundKind.NORMAL]],
    specials: { M: 1 },
    dealFn: scripted([[["*M1", "AS"], ["2S", "3S"]]]),
  });
  game.placeBid("b", 0);
  game.placeBid("a", 1);
  game.playCard("b", "2S");
  game.playCard("a", "*M1", Special.FUGA);
  check(same(game.lastTrick.plays[1], { player: 0, card: "*M1", as: "F" }), "la scelta del Matto non resta nella presa");
  check(game.lastTrick.winner === 1, "il Matto come Fuga ha preso");
  check(game.history.length === 1 && game.history[0].round === 0, "la presa non e' nella storia");
}

/* ------------------------------------------------------------- modificatori */

const [normal7, noTrump7, misere7, one] = customSchedule([
  [7, RoundKind.NORMAL], [7, RoundKind.NO_TRUMP], [7, RoundKind.MISERE], [1, RoundKind.NORMAL],
]);
check(modifierFits(normal7, null) && modifierFits(misere7, null), "nessun modificatore deve andare sempre bene");
check(modifierFits(normal7, "trump_S") && !modifierFits(noTrump7, "trump_S"), "briscola diversa in un round senza briscola");
check(!modifierFits(one, "first_last") && modifierFits(normal7, "first_last"), "prima e ultima presa con una carta sola");
for (const id of ["double", "no_hook", "hidden_bids", "first_last"]) {
  check(modifierFits(normal7, id) && !modifierFits(misere7, id), `${id} in un round senza dichiarazioni`);
}
check(!modifierFits(normal7, "trump_H") && !modifierFits(normal7, "boh") && !modifierFits(normal7, 3), "modificatore sconosciuto accettato");
check(throws(() => new Game(people(2), { schedule: [[2, RoundKind.NORMAL]], modifiers: [] })), "un modificatore per round, non meno");
check(throws(() => new Game(people(2), { schedule: [[2, RoundKind.MISERE]], modifiers: ["double"] })), "modificatore fuori posto accettato");

{
  // Briscola diversa: picche al posto di cuori.
  const hands = [[["2S"], ["AH"]]];
  const game = new Game(people(2), { schedule: [[1, RoundKind.NORMAL]], modifiers: ["trump_S"], dealFn: scripted(hands) });
  check(game.trump === "S" && game.modifier === "trump_S", `briscola del round: ${game.trump}`);
  const snap = game.snapshot("a");
  check(snap.round.trump === "S" && snap.round.modifier === "trump_S", "lo stato non dice briscola e modificatore");
  game.placeBid("b", 1);
  game.placeBid("a", 1);
  game.playCard("b", "AH");
  game.playCard("a", "2S");
  check(game.results[0].rows[0].tricks === 1, "il 2 di picche (briscola) non ha preso l'Asso di cuori");
}
{
  // Doppia posta: raddoppia solo chi centra.
  const game = new Game(people(2), {
    schedule: [[2, RoundKind.NORMAL]], modifiers: ["double"], dealFn: scripted([[["AH", "KH"], ["2S", "3S"]]]),
  });
  game.placeBid("b", 0);
  game.placeBid("a", 1);
  game.playCard("b", "2S"); game.playCard("a", "AH");
  game.playCard("a", "KH"); game.playCard("b", "3S");
  const [ra, rb] = game.results[0].rows;
  check(rb.delta === 20, `chi centra 0 con doppia posta: ${rb.delta} invece di 20`);
  check(ra.delta === 2, `chi sbaglia con doppia posta: ${ra.delta} invece di 2 (non si raddoppia)`);
  check(!("bonus" in ra), "la riga ha il premio anche senza prima e ultima presa");
}
{
  // Senza impiccato chi chiude il giro dichiara quello che vuole.
  const hook = new Game(people(2), { schedule: [[2, RoundKind.NORMAL]], dealFn: scripted([[["AH", "KH"], ["2S", "3S"]]]) });
  hook.placeBid("b", 0);
  check(same(hook.legalBids(0), [0, 1]) && hook.forbiddenBid(0) === 2, "l'impiccato normale e' cambiato");
  const free = new Game(people(2), {
    schedule: [[2, RoundKind.NORMAL]], modifiers: ["no_hook"], dealFn: scripted([[["AH", "KH"], ["2S", "3S"]]]),
  });
  free.placeBid("b", 0);
  check(same(free.legalBids(0), [0, 1, 2]) && free.forbiddenBid(0) === null, `senza impiccato: ${free.legalBids(0)}`);
  free.placeBid("a", 2);
  check(free.phase === Phase.PLAYING, "la dichiarazione che pareggia non passa senza impiccato");
}
{
  // Prima e ultima presa: 5 punti l'una a chi la prende, se centra la dichiarazione.
  const game = new Game(people(2), {
    schedule: [[3, RoundKind.NORMAL]], modifiers: ["first_last"],
    dealFn: scripted([[["AS", "3D", "4C"], ["2S", "KD", "5C"]]]),
  });
  game.placeBid("b", 2);
  game.placeBid("a", 0);
  game.playCard("b", "KD"); game.playCard("a", "3D"); // a Bea
  game.playCard("b", "2S"); game.playCard("a", "AS"); // ad Ada
  game.playCard("a", "4C"); game.playCard("b", "5C"); // a Bea
  const [ra, rb] = game.results[0].rows;
  check(rb.bonus === 2 * FIRST_LAST_BONUS && rb.delta === 20 + 2 * FIRST_LAST_BONUS, `prima e ultima a Bea: ${JSON.stringify(rb)}`);
  check(ra.bonus === 0 && ra.delta === 1, `Ada, solo la presa di mezzo: ${JSON.stringify(ra)}`);
}
{
  // Chi prende l'ultima ma sbaglia la dichiarazione il premio non lo vede.
  const game = new Game(people(2), {
    schedule: [[3, RoundKind.NORMAL]], modifiers: ["first_last"],
    dealFn: scripted([[["AS", "3D", "4C"], ["2S", "KD", "5C"]]]),
  });
  game.placeBid("b", 1);
  game.placeBid("a", 1);
  game.playCard("b", "2S"); game.playCard("a", "AS"); // ad Ada, che centra
  game.playCard("a", "3D"); game.playCard("b", "KD"); // a Bea
  game.playCard("b", "5C"); game.playCard("a", "4C"); // a Bea, che sbaglia
  const [ra, rb] = game.results[0].rows;
  check(ra.bonus === FIRST_LAST_BONUS && ra.delta === 15 + FIRST_LAST_BONUS, `prima presa ad Ada che centra: ${JSON.stringify(ra)}`);
  check(rb.bonus === 0 && rb.delta === 2, `ultima presa a Bea che sbaglia: ${JSON.stringify(rb)}`);
}
{
  // Dichiarazioni coperte: gli altri vedono solo chi ha dichiarato.
  const game = new Game(people(3), {
    schedule: [[2, RoundKind.NORMAL]], modifiers: ["hidden_bids"],
    dealFn: scripted([[["AH", "KH"], ["2S", "3S"], ["2D", "3D"]]]),
  });
  game.placeBid("b", 1);
  const other = game.snapshot("c").players;
  check(other[1].bid === null && other[1].bid_hidden === true, "la dichiarazione di Bea si vede");
  check(other[0].bid === null && other[0].bid_hidden === false, "Ada risulta gia' dichiarata");
  check(game.snapshot("b").players[1].bid === 1 && !("bid_hidden" in game.snapshot("b").players[1]), "Bea non vede la sua");
  check(game.log.at(-1) === "Bea ha dichiarato." && !game.log.some((l) => l.includes("dichiara 1")), "il diario svela il numero");
  game.placeBid("c", 1);
  check(same(game.legalBids(0), [0, 1, 2]), "con le dichiarazioni coperte l'impiccato svela la somma a chi chiude");
  game.placeBid("a", 0);
  check(game.log.at(-1).startsWith("Dichiarazioni chiuse: restano coperte"), `chiusura: ${game.log.at(-1)}`);
  check(game.snapshot("a").players[2].bid === null, "in gioco le dichiarazioni si scoprono");
  game.playCard("b", "2S"); game.playCard("c", "2D"); game.playCard("a", "AH");
  game.playCard("a", "KH"); game.playCard("b", "3S"); game.playCard("c", "3D");
  const after = game.snapshot("a").players;
  check(game.phase === Phase.ROUND_OVER && after[1].bid === 1 && !("bid_hidden" in after[1]), "a fine round restano coperte");
}
{
  // drawModifiers: mai un modificatore fuori posto, e il caso decide quanti.
  const schedule = buildSchedule("long");
  check(drawModifiers(schedule, MODIFIERS, 0, seededRandom(3)).every((m) => m === null), "con probabilita' 0 esce un modificatore");
  const all = drawModifiers(schedule, MODIFIERS, 1, seededRandom(3));
  check(all.every((m, i) => m !== null && modifierFits(schedule[i], m)), `modificatori fuori posto: ${all}`);
  const onlyFirstLast = drawModifiers(customSchedule([[1, "normal"], [3, "normal"]]), ["first_last"], 1, seededRandom(1));
  check(same(onlyFirstLast, [null, "first_last"]), `prima e ultima presa con una carta: ${onlyFirstLast}`);
  const some = drawModifiers(schedule, MODIFIERS, 0.3, seededRandom(9));
  const count = some.filter(Boolean).length;
  check(count > 0 && count < schedule.length, `con probabilita' 0.3 escono ${count} modificatori su ${schedule.length}`);
  const g = new Game(people(4), { mode: "long", modifiers: all });
  check(g.schedule.every((s, i) => s.modifier === all[i]), "la partita non tiene i modificatori estratti");
}
{
  // La partita normale non vede niente di tutto questo.
  const game = new Game(people(3), { schedule: [[2, RoundKind.NORMAL]], dealFn: scripted([[["AH", "KH"], ["2S", "3S"], ["2D", "3D"]]]) });
  const snap = game.snapshot("a");
  check(!("modifier" in snap.round) && game.modifier === null && snap.players.every((p) => !("bid_hidden" in p)),
        "lo stato di una partita normale ha campi nuovi");
  check(same(game.deck, fullDeck()), "il mazzo di una partita normale non e' quello di sempre");
  game.placeBid("b", 1);
  check(game.log.at(-1) === "Bea dichiara 1.", "il diario normale e' cambiato");
}

/* ----------------------------------------------------- mani ripetibili */

{
  const a = seededRandom(42);
  const b = seededRandom(42);
  const seqA = Array.from({ length: 20 }, () => a());
  check(same(seqA, Array.from({ length: 20 }, () => b())), "stesso seme, numeri diversi");
  check(seqA.every((x) => x >= 0 && x < 1), "numeri fuori da [0, 1)");
  check(!same(seqA, Array.from({ length: 20 }, seededRandom(43))), "semi diversi, stessi numeri");
  check(hashSeed("2026-12-05") === hashSeed("2026-12-05") && hashSeed("2026-12-05") !== hashSeed("2026-12-06"), "hashSeed");
  check(Number.isInteger(hashSeed("é😀")) && hashSeed("") === 0x811c9dc5, "hashSeed su testi strani");

  // Stesso seme, stesse mani in ogni round, anche se i bot giocano diversamente.
  const handsOf = (seed) => {
    const game = new Game(people(4).map((p) => ({ ...p, isBot: true, botLevel: "normale" })), {
      mode: "fast", random: seededRandom(seed), specials: { J: 1, F: 1 },
    });
    const seen = [game.players.map((p) => [...p.hand])];
    while (!game.isOver) {
      if (game.phase === Phase.ROUND_OVER) {
        game.advanceRound();
        if (!game.isOver) seen.push(game.players.map((p) => [...p.hand]));
        continue;
      }
      bots.act(game, game.currentActor()); // bot liberi: Math.random
    }
    return seen;
  };
  const one = handsOf(hashSeed("sfida"));
  check(one.length === 10, `mani registrate: ${one.length}`);
  check(same(one, handsOf(hashSeed("sfida"))), "stesso seme, mani diverse");
  check(!same(one, handsOf(hashSeed("altra"))), "semi diversi, stesse mani");
}

/* --------------------------------------------------- storia e compiti */

{
  const history = [
    { round: 0, plays: plays("AS", "2S", "3S"), winner: 0 },
    { round: 0, plays: plays("7H", "KS", "2C"), winner: 0 },
    { round: 0, plays: plays("4D", "QD", "2D"), winner: 1 },
    { round: 1, plays: plays("2S", "5S", "3H"), winner: 2 },
    { round: 1, plays: plays("9C", "*J1", "AC"), winner: 1 },
  ];
  check(winningCard(history[1]) === "7H" && winningCard(history[4]) === "*J1", "carta vincente");
  check(TASKS.take("KS")(history, 0) && !TASKS.take("KS")(history, 1), "prendi il Re di picche");
  check(TASKS.avoid("AC")(history, 0) && !TASKS.avoid("AC")(history, 1), "non prendere l'Asso di fiori");
  check(TASKS.winWithRank(3)(history, 2) && !TASKS.winWithRank(3)(history, 0), "vinci con un 3");
  check(TASKS.winWithRank(7)(history, 0) && !TASKS.winWithRank(13)(history, 0), "vinci con un 7 (e non col Re che hai preso)");
  check(TASKS.neverWinWithRank(14)(history, 1) && !TASKS.neverWinWithRank(14)(history, 0), "non vincere con gli Assi");
  check(TASKS.firstAndLast(0)(history, 0) === false && TASKS.firstAndLast(1)(history, 1) === false, "prima e ultima presa");
  history.push({ round: 0, plays: plays("5C", "6C", "AH"), winner: 2 });
  history.push({ round: 2, plays: plays("5C", "6C", "AH"), winner: 2 });
  check(TASKS.firstAndLast(1)(history.slice(3, 5).map((t) => ({ ...t, winner: 1 })), 1), "prima e ultima presa dello stesso");
  check(!TASKS.firstAndLast(2)(history, 2), "con una presa sola non vale");
}

/* ------------------------------------------- i bot e le carte speciali */

/** Un round da 2 carte fra Ada (bot, chiude il giro) e Bea; Bea apre con la sua prima carta. */
function botSpot(handA, handB, bidB, bidA, specials) {
  const game = new Game([{ id: "a", name: "Ada", isBot: true, botLevel: "normale" }, { id: "b", name: "Bea" }], {
    schedule: [[2, RoundKind.NORMAL]], specials, dealFn: scripted([[handA, handB]]),
  });
  game.placeBid("b", bidB);
  game.placeBid("a", bidA);
  game.playCard("b", handB[0]);
  return bots.chooseMove(game, 0, seededRandom(5));
}
check(same(botSpot(["*M1", "2S"], ["AS", "KS"], 0, 1, { M: 1 }), { card: "*M1", as: "J" }),
      "il bot che vuole la presa non usa il Matto come Jolly");
check(same(botSpot(["*M1", "AS"], ["2S", "3S"], 1, 0, { M: 1 }), { card: "*M1", as: "F" }),
      "il bot che vuole perdere non usa il Matto come Fuga");
check(same(botSpot(["*J1", "2S"], ["AS", "KS"], 0, 1, { J: 1 }), { card: "*J1", as: null }),
      "il bot che vuole la presa non gioca il Jolly");
check(same(botSpot(["*F1", "AS"], ["2S", "3S"], 1, 0, { F: 1 }), { card: "*F1", as: null }),
      "il bot che vuole perdere non scappa con la Fuga");
check(same(botSpot(["*J1", "2S"], ["AS", "KS"], 1, 0, { J: 1 }), { card: "2S", as: null }),
      "il bot che vuole perdere butta via il Jolly");

/* ------------------------------------- partite intere di bot, con tutto */

const SETS = [{ J: 1 }, { F: 2 }, { M: 1 }, { J: 2, F: 2 }, { J: 1, F: 1, M: 1 }, { J: 4, F: 4, M: 4 }];
let games = 0;
let mattoPlays = 0;
for (let n = 2; n <= 7; n++) {
  for (const specials of SETS) {
    for (const level of bots.LEVELS) {
      const random = seededRandom(hashSeed(`${n}-${JSON.stringify(specials)}-${level}`));
      const schedule = buildSchedule("long");
      const modifiers = drawModifiers(schedule, MODIFIERS, 0.6, random);
      const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Bot ${i}`, isBot: true, botLevel: bots.LEVELS[(i + bots.LEVELS.indexOf(level)) % 3] }));
      const game = new Game(players, { mode: "long", specials, modifiers, random });
      const where = `${n} giocatori, ${JSON.stringify(specials)}, ${level}`;
      let guard = 0;
      try {
        while (!game.isOver) {
          if (++guard > 5000) throw new Error("la partita non finisce");
          if (game.phase === Phase.ROUND_OVER) { game.advanceRound(); continue; }
          const move = bots.act(game, game.currentActor(), random);
          if (move.action === "play" && specialOf(move.card) === Special.MATTO) {
            mattoPlays++;
            if (move.as !== Special.JOLLY && move.as !== Special.FUGA) throw new Error("Matto senza scelta");
          }
        }
      } catch (e) {
        check(false, `${where}: ${e.message}`);
        continue;
      }
      games++;
      const tricks = game.schedule.reduce((sum, s) => sum + s.cards, 0);
      check(game.history.length === tricks, `${where}: ${game.history.length} prese nella storia invece di ${tricks}`);
      check(game.history.every((t) => t.winner === trickWinner(t.plays, game.schedule[t.round].trump)), `${where}: storia incoerente`);
      const totals = game.players.map((p) => p.score);
      const sums = game.players.map((_, i) => game.results.reduce((s, r) => s + r.rows[i].delta, 0));
      check(same(totals, sums), `${where}: i punti non tornano con le righe dei round`);
    }
  }
}
check(games === 6 * SETS.length * 3, `partite finite: ${games}`);
check(mattoPlays > 50, `il Matto e' stato giocato solo ${mattoPlays} volte`);

if (failures.length) {
  console.error(`\n✗ ${failures.length} problemi su ${checks} controlli:\n`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`✓ partita speciale — ${checks} controlli superati (${games} partite di bot con speciali e modificatori)`);
process.exit(0);
