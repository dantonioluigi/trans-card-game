/* La campagna: dati coerenti, obiettivi giudicati bene, avanzamento e premi, e
 * ogni missione giocata fino in fondo nel suo tavolo (coi bot che muovono anche
 * al posto di chi gioca).
 *
 *   node site/tests/campaign.mjs
 */

import {
  CARDS, CHAPTERS, MISSIONS, REWARDS, STAR_TOTAL, campaignTable, chapterDone, chapterOpen, cleanEquipped,
  completeProgress, emptyProgress, equippable, evaluate, missionOpen, missionStars, nextMission, parseProgress, recordResult,
  summarize, totalStars, unlockedRewards,
} from "../js/campaign.js";
import { Game, MAX_PLAYERS, RoundKind, buildSchedule, customSchedule } from "../js/engine.js";
import { FELTS, TITLES } from "../js/looks.js";
import * as bots from "../js/bots.js";

let checks = 0;
const failures = [];
function check(condition, message) {
  checks++;
  if (!condition) failures.push(message);
}
const texts = (pair) => Array.isArray(pair) && pair.length === 2 && pair.every((t) => typeof t === "string" && t.trim());

/* ------------------------------------------------------------------- i dati */

check(new Set(MISSIONS.map((m) => m.id)).size === MISSIONS.length, "due missioni con lo stesso id");
check(STAR_TOTAL === MISSIONS.length * 3, "il totale delle stelle non e' 3 per missione");
for (const chapter of CHAPTERS) {
  check(texts(chapter.title) && texts(chapter.story), `capitolo ${chapter.id}: manca un testo in una lingua`);
  check(MISSIONS.filter((m) => m.chapter === chapter.id).length === 4, `capitolo ${chapter.id}: non ha 4 missioni`);
}
for (const m of MISSIONS) {
  const where = `missione ${m.id}`;
  check(CHAPTERS.some((c) => c.id === m.chapter), `${where}: capitolo inesistente`);
  check(texts(m.title) && texts(m.story) && texts(m.goal.text), `${where}: manca un testo in una lingua`);
  check(m.stars.length === 2 && m.stars.every((s) => texts(s.text) && typeof s.test === "function"),
        `${where}: le stelle bonus devono essere due, con testo e prova`);
  const players = m.opponents.length + 1;
  check(players >= 2 && players <= MAX_PLAYERS, `${where}: ${players} giocatori`);
  check(m.opponents.every(([name, level]) => name && bots.LEVELS.includes(level)), `${where}: avversario senza nome o livello`);
  check(!!m.schedule !== !!m.mode, `${where}: serve uno schedule oppure una modalita', non tutti e due`);
  if (m.schedule) {
    let ok = true;
    try { customSchedule(m.schedule); } catch { ok = false; }
    check(ok, `${where}: schedule non valido`);
  } else {
    check(["fast", "long"].includes(m.mode), `${where}: modalita' sconosciuta`);
  }
}
check(new Set(REWARDS.map((r) => r.id)).size === REWARDS.length, "due premi con lo stesso id");
// Ogni id che il tavolo accetta e' un premio vero, e viceversa (looks.js).
const shown = (kind) => REWARDS.filter((r) => r.kind === kind).map((r) => r.value).sort().join();
check(shown("title") === [...TITLES].sort().join(), "titoli dei premi e titoli accettati dal tavolo non coincidono");
check(shown("felt") === [...FELTS].sort().join(), "tavoli dei premi e tavoli accettati dal tavolo non coincidono");
check(CARDS.length === 3, "gli stili delle carte dovrebbero essere tre");

/* ------------------------------------------------- lo schedule fatto a mano */

check(customSchedule([[7, RoundKind.BLIND], [7, RoundKind.BLIND]]).every((r) => r.kind === "blind" && r.cards === 7),
      "lo schedule della campagna non tiene tipo e carte");
