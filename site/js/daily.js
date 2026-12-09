/* La sfida del giorno: una partita breve al giorno, uguale per tutti.
 *
 * Dalla data del telefono (come in Wordle) escono il formato (da 4 a 6 round,
 * 2 o 3 avversari con un nome, a volte un round speciale o una regola del
 * giorno), le carte e le risposte dei bot. Chi gioca lo stesso giorno, con la
 * stessa versione del gioco, trova le stesse mani e gli stessi bot: riprovando
 * si impara la mano, come nei rompicapo della campagna.
 *
 * Obiettivo e stelle li tara il telefono, giocando la sfida al posto tuo:
 * - "bravo": il bot esperto, che gioca anche per l'obiettivo;
 * - "rumore": 32 bot esperti e normali che sbagliano una mossa su sette;
 * - "principiante": 64 partite del bot facile, che gioca a caso.
 * L'obiettivo lo raggiungono il bravo e almeno meta' dei bot che sbagliano (4
 * su 10 se e' "vinci la partita"), ma al massimo 3 principianti su 10; la prima
 * stella la prende fra il 20 e il 50% dei bot che sbagliano, la seconda fra l'8
 * e il 25%. Ogni soglia e' stata raggiunta almeno una volta su quelle carte,
 * quindi nessuna sfida e' impossibile. Un formato che non ci sta si scarta e se
 * ne pesca un altro: ne passa circa uno su tre. Le misure su molti giorni le
 * rifa site/tools/daily-sim.mjs.
 *
 * Perche' esca la stessa sfida su ogni telefono, i conti usano solo interi e
 * operazioni IEEE, niente funzioni trascendenti. Le stime dei bot si fanno una
 * volta sola: le mosse dei bot normali ed esperti non usano numeri a caso, e le
 * dichiarazioni consumano sempre gli stessi numeri, qualunque cosa faccia chi
 * gioca. site/tests/daily.mjs lo controlla sul tavolo vero.
 *
 * Qui stanno dati e funzioni pure, il tavolo (quello delle missioni, da
 * campaign.js) e il calcolo in sottofondo (daily-worker.js). Dove salvare sfide
 * e progressi lo decide web/app.js, nella memoria del dispositivo. I testi sono
 * coppie [italiano, inglese], come nella campagna.
 */

import { taskPlay } from "./aims.js";
import * as bots from "./bots.js";
import { missionTable, summarize } from "./campaign.js";
import { Game, Phase, RoundKind, buildDeck, customSchedule, deal, modifierFits, rankOf, suitOf } from "./engine.js";
import { hashSeed, seededRandom } from "./rng.js";

/** Cambia quando cambia il modo di fare le sfide: quelle salvate si rifanno. */
export const VERSION = 1;
const SEED = "dichiaro-sfida-v1";
/** I formati da provare prima di arrendersi: con uno su tre che passa, non succede quasi mai. */
export const FORMATS = 24;
/** Il primo mese della sfida: nella bacheca, i mesi prima non hanno distintivo. */
export const FIRST_MONTH = "2026-12";

const N = RoundKind.NORMAL;
const B = RoundKind.BLIND;
const M = RoundKind.MISERE;
const X = RoundKind.NO_TRUMP;

const pick = (random, xs) => xs[Math.floor(random() * xs.length)];
const seedOf = (...parts) => hashSeed([SEED, ...parts].join(":"));

/* --------------------------------------------------------------- il formato */

// Gli avversari sono i personaggi della campagna.
const CAST = {
  normale: ["Carmela", "Gino", "Il Ragioniere", "La Professoressa"],
  esperto: ["La Sfinge", "Il Maestro", "Donna Clelia", "Il Notaio", "Il Conte"],
};
// Le carte di ogni round: a scendere, a salire, sempre uguali, a onda.
const PATTERNS = {
  4: [[6, 5, 4, 3], [3, 4, 5, 6], [5, 5, 5, 5], [4, 6, 6, 4], [7, 5, 5, 7]],
  5: [[7, 6, 5, 4, 3], [3, 4, 5, 6, 7], [5, 5, 5, 5, 5], [3, 5, 7, 5, 3], [6, 4, 2, 4, 6]],
  6: [[6, 5, 4, 3, 2, 1], [1, 2, 3, 4, 5, 6], [4, 4, 4, 4, 4, 4], [2, 4, 6, 6, 4, 2], [5, 4, 3, 3, 4, 5]],
};
const RULES = ["trump", "double", "no_hook", "first_last", "hidden_bids"];

/**
 * Il formato numero k del giorno: round, avversari, regola, semi di carte e bot.
 * Se il primo non si lascia tarare si prova il secondo, e cosi' via.
 */
