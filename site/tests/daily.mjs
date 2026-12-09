/* La sfida del giorno: sempre uguale per la stessa data, valida, con obiettivo e
 * stelle raggiunti almeno una volta nella taratura; il tavolo vero da' le stesse
 * carte e le stesse risposte dei bot della taratura; progressi, distintivi,
 * condivisione e calcolo in sottofondo (con la riserva quando il worker manca).
 *
 *   node site/tests/daily.mjs
 */

import {
  FORMATS, TIERS, VERSION, calibration, challengeFor, challengeTitle, computeChallenge, conditionText, dailyMission,
  dailySetup, dailyTable, dateKey, dayStars, emptyDaily, format, metrics, monthDays, monthStatus, parseChallenge,
  parseDaily, playable, policyKey, prepare, recordDaily, shareText, simulate, testOf, validDate,
} from "../js/daily.js";
import { evaluate, summarize } from "../js/campaign.js";
import { Game, MODIFIERS, RoundKind, customSchedule, modifierFits, rankOf } from "../js/engine.js";
import { seededRandom } from "../js/rng.js";
import * as bots from "../js/bots.js";

let checks = 0;
const failures = [];
function check(condition, message) {
  checks++;
  if (!condition) failures.push(message);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const texts = (pair) => Array.isArray(pair) && pair.length === 2 && pair.every((t) => typeof t === "string" && t.trim() && !t.includes("undefined"));

// Un giorno ogni tre di un mese e qualche giorno sparso: anni bisestili, inizio e fine
// d'anno. Il 21 dicembre e il 18 febbraio, senza il limite su chi gioca a caso,
// avrebbero un obiettivo da lotteria.
const DATES = [
  ...monthDays("2026-12").filter((_, i) => i % 3 === 0),
  "2026-12-21", "2027-01-01", "2027-02-18", "2027-06-15", "2028-02-29", "2031-12-31",
];

/* ------------------------------------------------------- date e calendario */

check(dateKey(new Date(2026, 11, 8, 23, 59)) === "2026-12-08" && dateKey(new Date(2027, 0, 1, 0, 1)) === "2027-01-01",
      "il giorno del telefono e' sbagliato");
check(monthDays("2026-12").length === 31 && monthDays("2028-02").length === 29 && monthDays("2027-02").length === 28
      && monthDays("2026-11").at(-1) === "2026-11-30" && monthDays("2026-12")[0] === "2026-12-01", "i giorni del mese sono sbagliati");
for (const bad of ["2026-02-30", "2027-02-29", "2026-13-01", "2026-1-01", "26-12-01", "", null, 20261208, "2026-12-08T00", "__proto__"]) {
  check(!validDate(bad), `data non valida accettata: ${bad}`);
}
check(validDate("2028-02-29") && validDate("2026-12-31"), "data valida rifiutata");
check(playable("2026-12-08", "2026-12-08") && playable("2026-12-01", "2026-12-08"), "oggi o un giorno passato del mese non si gioca");
check(!playable("2026-12-09", "2026-12-08"), "si gioca un giorno futuro");
check(!playable("2026-11-30", "2026-12-08"), "si gioca un giorno di un mese chiuso");
check(!playable("2025-12-08", "2026-12-08") && !playable("2026-12-32", "2026-12-08"), "si gioca un giorno dell'anno prima o che non esiste");

/* ------------------------------------- i formati di un anno, senza la taratura */

{
  // Il formato costa poco: si guardano i primi quattro di ogni giorno di un anno.
  const problems = [];
  let special = 0;
  let rule = 0;
  let total = 0;
  for (let month = 1; month <= 12; month++) {
    for (const date of monthDays(`2027-${String(month).padStart(2, "0")}`)) {
      for (let k = 0; k < 4; k++) {
        const f = format(date, k);
        total++;
        const plan = customSchedule(f.schedule);
        const kinds = plan.map((r) => r.kind);
        const specials = kinds.filter((kind) => kind !== RoundKind.NORMAL).length;
        special += specials > 0;
        rule += f.rule !== null;
        if (plan.length < 4 || plan.length > 6 || kinds[0] !== RoundKind.NORMAL || specials > 1) problems.push(`${date}/${k}: round ${kinds}`);
        const names = f.opponents.map(([n]) => n);
        if (names.length < 2 || names.length > 3 || new Set(names).size !== names.length) problems.push(`${date}/${k}: avversari ${names}`);
        // La regola del giorno vale in ogni round dove ha senso, e solo li'.
        if (f.rule && !plan.every((r, i) => f.modifiers[i] === (modifierFits(r, f.rule) ? f.rule : null))) {
          problems.push(`${date}/${k}: regola ${f.rule} nei round ${f.modifiers}`);
        }
      }
    }
  }
  check(problems.length === 0, `formati non validi: ${problems.slice(0, 3).join("; ")}`);
  // Un round speciale e una regola del giorno, ciascuno circa una volta su tre.
  check(special / total > 0.28 && special / total < 0.42 && rule / total > 0.2 && rule / total < 0.4,
        `round speciali ${(100 * special / total).toFixed(0)}%, regole ${(100 * rule / total).toFixed(0)}%`);
}

/* --------------------------------------------- le sfide: sempre uguali e valide */

const LEVELS = new Set(["normale", "esperto"]);
const specs = new Map();
for (const date of DATES) {
  const spec = challengeFor(date);
  specs.set(date, spec);
  const where = `sfida del ${date}`;
  check(same(spec, challengeFor(date)), `${where}: due calcoli danno sfide diverse`);
  check(same(parseChallenge(JSON.stringify(spec), date), spec), `${where}: salvata e riletta non e' piu' la stessa`);
  check(spec.v === VERSION && spec.date === date && Number.isInteger(spec.k) && spec.k >= 0 && spec.k < FORMATS, `${where}: intestazione sbagliata`);

  // Il formato: da 4 a 6 round, un solo round speciale e mai il primo, 2 o 3 avversari con un nome.
  let plan = null;
  try { plan = customSchedule(spec.schedule); } catch { plan = null; }
  check(plan && plan.length >= 4 && plan.length <= 6, `${where}: round non validi`);
  if (!plan) continue;
  const special = plan.filter((r) => r.kind !== RoundKind.NORMAL);
  check(special.length <= 1 && plan[0].kind === RoundKind.NORMAL, `${where}: round speciali ${special.length}, il primo e' ${plan[0].kind}`);
  check(spec.opponents.length >= 2 && spec.opponents.length <= 3 && spec.opponents.every(([n, l]) => n && LEVELS.has(l))
        && new Set(spec.opponents.map(([n]) => n)).size === spec.opponents.length && new Set(spec.opponents.map(([, l]) => l)).size === 1,
        `${where}: avversari ${JSON.stringify(spec.opponents)}`);
  check(spec.rule === null ? spec.modifiers === null
        : MODIFIERS.includes(spec.rule) && spec.modifiers.length === plan.length && spec.modifiers.every((m) => m === null || m === spec.rule)
          && spec.modifiers.some((m) => m === spec.rule),
        `${where}: regola del giorno ${spec.rule} e modificatori ${JSON.stringify(spec.modifiers)}`);

  // Obiettivo e stelle: due stelle, testi nelle due lingue, la carta del compito arriva in mano.
  check(spec.stars.length === 2 && [spec.goal, ...spec.stars].every((o) => texts(conditionText(o))), `${where}: obiettivo o stelle senza testo`);
  check(texts(challengeTitle(spec)), `${where}: la sfida non ha un nome`);
  const f = format(date, spec.k);
  const prep = prepare(f);
  if (spec.goal.card) {
    check(rankOf(spec.goal.card) >= 12 && prep.hands.some((h, r) => prep.specs[r].hasBidding && h[0].includes(spec.goal.card)),
          `${where}: la carta del compito ${spec.goal.card} non ti arriva mai in mano`);
    check(same(dailyMission(spec).marked, [spec.goal.card]), `${where}: la carta del compito non ha il sigillo`);
  } else {
    check(dailyMission(spec).marked === undefined, `${where}: un sigillo senza compito`);
  }

  // Nessuna sfida impossibile: nella taratura il bravo raggiunge l'obiettivo, e ogni
  // stella e' stata presa insieme all'obiettivo almeno una volta.
  const key = policyKey(spec.goal);
  const bravo = calibration(f, prep, "bravo", key);
  const all = [...bravo, ...calibration(f, prep, "rumore", key), ...calibration(f, prep, "rumoreN", key)];
  const goal = testOf(spec.goal);
  check(bravo.some(goal), `${where}: nemmeno il bravo raggiunge l'obiettivo`);
  spec.stars.forEach((star, i) => {
    const test = testOf(star);
    check(all.some((m) => goal(m) && test(m)), `${where}: la stella ${i + 1} non e' mai stata presa con l'obiettivo`);
  });
  // E non e' una lotteria: chi gioca a caso raggiunge l'obiettivo al massimo 3 volte su 10.
  const princ = calibration(f, prep, "princ", key);
  check(princ.filter(goal).length <= 0.3 * princ.length, `${where}: chi gioca a caso raggiunge l'obiettivo ${princ.filter(goal).length} volte su ${princ.length}`);
}
// Date diverse, carte diverse.
check(new Set([...specs.values()].map((s) => JSON.stringify(prepare(format(s.date, s.k)).hands[0]))).size === specs.size,
      "due giorni hanno le stesse carte");
// La varieta' c'e': in un mese escono obiettivi di piu' tipi.
check(new Set([...specs.values()].map((s) => s.goal.kind)).size >= 3, "nel mese escono meno di tre tipi di obiettivo");

{
  // La riserva, se nessun formato si lascia tarare: obiettivo e stelle dalla partita del bravo.
  const date = "2026-12-08";
  const spec = challengeFor(date, 0);
  check(spec.fallback === true && spec.k === 0 && spec.goal.kind === "points", "la sfida di riserva non e' quella attesa");
  check(same(parseChallenge(JSON.stringify(spec), date), spec), "la sfida di riserva salvata non si rilegge");
  const f = format(date, 0);
  const m = simulate(f, prepare(f), "bravo", "plain", 1).metrics;
  check([spec.goal, ...spec.stars].every((o) => testOf(o)(m)), "nella sfida di riserva il bravo non prende obiettivo e stelle");
  check(spec.stars.every((o) => texts(conditionText(o))), "la sfida di riserva non ha i testi");
}

{
  // Una sfida salvata non si prende per buona: versione, data, tipi, soglie e carte.
  const date = DATES[0];
  const spec = specs.get(date);
  const bad = [
    "non e' json", null, 42, [], {},
    { ...spec, v: VERSION + 1 }, { ...spec, date: "2026-12-02" }, { ...spec, k: FORMATS }, { ...spec, k: -1 }, { ...spec, k: 1.5 },
    { ...spec, goal: { kind: "margin", t: 10 } }, { ...spec, goal: { kind: "boh" } }, { ...spec, goal: { kind: "hits", t: "3" } },
    { ...spec, goal: { kind: "hits", t: 2.5 } }, { ...spec, goal: { kind: "take", card: "2H" } }, { ...spec, goal: { kind: "avoid" } },
    { ...spec, stars: [spec.stars[0]] }, { ...spec, stars: [spec.stars[0], { kind: "take", card: "AS" }] },
    { ...spec, stars: [spec.stars[0], { kind: "points", t: 1e9 }] },
  ];
  bad.forEach((raw, i) => check(parseChallenge(typeof raw === "string" ? raw : JSON.stringify(raw), date) === null, `sfida salvata guasta accettata (${i})`));
  check(parseChallenge(JSON.stringify({ ...spec, date: "2026-02-30" }), "2026-02-30") === null, "sfida accettata per una data che non esiste");
  // Il formato si ricalcola: avversari o carte cambiati nel salvataggio non contano.
  const tampered = { ...spec, opponents: [["Io", "facile"], ["Tu", "facile"]], dealSeed: 1, schedule: [[7, "normal"]] };
  check(same(parseChallenge(JSON.stringify(tampered), date), spec), "dal salvataggio si prendono avversari o carte");
}

/* ------------------------------- la partita al tavolo: le stesse della taratura */

const join = (link) => link.send({ type: "join", room: null, name: "Luigi", player_id: null, secret: null });

/**
 * Gioca la sfida nel tavolo vero: chi gioca muove con il bot normale e un
 * generatore suo, i bot rispondono col generatore del tavolo, come farebbe il
 * tavolo da solo.
 */
function playTable(spec, seed) {
  const inbox = [];
  const link = dailyTable({ onOpen() {}, onMessage: (m) => inbox.push(m), onClose() {} }, spec);
  join(link);
  const table = link.table;
  const mine = seededRandom(seed);
  const hands = [];
  let guard = 0;
  while (!table.game.isOver) {
    if (++guard > 3000) throw new Error(`${spec.date}: la partita non finisce`);
    const game = table.game;
    if (hands.length === game.roundIndex) hands.push(game.players.map((p) => [...p.hand]));
    if (game.phase === "round_over") {
      link.send({ type: "next_round" });
      continue;
    }
    const i = game.currentActor();
    bots.act(game, i, i > 0 ? table.botRandom : mine);
    table.broadcast();
  }
  const game = table.game;
  link.close();
  return { game, hands, inbox };
}

/** Le stesse mosse di chi gioca, con i bot della taratura: dichiarano con le stime fisse. */
function replayCached(spec, prep, live) {
  const players = [{ id: "me", name: "me" }, ...spec.opponents.map(([name, level], i) => ({ id: `b${i}`, name, isBot: true, botLevel: level }))];
  const game = new Game(players, { mode: "fast", ...dailySetup(spec).options });
  const cards = live.results.map(() => []);
  for (const t of live.history) for (const p of t.plays) if (p.player === 0) cards[t.round].push(p.card);
  const next = cards.map(() => 0);
  while (!game.isOver) {
    if (game.phase === "round_over") {
      game.advanceRound();
      continue;
    }
    const i = game.currentActor();
    const r = game.roundIndex;
    if (i === 0) {
      if (game.phase === "bidding") game.placeBid("me", live.results[r].rows[0].bid);
      else game.playCard("me", cards[r][next[r]++], null);
    } else if (game.phase === "bidding") {
      game.placeBid(game.players[i].id, bots.nearestLegal(game, i, prep.est[r][i]));
    } else {
      const d = bots.chooseMove(game, i);
      game.playCard(game.players[i].id, d.card, d.as);
    }
  }
  return game;
}

const trace = (game) => JSON.stringify([game.history, game.results.map((r) => r.rows.map((row) => [row.bid, row.tricks, row.delta]))]);

for (const date of DATES.slice(0, 6)) {
  const spec = specs.get(date);
  const where = `sfida del ${date}`;
  const f = format(date, spec.k);
  const prep = prepare(f);
  for (const seed of [1, 2, 3]) {
    const { game, hands, inbox } = playTable(spec, seed);
    // Le carte del tavolo sono quelle della taratura, round per round.
    check(same(hands.map((h) => h), prep.hands), `${where}: il tavolo distribuisce carte diverse dalla taratura`);
    // E i bot rispondono come nella taratura (stime fisse), qualunque cosa faccia chi gioca.
    check(trace(replayCached(spec, prep, game)) === trace(game), `${where}, partita ${seed}: i bot del tavolo non sono quelli della taratura`);
    const result = inbox.find((m) => m.type === "campaign_result");
    check(result && result.mission === `sfida-${date}`, `${where}: a fine partita non arriva l'esito`);
    if (!result) continue;
    const summary = summarize(game, game.players[0].id);
    const m = metrics(summary);
    const goal = testOf(spec.goal)(m);
    check(same({ goal: result.goal, stars: result.stars }, { goal, stars: spec.stars.map((s) => goal && testOf(s)(m)) }),
          `${where}: l'esito del tavolo non coincide con obiettivo e stelle`);
    check(same(evaluate(dailyMission(spec), summary), { goal: result.goal, stars: result.stars }), `${where}: la missione giudica diversamente`);
    check(result.squares.length === spec.schedule.length && result.squares.every((x) => typeof x === "boolean"),
          `${where}: un quadratino per round, non ${result.squares?.length}`);
  }
  // Riprovare vuol dire ripartire dalle stesse carte, con gli stessi bot.
  const a = playTable(spec, 7);
  const b = playTable(spec, 7);
  check(trace(a.game) === trace(b.game), `${where}: due tentativi con le stesse mosse vanno diversamente`);
}

{
  // Il tavolo della sfida non si cambia: niente bot in piu', rivincita o Partita speciale.
  const spec = specs.get(DATES[0]);
  const link = dailyTable({ onOpen() {}, onMessage() {}, onClose() {} }, spec);
  join(link);
  const table = link.table;
  link.send({ type: "add_bot", level: "facile" });
  link.send({ type: "set_special", cards: ["J"], modifiers: [] });
  link.send({ type: "new_game" });
  check(table.seats.length === spec.opponents.length + 1 && table.game && table.game.deck.length === 52, "dal tavolo della sfida si cambia il tavolo");
  check(same(table.seats.slice(1).map((s) => [s.name, s.botLevel]), spec.opponents), "al tavolo della sfida gli avversari non sono quelli del giorno");
  check(same(table.game.schedule.map((s) => s.modifier || null), spec.modifiers || spec.schedule.map(() => null)), "al tavolo manca la regola del giorno");
  link.close();
}

/* ------------------------------------------------------ metriche e condizioni */

{
  const round = (kind, bid, tricks, delta) => ({ kind, bid, tricks, delta, cards: 5 });
  const s = {
    me: 0, score: 31, margin: 6, won: true,
    rounds: [round("normal", 0, 0, 10), round("normal", 2, 1, 1), round("misere", null, 2, -10), round("normal", 1, 2, 2), round("normal", 1, 1, 15)],
    history: [{ round: 0, winner: 0, plays: [{ card: "AS" }, { card: "2S" }] }, { round: 1, winner: 1, plays: [{ card: "KH" }, { card: "3H" }] }],
  };
  const m = metrics(s);
  // Il cumulato fa 10, 11, 1, 3, 18: mai sotto zero. Due errori di fila nei round con dichiarazione.
  check(same([m.hits, m.allHits, m.zeros, m.nonneg, m.noTwoMiss, m.won, m.score, m.margin], [2, false, 1, true, false, true, 31, 6]),
        `metriche sbagliate: ${JSON.stringify(m)}`);
  check(same(m.took, ["AS", "2S"]), "le carte prese sono sbagliate");
  check(testOf({ kind: "take", card: "AS" })(m) && !testOf({ kind: "avoid", card: "AS" })(m) && testOf({ kind: "avoid", card: "KH" })(m),
        "prendere o lasciare una carta si giudica male");
  check(testOf({ kind: "hits", t: 2 })(m) && !testOf({ kind: "hits", t: 3 })(m) && testOf({ kind: "points", t: 30 })(m)
        && !testOf({ kind: "margin", t: 10 })(m) && testOf({ kind: "zeros", t: 1 })(m), "le soglie si giudicano male");
  const below = metrics({ ...s, rounds: [round("misere", null, 3, -15), round("normal", 1, 1, 15)] });
  check(!below.nonneg && below.noTwoMiss && below.allHits, "sotto zero o tutte centrate si giudicano male");
}

/* --------------------------------------------------- progressi e distintivi */

{
  const date = "2026-12-08";
  const today = "2026-12-08";
  let p = emptyDaily();
  let r = recordDaily(p, date, { goal: false, stars: [false, false] }, [true, false, false, true], 12, today);
  p = r.progress;
  check(dayStars(p, date) === 0 && p.days[date].tries === 1 && r.best && p.days[date].best.stars === 0, "una partita persa non si registra bene");
  r = recordDaily(p, date, { goal: true, stars: [true, false] }, [true, true, false, true], 40, today);
  p = r.progress;
  check(dayStars(p, date) === 2 && r.best && same(p.days[date].best, { stars: 2, score: 40, squares: [true, true, false, true] }),
        "la partita migliore non prende il posto di quella di prima");
  // Stelle prese in tentativi diversi restano tutte; la partita da condividere resta la migliore.
  r = recordDaily(p, date, { goal: true, stars: [false, true] }, [true, false, true, true], 35, today);
  p = r.progress;
  check(dayStars(p, date) === 3 && !r.best && p.days[date].best.score === 40, "le stelle bonus non si sommano fra i tentativi, o cambia la partita migliore");
  r = recordDaily(p, date, { goal: true, stars: [false, true] }, [true, true, true, true], 55, today);
  p = r.progress;
  check(r.best && p.days[date].best.score === 55 && p.days[date].tries === 4, "a parita' di stelle non vince chi fa piu' punti");
  r = recordDaily(p, date, { goal: false, stars: [false, false] }, [false, false, false, false], 0, today);
  check(dayStars(r.progress, date) === 3 && r.progress.days[date].done && !r.best, "una partita andata male toglie qualcosa");
  check(p.days["2026-12-07"] === undefined && emptyDaily().days[date] === undefined, "lo stato tocca altri giorni");
}

{
  // I distintivi: bronzo con 7 sfide riuscite, argento con 15, oro con tutte, platino con tutte a tre stelle.
  let p = emptyDaily();
  const won = { goal: true, stars: [false, false] };
  const days = monthDays("2026-12");
  const got = [];
  check(same(monthStatus(p, "2026-12").next, { tier: "bronzo", have: 0, need: 7 }), "all'inizio il prossimo distintivo non e' il bronzo");
  days.forEach((date, i) => {
    const r = recordDaily(p, date, won, [true], 20, `2026-12-${String(Math.min(31, i + 5)).padStart(2, "0")}`);
    p = r.progress;
    if (r.badge) got.push([i + 1, r.badge]);
    if (i + 1 === 10) check(same(monthStatus(p, "2026-12").next, { tier: "argento", have: 10, need: 15 }), "dopo il bronzo il prossimo non e' l'argento");
  });
  check(same(got, [[7, "bronzo"], [15, "argento"], [31, "oro"]]), `distintivi presi: ${JSON.stringify(got)}`);
  const status = monthStatus(p, "2026-12");
  check(status.tier === "oro" && status.done === 31 && status.perfect === 0 && same(status.next, { tier: "platino", have: 0, need: 31 }),
        "a fine mese, tutte riuscite, non e' oro");
  check(same(status.earned, { bronzo: "2026-12-11", argento: "2026-12-19", oro: "2026-12-31" }), `date dei distintivi: ${JSON.stringify(status.earned)}`);
  // Un mese con meno giorni: sette non bastano per l'oro anche se sono tutti i giorni giocati finora.
  check(monthStatus(p, "2027-02").tier === null && monthStatus(p, "2027-02").days === 28, "febbraio non e' un mese a parte");
  // Tutte e tre le stelle in ogni giorno: platino, anche saltando dall'argento.
  let q = emptyDaily();
  days.slice(0, 30).forEach((date) => { q = recordDaily(q, date, { goal: true, stars: [true, true] }, [true], 50, "2026-12-31").progress; });
  check(monthStatus(q, "2026-12").tier === "argento", "con 30 giorni su 31 non e' argento");
  const last = recordDaily(q, "2026-12-31", { goal: true, stars: [true, true] }, [true], 50, "2026-12-31");
  check(last.badge === "platino" && same(last.progress.earned["2026-12"], { bronzo: "2026-12-31", argento: "2026-12-31", oro: "2026-12-31", platino: "2026-12-31" }),
        `saltando un gradino non si prendono tutti i distintivi: ${last.badge} ${JSON.stringify(last.progress.earned)}`);
  check(same(TIERS, ["bronzo", "argento", "oro", "platino"]), "i distintivi sono cambiati");
}

{
  // Lo stato salvato si legge senza fidarsi.
  const good = { v: 1, days: { "2026-12-08": { done: true, stars: [true, false], tries: 3, best: { stars: 2, score: 40, squares: [true, false] } } },
    earned: { "2026-12": { bronzo: "2026-12-10" } } };
  check(same(parseDaily(JSON.stringify(good)), good), "lo stato salvato non si rilegge uguale");
  check(same(parseDaily("non e' json"), emptyDaily()) && same(parseDaily(null), emptyDaily()) && same(parseDaily([]), emptyDaily()),
        "uno stato illeggibile non diventa vuoto");
  const junk = parseDaily(JSON.stringify({
    days: {
      "2026-02-30": { done: true }, "__proto__": { done: true }, "2026-12-01": "si",
      "2026-12-02": { done: false, stars: [true, true], tries: -4, best: { stars: 9, score: 1, squares: [true] } },
      "2026-12-03": { done: true, stars: "tutte", tries: 2.5, best: { stars: 1, score: 10, squares: ["si"] } },
    },
    earned: { "2026-13": { oro: "2026-12-01" }, "2026-12": { oro: "ieri", diamante: "2026-12-01", argento: "2026-12-20" } },
  }));
  check(same(Object.keys(junk.days), ["2026-12-02", "2026-12-03"]), `giorni guasti tenuti: ${Object.keys(junk.days)}`);
  check(same(junk.days["2026-12-02"], { done: false, stars: [false, false], tries: 0, best: null }), "stelle senza obiettivo o tentativi negativi tenuti");
  check(same(junk.days["2026-12-03"], { done: true, stars: [false, false], tries: 0, best: null }), "stelle o partita migliore guaste tenute");
  check(same(junk.earned, { "2026-12": { argento: "2026-12-20" } }), `distintivi guasti tenuti: ${JSON.stringify(junk.earned)}`);
  check(Object.getPrototypeOf(junk.days) === Object.prototype && junk.days.done === undefined, "lo stato si puo' avvelenare con __proto__");
}

/* ------------------------------------------------------------ condivisione */

check(shareText("2026-12-08", { stars: 2, squares: [true, true, false, true] }, "it") === "Dichiaro · 8 dic · ★★☆ · 🟩🟩⬜🟩",
      `condivisione in italiano: ${shareText("2026-12-08", { stars: 2, squares: [true, true, false, true] }, "it")}`);
check(shareText("2027-01-31", { stars: 0, squares: [false, false, false, false, false, false] }, "en") === "Dichiaro · Jan 31 · ☆☆☆ · ⬜⬜⬜⬜⬜⬜",
      `condivisione in inglese: ${shareText("2027-01-31", { stars: 0, squares: [false, false, false, false, false, false] }, "en")}`);
check(shareText("2026-09-03", { stars: 3, squares: [true] }) === "Dichiaro · 3 set · ★★★ · 🟩", "la condivisione senza lingua non e' in italiano");

/* ------------------------------------------------- il calcolo in sottofondo */

{
  const date = DATES[1];
  const expected = specs.get(date);
  // Senza worker (qui in Node non c'e'): si calcola nella pagina, al giro dopo.
  check(typeof Worker === "undefined", "in Node c'e' un Worker: il test della riserva non prova niente");
  check(same(await computeChallenge(date), expected), "senza worker la sfida non arriva o e' diversa");
  // All'avvio non si blocca lo schermo: senza worker, niente sfida (si fara' aprendo la schermata).
  check(await computeChallenge(date, { mainThread: false }) === null, "senza worker il calcolo all'avvio blocca la pagina");

  // Con un worker finto: risponde giusto, risponde una sfida guasta, si rompe, o non si crea nemmeno.
  const fakes = {
    giusto: class { postMessage(d) { setTimeout(() => this.onmessage({ data: JSON.parse(JSON.stringify(challengeFor(d))) }), 0); } terminate() {} },
    guasto: class { postMessage(d) { setTimeout(() => this.onmessage({ data: { ...expected, date: "1999-01-01" } }), 0); } terminate() {} },
    rotto: class { postMessage() { setTimeout(() => this.onerror({ preventDefault() {} }), 0); } terminate() {} },
    vietato: class { constructor() { throw new Error("SecurityError"); } },
  };
  for (const [name, Fake] of Object.entries(fakes)) {
    globalThis.Worker = Fake;
    let spec = null;
    try { spec = await computeChallenge(date); } catch { spec = null; }
    check(same(spec, expected), `con un worker ${name} la sfida non arriva o e' diversa`);
    let background = "nessuna risposta";
    try { background = await computeChallenge(date, { mainThread: false }); } catch { background = "errore"; }
    check(name === "giusto" ? same(background, expected) : background === null,
          `con un worker ${name}, all'avvio: ${background === null ? "null" : typeof background}`);
  }
  delete globalThis.Worker;

  // Il worker vero: riceve la data e risponde con la sfida.
  const sent = [];
  globalThis.self = { postMessage: (m) => sent.push(m) };
  await import("../js/daily-worker.js");
  globalThis.self.onmessage({ data: date });
  check(sent.length === 1 && same(sent[0], expected), "il worker non risponde con la sfida del giorno");
  delete globalThis.self;
}

if (failures.length) {
  console.error(`\n✗ ${failures.length} problemi su ${checks} controlli:\n`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`✓ sfida del giorno — ${checks} controlli superati`);
process.exit(0);