for (const bad of [[], [[0, "normal"]], [[8, "normal"]], [[3, "boh"]], [["3", "normal"]], "x", [3, "normal"]]) {
  let threw = false;
  try { customSchedule(bad); } catch { threw = true; }
  check(threw, `uno schedule non valido e' stato accettato: ${JSON.stringify(bad)}`);
}
{
  const players = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
  const plain = new Game(players, { mode: "fast" });
  check(JSON.stringify(plain.schedule) === JSON.stringify(buildSchedule("fast")), "senza schedule la partita veloce e' cambiata");
  const custom = new Game(players, { schedule: [[2, RoundKind.MISERE]] });
  check(custom.schedule.length === 1 && custom.spec.kind === "misere" && custom.players[0].hand.length === 2,
        "una partita con lo schedule della campagna non parte dal suo primo round");
}

/* ------------------------------------------------ obiettivi su partite finte */

const byId = (id) => MISSIONS.find((m) => m.id === id);
const r = (kind, bid, tricks, cards = 7, delta = 0) => ({ kind, bid, tricks, cards, delta });
const sum = (rounds, score, margin) => ({ rounds, score, margin, won: margin > 0 });

{
  const m = byId("prima-mano");
  const all = sum([r("normal", 1, 1, 3), r("normal", 1, 1, 2), r("normal", 0, 0, 1)], 40, 12);
  check(JSON.stringify(evaluate(m, all)) === JSON.stringify({ goal: true, stars: [true, true] }), "prima mano perfetta non da' tre stelle");
  const lost = sum(all.rounds, 40, 0); // pari merito: non e' una vittoria
  check(JSON.stringify(evaluate(m, lost)) === JSON.stringify({ goal: false, stars: [false, false] }),
        "a pari merito la missione risulta vinta, o le bonus contano senza obiettivo");
}
{
  const m = byId("mani-pulite");
  const three = sum([r("misere", null, 1), r("misere", null, 2), r("misere", null, 0)], -15, 3);
  const two = sum([r("misere", null, 1), r("misere", null, 1), r("misere", null, 0)], -10, -1);
  const four = sum([r("misere", null, 2), r("misere", null, 2), r("misere", null, 0)], -20, 5);
  check(evaluate(m, three).goal && !evaluate(m, three).stars[0] && evaluate(m, three).stars[1], "mani pulite: tre prese");
  check(evaluate(m, two).goal && evaluate(m, two).stars[0] && !evaluate(m, two).stars[1], "mani pulite: due prese");
  check(!evaluate(m, four).goal, "mani pulite: quattro prese non sono 'al massimo tre'");
}
{
  const m = byId("finale-torneo");
  const ok = sum([r("normal", 2, 1), r("normal", 1, 1), r("normal", 0, 1), r("misere", null, 0), r("normal", 3, 3)], 80, 31);
  const streak = sum([r("normal", 2, 1), r("normal", 1, 0), r("normal", 0, 0)], 80, 31);
  check(JSON.stringify(evaluate(m, ok).stars) === "[true,true]", "finale: errori non consecutivi (con A PERDERE in mezzo) contati male");
  check(evaluate(m, streak).stars[1] === false, "finale: due errori di fila non tolgono la stella");
}
{
  const m = byId("cappotto");
  const sweep = sum([r("misere", null, 3, 3, 35), r("misere", null, 2, 3, -10)], 25, -5);
  const twice = sum([r("misere", null, 3, 3, 35), r("misere", null, 3, 3, 35)], 70, 40);
  check(evaluate(m, sweep).goal && !evaluate(m, sweep).stars[0] && !evaluate(m, sweep).stars[1], "cappotto: tutte le prese di un round");
  check(JSON.stringify(evaluate(m, twice).stars) === "[true,true]", "cappotto: due cappotti e vittoria");
  check(!evaluate(m, sum([r("misere", null, 2, 3, -10)], -10, -40)).goal, "cappotto: due prese su tre non sono un cappotto");
}
{
  const zero = byId("zero");
  check(evaluate(zero, sum([r("normal", 0, 0, 5), r("normal", 0, 0, 4), r("normal", 0, 1, 3)], 21, -2)).goal,
        "zero: due dichiarazioni da zero centrate");
  const forte = byId("dichiara-forte");
  check(!evaluate(forte, sum([r("normal", 2, 2), r("normal", 3, 2)], 20, 1)).goal, "dichiara forte: un 3 sbagliato non vale");
  check(evaluate(forte, sum([r("normal", 3, 3), r("normal", 4, 4)], 55, 9)).stars[0], "dichiara forte: due da 3+ centrate");
}