export function format(date, k) {
  const random = seededRandom(seedOf(date, k));
  const rounds = pick(random, [4, 4, 5, 5, 6]);
  const cards = pick(random, PATTERNS[rounds]);
  const count = pick(random, [2, 3, 3]);
  const level = pick(random, ["normale", "esperto", "esperto"]);
  const names = [...CAST[level]];
  const opponents = [];
  for (let i = 0; i < count; i++) opponents.push([names.splice(Math.floor(random() * names.length), 1)[0], level]);
  const schedule = cards.map((n) => [n, N]);
  // Un giorno su tre, circa, un round speciale (mai il primo).
  if (random() < 0.35) {
    const at = 1 + Math.floor(random() * (rounds - 1));
    schedule[at] = [schedule[at][0], pick(random, [B, X, M])];
  }
  // Un giorno su tre, circa, una regola del giorno: lo stesso modificatore in ogni round dove ha senso.
  let rule = random() < 0.33 ? pick(random, RULES) : null;
  let modifiers = null;
  if (rule) {
    if (rule === "trump") rule = `trump_${pick(random, ["S", "D", "C"])}`;
    modifiers = customSchedule(schedule).map((spec) => (modifierFits(spec, rule) ? rule : null));
    if (modifiers.every((m) => m === null)) {
      rule = null;
      modifiers = null;
    }
  }
  return {
    date,
    k,
    schedule,
    opponents,
    rule,
    modifiers,
    dealSeed: seedOf(date, k, "carte"),
    botSeed: seedOf(date, k, "bot"),
    pref: seedOf(date, k, "scelta"),
  };
}

/** Le opzioni della partita (vanno a new Game): carte dal seme, round e regola del giorno. */
function gameOptions(f) {
  const options = { random: seededRandom(f.dealSeed), schedule: f.schedule };
  if (f.modifiers) options.modifiers = [...f.modifiers];
  return options;
}

function newGame(f, level) {
  const players = [
    { id: "me", name: "me", isBot: true, botLevel: level },
    ...f.opponents.map(([name, lv], i) => ({ id: `b${i}`, name, isBot: true, botLevel: lv })),
  ];
  return new Game(players, { mode: "fast", ...gameOptions(f) });
}

/**
 * Le mani di ogni round e le stime delle dichiarazioni, calcolate una volta:
 * quelle dei bot (col loro generatore, nell'ordine in cui dichiarano) e quelle
 * di chi gioca, per i bot che giocano al suo posto nella taratura.
 */
export function prepare(f) {
  const n = f.opponents.length + 1;
  const specs = newGame(f, "esperto").schedule;
  const random = seededRandom(f.dealSeed);
  const deck = buildDeck(null);
  const hands = specs.map((spec) => deal(n, spec.cards, random, deck));
  const unseen = (hand) => {
    const held = new Set(hand);
    return deck.filter((c) => !held.has(c));
  };
  const botRandom = seededRandom(f.botSeed);
  const est = specs.map(() => new Array(n).fill(null));
  const me = specs.map(() => ({ esperto: null, normale: null }));
  specs.forEach((spec, r) => {
    if (!spec.hasBidding) return;
    const dealer = r % n;
    for (let s = 1; s <= n; s++) {
      const seat = (dealer + s) % n;
      if (seat === 0) continue;
      est[r][seat] = spec.blindBidding
        ? spec.cards / n + (botRandom() * 1.2 - 0.6)
        : bots.estimateTricks(hands[r][seat], n, spec.trump, unseen(hands[r][seat]), bots.SAMPLES[f.opponents[seat - 1][1]], botRandom);
    }
    for (const level of ["esperto", "normale"]) {
      me[r][level] = spec.blindBidding
        ? spec.cards / n
        : bots.estimateTricks(hands[r][0], n, spec.trump, unseen(hands[r][0]), bots.SAMPLES[level], seededRandom(seedOf(f.date, f.k, "io", r, level)));
    }
  });
  return { specs, hands, est, me };
}

/* ----------------------------------------------------------------- le partite */

// Chi gioca al posto tuo nella taratura. "umano" e "medio" servono solo alle
// verifiche di site/tools/daily-sim.mjs.
const PLAYERS = {
  bravo: { level: "esperto", err: 0 },
  rumore: { level: "esperto", err: 0.15 },
  rumoreN: { level: "normale", err: 0.15 },
  princ: { level: "facile", err: 0 },
  umano: { level: "esperto", err: 0.1 },
  medio: { level: "normale", err: 0.1 },
};

/** Come gioca chi punta all'obiettivo: dichiarazioni da zero, o una carta da prendere o lasciare. */
export function policyKey(goal) {
  if (goal.kind === "zeros") return "zeros";
  if (goal.kind === "take" || goal.kind === "avoid") return `${goal.kind}:${goal.card}`;
  return "plain";
}

function policy(key) {
  if (key === "zeros") return { zeros: true };
  if (key.startsWith("take:")) return { play: taskPlay({ take: [key.slice(5)] }) };
  if (key.startsWith("avoid:")) return { play: taskPlay({ avoid: [key.slice(6)] }) };
  return {};
}

/**
 * Una partita della taratura: al posto tuo un bot (`who`, da PLAYERS), gli
 * avversari dichiarano con le stime fisse e giocano come al tavolo vero.
 */
export function simulate(f, prep, who, key, seed) {
  const player = PLAYERS[who];
  const plan = player.level === "facile" ? {} : policy(key);
  const random = seededRandom(seed);
  const game = newGame(f, player.level);
  for (let moves = 0; !game.isOver; moves++) {
    if (moves > 5000) throw new Error("partita infinita");
    if (game.phase === Phase.ROUND_OVER) {
      game.advanceRound();
      continue;
    }
    const i = game.currentActor();
    const r = game.roundIndex;
    if (i !== 0) {
      if (game.phase === Phase.BIDDING) {
        game.placeBid(game.players[i].id, bots.nearestLegal(game, i, prep.est[r][i]));
      } else {
        const d = bots.chooseMove(game, i);
        game.playCard(game.players[i].id, d.card, d.as);
      }
      continue;
    }
    if (game.phase === Phase.BIDDING) {
      let bid;
      if (player.level === "facile") bid = bots.chooseBid(game, 0, random);
      else {
        const wanted = prep.me[r][player.level];
        const zero = plan.zeros && !game.spec.blindBidding && wanted <= 1 && game.legalBids(0).includes(0);
        bid = zero ? 0 : bots.nearestLegal(game, 0, wanted);
        if (player.err && random() < player.err) {
          const near = game.legalBids(0).filter((b) => Math.abs(b - bid) === 1);
          if (near.length) bid = pick(random, near);
        }
      }
      game.placeBid("me", bid);
      continue;
    }
    if (player.level === "facile") {
      const d = bots.chooseMove(game, 0, random);
      game.playCard("me", d.card, d.as);
      continue;
    }
    if (player.err && random() < player.err) {
      game.playCard("me", pick(random, game.legalCards(0)), null);
      continue;
    }
    const aimed = plan.play ? plan.play(game, 0) : null;
    if (aimed) {
      game.playCard("me", aimed.card, aimed.as || null);
      continue;
    }
    const d = bots.chooseMove(game, 0, random);
    game.playCard("me", d.card, d.as);
  }
  return { game, metrics: metrics(summarize(game, "me")) };
}

/** Quello che conta per obiettivi e stelle, da una partita (anche a meta', vedi missionProgress). */
export function metrics(s) {
  const hit = (r) => r.kind !== M && r.bid === r.tricks;
  const bidding = s.rounds.filter((r) => r.kind !== M);
  let total = 0;
  let lowest = 0;
  for (const r of s.rounds) {
    total += r.delta;
    lowest = Math.min(lowest, total);
  }
  let misses = 0;
  let worst = 0;
  for (const r of bidding) {
    misses = hit(r) ? 0 : misses + 1;
    worst = Math.max(worst, misses);
  }
  const hits = s.rounds.filter(hit).length;
  return {
    hits,
    allHits: hits === bidding.length,
    score: s.score,
    won: s.won,
    margin: s.margin,
    nonneg: lowest >= 0,
    noTwoMiss: worst <= 1,
    zeros: s.rounds.filter((r) => hit(r) && r.bid === 0).length,
    took: s.history.filter((t) => t.winner === s.me).flatMap((t) => t.plays.map((p) => p.card)),
  };
}

/* ------------------------------------------------------- obiettivo e stelle */

// Le condizioni: con una soglia (t) o si'/no. take e avoid hanno una carta.
const PARAM = { hits: "hits", points: "score", zeros: "zeros", margin: "margin" };
const BINARY = {
  win: (m) => m.won,
  noTwoMiss: (m) => m.noTwoMiss,
  allHits: (m) => m.allHits,
  nonneg: (m) => m.nonneg,
  take: (m, o) => m.took.includes(o.card),
  avoid: (m, o) => !m.took.includes(o.card),
};
const GOAL_KINDS = ["hits", "points", "win", "zeros", "take", "avoid"];
const STAR_KINDS = ["hits", "points", "win", "margin", "noTwoMiss", "allHits", "nonneg"];