{
  // Vincere e' arrivare primo da solo: lo decide summarize, non solo la missione.
  const fake = (scores) => ({ indexOf: () => 0, results: [], schedule: [], players: scores.map((score) => ({ score })) });
  const tie = summarize(fake([30, 30, 12]), "io");
  const ahead = summarize(fake([31, 30, 12]), "io");
  check(tie.won === false && tie.margin === 0, "a pari merito summarize da' la vittoria");
  check(ahead.won === true && ahead.margin === 1, "primo da solo summarize non da' la vittoria");
}

/* --------------------------------------------------- avanzamento e premi */

{
  let progress = emptyProgress();
  check(chapterOpen(progress, "circolo") && !chapterOpen(progress, "torneo"), "all'inizio deve essere aperto solo il primo capitolo");
  check(missionOpen(progress, "prima-mano") && !missionOpen(progress, "mani-pulite"), "missioni aperte sbagliate all'inizio");
  check(unlockedRewards(progress).length === 0 && totalStars(progress) === 0, "all'inizio non si ha niente");

  // Un tentativo con l'obiettivo e una stella, poi uno con l'altra: le stelle si sommano.
  progress = recordResult(progress, "prima-mano", { goal: true, stars: [true, false] }, 30).progress;
  progress = recordResult(progress, "prima-mano", { goal: false, stars: [false, false] }, 5).progress;
  progress = recordResult(progress, "prima-mano", { goal: true, stars: [false, true] }, 44).progress;
  check(missionStars(progress, "prima-mano") === 3, "le stelle prese in partite diverse non restano");
  check(progress.missions["prima-mano"].best === 44 && progress.missions["prima-mano"].tries === 3, "miglior punteggio o tentativi sbagliati");

  let unlocked = [];
  for (const id of ["zero", "al-buio", "partita-circolo"]) {
    ({ progress, unlocked } = recordResult(progress, id, { goal: true, stars: [false, false] }, 10));
  }
  check(chapterDone(progress, "circolo") && chapterOpen(progress, "torneo") && !chapterOpen(progress, "maestri"),
        "finito il primo capitolo non si apre il secondo");
  check(unlocked.map((x) => x.id).sort().join() === "felt:notte,title:circolo", `premi del primo capitolo: ${unlocked.map((x) => x.id)}`);
  check(nextMission(progress, "partita-circolo")?.id === "mani-pulite", "dopo l'ultima del capitolo non viene la prima del successivo");
  check(nextMission(emptyProgress(), "partita-circolo") === null, "la missione dopo, se chiusa, non va proposta");

  // Cosa si puo' indossare, e un look salvato con premi non sbloccati.
  check(JSON.stringify(equippable(progress)) === JSON.stringify({ title: ["circolo"], felt: ["notte"], cards: [] }),
        "premi indossabili sbagliati");
  const look = cleanEquipped(JSON.stringify({ title: "maestro", felt: "notte", cards: "oro", extra: "<b>" }), progress);
  check(JSON.stringify(look) === JSON.stringify({ felt: "notte" }), `look non ripulito: ${JSON.stringify(look)}`);
  check(JSON.stringify(cleanEquipped("{rotto", progress)) === "{}", "un look illeggibile non diventa vuoto");

  // Lo stato salvato si rilegge uguale, e quello sporco non passa.
  check(JSON.stringify(parseProgress(JSON.stringify(progress))) === JSON.stringify(progress), "lo stato salvato non si rilegge uguale");
  const dirty = parseProgress(JSON.stringify({ missions: { "prima-mano": { done: "si", stars: [true, true] }, boh: { done: true } } }));
  check(missionStars(dirty, "prima-mano") === 0 && !("boh" in dirty.missions), "uno stato salvato sporco e' stato creduto");
  check(JSON.stringify(parseProgress("{rotto")) === JSON.stringify(emptyProgress()), "uno stato illeggibile non riparte da zero");

  // Il gesto nascosto per provare: tutto fatto, tutte le stelle, tutti i premi.
  const all = completeProgress();
  check(totalStars(all) === STAR_TOTAL && unlockedRewards(all).length === REWARDS.length,
        "completeProgress non sblocca tutto");
  check(JSON.stringify(parseProgress(JSON.stringify(all))) === JSON.stringify(all), "lo stato 'tutto fatto' non si rilegge uguale");
}