/** La condizione come test sulle metriche di una partita. */
export const testOf = (o) => (BINARY[o.kind] ? (m) => BINARY[o.kind](m, o) : (m) => m[PARAM[o.kind]] >= o.t);
// Punti e vantaggio a passi di 5, come i punteggi del gioco.
const step = (kind, v) => (kind === "points" || kind === "margin" ? Math.floor(v / 5) * 5 : v);
const frac = (xs, f) => (xs.length ? xs.filter(f).length / xs.length : 0);

function shuffled(seed, xs) {
  const random = seededRandom(seed);
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Le soglie possibili di un tipo di condizione, dalla piu' dura. */
function thresholds(kind, runs, extra = {}) {
  if (BINARY[kind]) return [{ kind, ...extra }];
  const values = [...new Set(runs.map((m) => step(kind, m[PARAM[kind]])))].sort((a, b) => b - a);
  return values
    .filter((t) => !(kind === "margin" && t < 10) && !((kind === "hits" || kind === "zeros") && t < 1))
    .map((t) => ({ kind, t }));
}

// Quante partite per gruppo, quanti tipi di obiettivo provare (pescati coi pesi) e le soglie.
const CFG = {
  runs: { bravo: 1, rumore: 16, rumoreN: 16, princ: 64 },
  tries: 3,
  weight: { win: 3, points: 3, hits: 3, take: 2, avoid: 2, zeros: 1 },
  goalMin: { win: 0.4, other: 0.5 },
  princMax: 0.3,
  star1: [0.2, 0.5],
  star2: [0.08, 0.25],
};

/** Le partite della taratura di un gruppo, sempre le stesse: i semi vengono da data e formato. */
export function calibration(f, prep, who, key) {
  return Array.from({ length: CFG.runs[who] }, (_, j) => simulate(f, prep, who, key, seedOf(f.date, f.k, who, j)).metrics);
}

/**
 * Obiettivo e due stelle per un formato, o { fail } se non ci stanno. Gli
 * obiettivi sulle carte usano le Donne, i Re e gli Assi che ti arrivano in mano.
 */
export function choose(f, prep) {
  const hasMisere = prep.specs.some((s) => s.kind === M);
  const sims = {};
  const runs = (who, key) => {
    const id = `${who}/${key}`;
    if (!sims[id]) sims[id] = calibration(f, prep, who, key);
    return sims[id];
  };
  const princ = runs("princ", "plain");
  const mine = [...new Set(prep.hands.flatMap((h, r) => (prep.specs[r].hasBidding ? h[0].filter((c) => rankOf(c) >= 12) : [])))].sort();
  const goals = [
    { kind: "hits", key: "plain" },
    { kind: "points", key: "plain" },
    { kind: "win", key: "plain" },
    { kind: "zeros", key: "zeros" },
    ...shuffled(f.pref + 1, mine).map((card) => ({ kind: "take", card, key: `take:${card}` })),
    ...shuffled(f.pref + 2, mine).map((card) => ({ kind: "avoid", card, key: `avoid:${card}` })),
  ];
  const kinds = [];
  for (const kind of shuffled(f.pref, Object.keys(CFG.weight).flatMap((k) => Array(CFG.weight[k]).fill(k)))) {
    if (!kinds.includes(kind)) kinds.push(kind);
  }
  const why = [];
  const label = (g) => g.kind + (g.card ? ` ${g.card}` : "");
  for (const g of kinds.slice(0, CFG.tries).flatMap((kind) => goals.filter((x) => x.kind === kind))) {
    const bravo = runs("bravo", g.key);
    const extra = g.card ? { card: g.card } : {};
    // Prima il bravo da solo: se nemmeno lui ci arriva, inutile far giocare gli altri.
    if (!thresholds(g.kind, bravo, extra).some((o) => bravo.some(testOf(o)) && frac(princ, testOf(o)) <= CFG.princMax)) {
      why.push(`${label(g)} (bravo)`);
      continue;
    }
    const noisy = [...runs("rumore", g.key), ...runs("rumoreN", g.key)];
    const all = [...bravo, ...noisy];
    const goal = thresholds(g.kind, all, extra).find((o) => {
      const t = testOf(o);
      return bravo.some(t) && frac(noisy, t) >= (CFG.goalMin[g.kind] ?? CFG.goalMin.other) && frac(princ, t) <= CFG.princMax;
    });
    if (!goal) {
      why.push(label(g));
      continue;
    }
    const G = testOf(goal);
    const starKinds = ["hits", "points", "win", "margin", "noTwoMiss", "allHits", ...(hasMisere ? ["nonneg"] : [])];
    const star = (salt, [lo, hi], taken) => {
      for (const kind of shuffled(f.pref + salt, starKinds)) {
        for (const o of thresholds(kind, all)) {
          // Niente doppioni: una soglia dello stesso tipo deve essere piu' dura.
          if (taken.some((a) => a.kind === o.kind && (a.t === undefined || o.t === undefined || o.t <= a.t))) continue;
          const t = testOf(o);
          const both = (m) => G(m) && t(m);
          const share = frac(noisy, both);
          if (!all.some(both) || share < lo || share > hi) continue;
          if (frac(princ, both) > (lo > 0.1 ? 0.1 : 0.05)) continue;
          if (frac(noisy.filter(G), t) > 0.9) continue; // verrebbe da se' con l'obiettivo
          return o;
        }
      }
      return null;
    };
    const first = star(3, CFG.star1, [goal]);
    if (!first) {
      why.push(`${g.kind}: stella 1`);
      continue;
    }
    const second = star(4, CFG.star2, [goal, first]);
    if (!second) {
      why.push(`${g.kind}: stella 2`);
      continue;
    }
    return { goal, stars: [first, second], key: g.key, why };
  }
  return { fail: true, why };
}

/* ----------------------------------------------------------------- la sfida */

const clean = (o) => ({ kind: o.kind, ...(o.t !== undefined ? { t: o.t } : {}), ...(o.card ? { card: o.card } : {}) });

function challenge(f, goal, stars) {
  return {
    v: VERSION,
    date: f.date,
    k: f.k,
    schedule: f.schedule,
    opponents: f.opponents,
    rule: f.rule,
    modifiers: f.modifiers,
    dealSeed: f.dealSeed,
    botSeed: f.botSeed,
    goal: clean(goal),
    stars: stars.map(clean),
  };
}

/**
 * La sfida di un giorno ("2026-12-08"): un oggetto JSON da salvare cosi' com'e'.
 * Sul telefono ci vuole da mezzo secondo a qualche secondo: meglio in
 * sottofondo, con computeChallenge. `formats` serve ai test della riserva.
 */
export function challengeFor(date, formats = FORMATS) {
  if (!validDate(date)) throw new Error(`data non valida: ${date}`);
  for (let k = 0; k < formats; k++) {
    const f = format(date, k);
    const found = choose(f, prepare(f));
    if (!found.fail) return challenge(f, found.goal, found.stars);
  }
  // Ventiquattro formati scartati di fila: obiettivo e stelle dalla partita del bravo,
  // che ci e' arrivato (vedi daily-sim per quanto e' raro).
  const f = format(date, 0);
  const m = simulate(f, prepare(f), "bravo", "plain", seedOf(date, "riserva")).metrics;
  const points = step("points", m.score);
  const stars = [{ kind: "points", t: points }, m.won ? { kind: "win" } : { kind: "hits", t: Math.max(1, m.hits) }];
  return { ...challenge(f, { kind: "points", t: points - 10 }, stars), fallback: true };
}

function validCondition(o, kinds) {
  if (!o || typeof o !== "object" || !kinds.includes(o.kind)) return false;
  if (PARAM[o.kind] && !(Number.isInteger(o.t) && Math.abs(o.t) < 1000)) return false;
  if ((o.kind === "take" || o.kind === "avoid") && !/^[QKA][HDCS]$/.test(o.card)) return false;
  return true;
}

/**
 * Una sfida salvata, senza fidarsi: se non torna (o e' di un'altra versione)
 * null, e la si rifa. Formato, carte e avversari si ricalcolano dal numero del
 * formato: dal salvataggio vengono solo obiettivo e stelle.
 */
export function parseChallenge(raw, date) {
  let data = raw;
  try {
    if (typeof raw === "string") data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || data.v !== VERSION || data.date !== date || !validDate(date)) return null;
  if (!Number.isInteger(data.k) || data.k < 0 || data.k >= FORMATS) return null;
  if (!validCondition(data.goal, GOAL_KINDS)) return null;
  if (!Array.isArray(data.stars) || data.stars.length !== 2 || !data.stars.every((o) => validCondition(o, STAR_KINDS))) return null;
  const out = challenge(format(date, data.k), data.goal, data.stars);
  if (data.fallback === true) out.fallback = true;
  return out;
}

/* ------------------------------------------------------------------- i testi */

const RANK_NAMES = { 12: ["la Donna", "the queen"], 13: ["il Re", "the king"], 14: ["l'Asso", "the ace"] };
const SUIT_NAMES = { H: ["cuori", "hearts"], D: ["quadri", "diamonds"], C: ["fiori", "clubs"], S: ["picche", "spades"] };

function cardNames(card) {
  const [rankIt, rankEn] = RANK_NAMES[rankOf(card)];
  const [suitIt, suitEn] = SUIT_NAMES[suitOf(card)];
  return [`${rankIt} di ${suitIt}`, `${rankEn} of ${suitEn}`];
}

/** Il testo di una condizione, [italiano, inglese]. */
export function conditionText(o) {
  const t = o.t;
  switch (o.kind) {
    case "win":
      return ["Vinci la partita", "Win the game"];
    case "hits":
      return t === 1
        ? ["Centra almeno una dichiarazione", "Make at least one declaration"]
        : [`Centra almeno ${t} dichiarazioni`, `Make at least ${t} declarations`];
    case "points":
      return [`Chiudi con almeno ${t} punti`, `Finish with at least ${t} points`];
    case "zeros":
      return t === 1
        ? ["Centra una dichiarazione da zero", "Make a zero declaration"]
        : [`Centra almeno ${t} dichiarazioni da zero`, `Make at least ${t} zero declarations`];
    case "margin":
      return [`Vinci con almeno ${t} punti di vantaggio`, `Win by at least ${t} points`];
    case "noTwoMiss":
      return ["Non sbagliare mai due dichiarazioni di fila", "Never miss two declarations in a row"];
    case "allHits":
      return ["Centra tutte le dichiarazioni", "Make every declaration"];
    case "nonneg":
      return ["Non scendere mai sotto zero punti", "Never drop below zero points"];
    case "take": {
      const [it, en] = cardNames(o.card);
      return [`Prendi la presa con ${it}`, `Win the trick with ${en}`];
    }
    case "avoid": {
      const [it, en] = cardNames(o.card);
      return [`Non prendere mai la presa con ${it}`, `Never win the trick with ${en}`];
    }
    default:
      throw new Error(`condizione sconosciuta: ${o.kind}`);
  }
}

// Il nome della sfida, dal tipo di obiettivo: tre per tipo, scelti dalla data.
const TITLES = {
  hits: [["La mano ferma", "The steady hand"], ["Conti giusti", "Spot on"], ["Colpo d'occhio", "A sharp eye"]],
  points: [["Il bottino", "The haul"], ["Cassa piena", "A full purse"], ["La serata buona", "A good night"]],
  win: [["Testa a testa", "Head to head"], ["Il primo posto", "First place"], ["Chi la spunta", "Last one standing"]],
  zeros: [["Mani vuote", "Empty hands"], ["Lo zero che vale", "Zero counts"], ["Niente di niente", "Nothing at all"]],
  take: [["La carta giusta", "The right card"], ["Caccia alla carta", "Card hunt"], ["Presa d'autore", "A signature trick"]],
  avoid: [["Patata bollente", "Hot potato"], ["Lontano dai guai", "Out of trouble"], ["Alla larga", "Steer clear"]],
};

export function challengeTitle(spec) {
  const list = TITLES[spec.goal.kind];
  return list[hashSeed(`${SEED}:${spec.date}:titolo`) % list.length];
}

/* ------------------------------------------------------- la partita al tavolo */

/** La sfida come missione della campagna: avversari, round, obiettivo e stelle con il loro test. */
export function dailyMission(spec) {
  const condition = (o) => {
    const test = testOf(o);
    return { text: conditionText(o), test: (s) => test(metrics(s)) };
  };
  const mission = {
    id: `sfida-${spec.date}`,
    title: challengeTitle(spec),
    opponents: spec.opponents,
    schedule: spec.schedule,
    goal: condition(spec.goal),
    stars: spec.stars.map(condition),
  };
  // La carta dell'obiettivo ha il sigillo, in mano e sul tavolo.
  if (spec.goal.card) mission.marked = [spec.goal.card];
  return mission;
}

/** Opzioni della partita e generatore dei bot, nuovi a ogni tentativo: stesse carte, stesse risposte. */
export function dailySetup(spec) {
  return { options: gameOptions(spec), botRandom: seededRandom(spec.botSeed) };
}

/** Il tavolo della sfida: quello delle missioni (campaign.js), con le sue opzioni. */
export function dailyTable(handlers, spec) {
  return missionTable(handlers, dailyMission(spec), dailySetup(spec));
}

/* ------------------------------------------------------------- date e mesi */

const pad = (n) => String(n).padStart(2, "0");

/** Il giorno del telefono, "2026-12-08". */
export function dateKey(when = new Date()) {
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
}

const daysIn = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function validDate(date) {
  const m = typeof date === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return year >= 2000 && year < 3000 && month >= 1 && month <= 12 && day >= 1 && day <= daysIn(year, month);
}

/** I giorni del mese ("2026-12"), in ordine. */
export function monthDays(month) {
  const [year, m] = month.split("-").map(Number);
  return Array.from({ length: daysIn(year, m) }, (_, i) => `${month}-${pad(i + 1)}`);
}

/** Si gioca oggi e si recuperano i giorni passati del mese; i mesi chiusi no. */
export function playable(date, today) {
  return validDate(date) && validDate(today) && date.slice(0, 7) === today.slice(0, 7) && date <= today;
}

/* --------------------------------------------------- progressi e distintivi */

/*
 * Lo stato salvato: per ogni giorno se l'obiettivo e' riuscito, le stelle bonus
 * prese (restano tue anche se non le rifai, come in campagna), i tentativi e la
 * partita migliore, quella da condividere (stelle, punti e com'e' andato ogni
 * round). In `earned`, il giorno in cui hai preso ogni distintivo.
 */
export const TIERS = ["bronzo", "argento", "oro", "platino"];
const BRONZE = 7;
const SILVER = 15;

export function emptyDaily() {
  return { v: 1, days: {}, earned: {} };
}

function cleanBest(best) {
  if (!best || typeof best !== "object") return null;
  if (!Number.isInteger(best.stars) || best.stars < 0 || best.stars > 3 || !Number.isFinite(best.score)) return null;
  const squares = best.squares;
  if (!Array.isArray(squares) || !squares.length || squares.length > 10 || !squares.every((x) => typeof x === "boolean")) return null;
  return { stars: best.stars, score: best.score, squares: [...squares] };
}

/** Legge lo stato salvato senza fidarsi: quello che non torna si scarta. */
export function parseDaily(raw) {
  let data = raw;
  try {
    if (typeof raw === "string") data = JSON.parse(raw);
  } catch {
    return emptyDaily();
  }
  const out = emptyDaily();
  if (!data || typeof data !== "object") return out;
  if (data.days && typeof data.days === "object") {
    for (const [date, saved] of Object.entries(data.days)) {
      if (!validDate(date) || !saved || typeof saved !== "object") continue;
      const done = saved.done === true;
      out.days[date] = {
        done,
        stars: [0, 1].map((i) => done && Array.isArray(saved.stars) && saved.stars[i] === true),
        tries: Number.isInteger(saved.tries) && saved.tries > 0 ? saved.tries : 0,
        best: cleanBest(saved.best),
      };
    }
  }
  if (data.earned && typeof data.earned === "object") {
    for (const [month, tiers] of Object.entries(data.earned)) {
      if (!validDate(`${month}-01`) || !tiers || typeof tiers !== "object") continue;
      const kept = {};
      for (const tier of TIERS) if (validDate(tiers[tier])) kept[tier] = tiers[tier];
      if (Object.keys(kept).length) out.earned[month] = kept;
    }
  }
  return out;
}

/** Le stelle di un giorno, come in campagna: l'obiettivo, piu' le bonus prese in qualunque tentativo. */
export function dayStars(progress, date) {
  const saved = progress.days[date];
  if (!saved || !saved.done) return 0;
  return 1 + saved.stars.filter(Boolean).length;
}

/**
 * Come va un mese: sfide riuscite, quelle con tre stelle, il distintivo preso e
 * il prossimo da prendere (have su need). Bronzo con 7 sfide riuscite, argento
 * con 15, oro con tutte, platino con tutte e tre le stelle in ogni giorno.
 */
export function monthStatus(progress, month) {
  const days = monthDays(month);
  const done = days.filter((d) => progress.days[d]?.done).length;
  const perfect = days.filter((d) => dayStars(progress, d) === 3).length;
  const stars = days.reduce((n, d) => n + dayStars(progress, d), 0);
  const all = days.length;
  const tier = perfect === all ? "platino" : done === all ? "oro" : done >= SILVER ? "argento" : done >= BRONZE ? "bronzo" : null;
  const next = {
    null: { tier: "bronzo", have: done, need: BRONZE },
    bronzo: { tier: "argento", have: done, need: SILVER },
    argento: { tier: "oro", have: done, need: all },
    oro: { tier: "platino", have: perfect, need: all },
    platino: null,
  }[tier];
  return { month, days: all, done, perfect, stars, tier, next, earned: { ...(progress.earned[month] || {}) } };
}

/**
 * Aggiunge l'esito di una partita del giorno `date`, giocata oggi (`today`):
 * restituisce lo stato nuovo, il distintivo appena preso (o null) e se e' la
 * partita migliore del giorno (piu' stelle, a parita' piu' punti).
 */
export function recordDaily(progress, date, evaluation, squares, score, today) {
  const month = date.slice(0, 7);
  const before = monthStatus(progress, month).tier;
  const old = progress.days[date] || { done: false, stars: [false, false], tries: 0, best: null };
  const goal = !!evaluation.goal;
  const game = {
    stars: goal ? 1 + evaluation.stars.filter(Boolean).length : 0,
    score: Number.isFinite(score) ? score : 0,
    squares: squares.map(Boolean),
  };
  const better = !old.best || game.stars > old.best.stars || (game.stars === old.best.stars && game.score > old.best.score);
  const next = {
    v: 1,
    days: {
      ...progress.days,
      [date]: {
        done: old.done || goal,
        stars: [0, 1].map((i) => !!old.stars[i] || (goal && !!evaluation.stars[i])),
        tries: old.tries + 1,
        best: better ? game : old.best,
      },
    },
    earned: { ...progress.earned },
  };
  const after = monthStatus(next, month).tier;
  let badge = null;
  if (after !== before) {
    badge = after;
    // Si puo' saltare un gradino (l'ultimo giorno del mese, l'oro e il platino insieme): contano tutti.
    const earned = { ...(next.earned[month] || {}) };
    for (const tier of TIERS.slice(TIERS.indexOf(before) + 1, TIERS.indexOf(after) + 1)) earned[tier] = earned[tier] || today;
    next.earned[month] = earned;
  }
  return { progress: next, badge, best: better };
}

/* -------------------------------------------------------------- condivisione */

const MONTHS = [
  ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"],
  ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
];

/**
 * Il risultato da condividere, senza carte e senza dati tuoi: la partita
 * migliore del giorno, un quadratino per round (verde: dichiarazione centrata;
 * A PERDERE, nessuna presa o tutte). "Dichiaro · 8 dic · ★★☆ · 🟩🟩⬜🟩"
 */
export function shareText(date, best, lang = "it") {
  const l = lang === "en" ? 1 : 0;
  const month = MONTHS[l][Number(date.slice(5, 7)) - 1].slice(0, 3);
  const day = Number(date.slice(8, 10));
  const when = l ? `${month} ${day}` : `${day} ${month}`;
  const stars = "★".repeat(best.stars) + "☆".repeat(3 - best.stars);
  const squares = best.squares.map((ok) => (ok ? "🟩" : "⬜")).join("");
  return `Dichiaro · ${when} · ${stars} · ${squares}`;
}

/* ------------------------------------------------------------ in sottofondo */

/**
 * La sfida del giorno senza bloccare lo schermo: in un worker (daily-worker.js,
 * stessa versione di questo modulo). Dove i worker di tipo module non ci sono,
 * o qualcosa va storto, la si calcola qui, dopo aver lasciato disegnare la
 * pagina ("Preparo la sfida..."). Con mainThread false, in quel caso, null:
 * serve al calcolo all'avvio, che non deve fermare niente.
 */
export function computeChallenge(date, { mainThread = true } = {}) {
  return new Promise((resolve, reject) => {
    let worker = null;
    let settled = false;
    const finish = (spec) => {
      if (settled) return;
      settled = true;
      if (worker) worker.terminate();
      resolve(spec);
    };
    const here = () => {
      if (worker) worker.terminate();
      worker = null;
      if (!mainThread) return finish(null);
      setTimeout(() => {
        if (settled) return;
        try {
          finish(challengeFor(date));
        } catch (err) {
          settled = true;
          reject(err);
        }
      }, 30);
    };
    if (typeof Worker === "undefined") return here();
    try {
      const url = new URL(`./daily-worker.js${new URL(import.meta.url).search}`, import.meta.url);
      worker = new Worker(url, { type: "module" });
    } catch {
      return here();
    }
    worker.onmessage = (event) => {
      const spec = parseChallenge(event.data, date);
      if (spec) finish(spec);
      else here();
    };
    worker.onerror = (event) => {
      if (event && event.preventDefault) event.preventDefault();
      here();
    };
    worker.postMessage(date);
  });
}

/* ------------------------------------------------------------- per web/app.js */

// app.js e' uno script classico: trova la sfida qui, come trova la campagna in
// window.TRANS_CAMPAIGN. Nei test (Node) e nel worker window non c'e'.
if (typeof window !== "undefined") {
  window.TRANS_DAILY = {
    VERSION, FIRST_MONTH, TIERS,
    dateKey, validDate, monthDays, playable,
    computeChallenge, parseChallenge, challengeTitle, conditionText, dailyMission,
    emptyDaily, parseDaily, dayStars, monthStatus, recordDaily, shareText,
  };
}