/* ------------------------------------------ i bot muovono da soli in missione */

{
  // Il guasto della rc11: in "Prima mano" dichiara per prima Nonna Pina e il gioco
  // restava fermo per sempre. Qui nessuno muove al posto dei bot: devono farlo da soli.
  const inbox = [];
  const link = campaignTable({ onOpen() {}, onMessage: (m) => inbox.push(m), onClose() {} }, "prima-mano");
  link.send({ type: "join", room: null, name: "Luigi", player_id: null, secret: null });
  const game = link.table.game;
  check(game.currentActor() === 1, "in Prima mano dovrebbe dichiarare per prima Nonna Pina");
  const deadline = Date.now() + 4000;
  while (game.players[1].bid === null && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  check(game.players[1].bid !== null, "in missione il primo bot non dichiara mai: la partita resta ferma");
  link.close();
}

/* ------------------------------------- ogni missione, giocata fino in fondo */

for (const mission of MISSIONS) {
  const where = `missione ${mission.id}`;
  const inbox = [];
  let open = false;
  const link = campaignTable({ onOpen: () => { open = true; }, onMessage: (m) => inbox.push(m), onClose: () => {} }, mission.id);
  await new Promise((resolve) => setTimeout(resolve, 0));
  check(open, `${where}: il tavolo non si apre`);
  link.send({ type: "join", room: null, name: "Luigi", player_id: null, secret: null, look: { title: "maestro" } });
  const table = link.table;
  const me = inbox.find((m) => m.type === "welcome")?.player_id;
  check(me && table.game, `${where}: non parte subito dopo il join`);
  if (!table.game) continue;

  const names = table.seats.slice(1).map((s) => s.name);
  check(JSON.stringify(names) === JSON.stringify(mission.opponents.map(([n]) => n)), `${where}: avversari ${names}`);
  check(table.seats.slice(1).every((s, i) => s.isBot && s.botLevel === mission.opponents[i][1]), `${where}: livelli dei bot sbagliati`);
  const expected = mission.schedule ? mission.schedule.length : buildSchedule(mission.mode).length;
  check(table.game.schedule.length === expected, `${where}: ${table.game.schedule.length} round invece di ${expected}`);

  // Niente lobby: rivincita, ritorno in lobby e bot in piu' non passano.
  link.send({ type: "add_bot", level: "facile" });
  link.send({ type: "new_game" });
  check(table.seats.length === mission.opponents.length + 1 && table.game, `${where}: dal tavolo della missione si cambia il tavolo`);
  if (!table.game) { link.close(); continue; }

  let guard = 0;
  while (!table.game.isOver) {
    if (++guard > 5000) throw new Error(`${where}: la partita non finisce`);
    const game = table.game;
    if (game.phase === "round_over") { link.send({ type: "next_round" }); continue; }
    bots.act(game, game.currentActor()); // anche al posto di chi gioca: e' un test, non una partita
    table.broadcast();
  }
  // Dopo la fine qualcuno puo' ancora scrivere in chat: l'esito non deve ripartire.
  link.send({ type: "chat", text: "bella partita" });
  const result = inbox.find((m) => m.type === "campaign_result");
  check(result && result.mission === mission.id, `${where}: a fine partita non arriva l'esito`);
  if (!result) continue;
  const summary = summarize(table.game, me);
  check(JSON.stringify(evaluate(mission, summary)) === JSON.stringify({ goal: result.goal, stars: result.stars }),
        `${where}: l'esito mandato non coincide con la valutazione`);
  check(result.score === summary.score && result.won === summary.won, `${where}: punteggio o vittoria sbagliati nell'esito`);
  check(inbox.filter((m) => m.type === "campaign_result").length === 1, `${where}: l'esito arriva piu' di una volta`);
  link.close();
}

if (failures.length) {
  console.error(`\n✗ ${failures.length} problemi su ${checks} controlli:\n`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`✓ campagna — ${checks} controlli superati`);
process.exit(0);
