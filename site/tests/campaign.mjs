/* La campagna: dati coerenti, obiettivi giudicati bene, avanzamento e premi (anche
 * per chi arriva dalla prima campagna), mazzo controllato dei compiti, rompicapo
 * sempre uguali e risolvibili, e ogni missione giocata fino in fondo nel suo
 * tavolo (coi bot che muovono anche al posto di chi gioca).
 *
 *   node site/tests/campaign.mjs
 */

import {
  CARDS, CHAPTERS, MISSIONS, REWARDS, STAR_TOTAL, botSeed, campaignTable, chapterDone, chapterOpen, cleanEquipped,
  completeProgress, controlledDeal, emptyProgress, equippable, evaluate, missionOpen, missionProgress, missionSetup, missionStars,
  nextMission, parseProgress, recordResult, rewardUnlocked, summarize, totalStars, unlockedRewards,
} from "../js/campaign.js";
import { Game, MAX_PLAYERS, RoundKind, buildDeck, buildSchedule, customSchedule, fullDeck } from "../js/engine.js";
import { FELTS, TITLES } from "../js/looks.js";
import { seededRandom } from "../js/rng.js";
import * as bots from "../js/bots.js";

let checks = 0;
const failures = [];
function check(condition, message) {
  checks++;
  if (!condition) failures.push(message);
}
const texts = (pair) => Array.isArray(pair) && pair.length === 2 && pair.every((t) => typeof t === "string" && t.trim());
const byId = (id) => MISSIONS.find((m) => m.id === id);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ------------------------------------------------------------------- i dati */

check(new Set(MISSIONS.map((m) => m.id)).size === MISSIONS.length, "due missioni con lo stesso id");
check(MISSIONS.length === 30 && CHAPTERS.length === 5, `servono 30 missioni in 5 capitoli: ${MISSIONS.length} in ${CHAPTERS.length}`);
check(STAR_TOTAL === MISSIONS.length * 3, "il totale delle stelle non e' 3 per missione");
for (const chapter of CHAPTERS) {
  check(texts(chapter.title) && texts(chapter.story), `capitolo ${chapter.id}: manca un testo in una lingua`);
  check(MISSIONS.filter((m) => m.chapter === chapter.id).length === 6, `capitolo ${chapter.id}: non ha 6 missioni`);
}
// Le missioni di un capitolo stanno di fila: la mappa e "la prossima missione" seguono l'ordine.
check(same(MISSIONS.map((m) => m.chapter).filter((c, i, all) => c !== all[i - 1]), CHAPTERS.map((c) => c.id)),
      "le missioni non sono in ordine di capitolo");
// Gli id della prima campagna restano: sono le chiavi dei progressi salvati.
for (const id of ["prima-mano", "zero", "al-buio", "partita-circolo", "mani-pulite", "senza-briscola", "dichiara-forte",
  "finale-torneo", "notte-fonda", "cappotto", "risalita", "gran-finale"]) {
  check(!!byId(id), `la missione ${id} della prima campagna non c'e' piu': i suoi progressi andrebbero persi`);
}
const deckIds = new Set(buildDeck({ J: 1, F: 1, M: 1 }));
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
  let plan = null;
  if (m.schedule) {
    try { plan = customSchedule(m.schedule); } catch { plan = null; }
    check(!!plan, `${where}: schedule non valido`);
  } else {
    check(["fast", "long"].includes(m.mode), `${where}: modalita' sconosciuta`);
    plan = buildSchedule(m.mode);
  }
  // Le carte del compito e quelle che arrivano sempre in mano devono esistere nel mazzo della missione.
  const deck = new Set(buildDeck(m.specials || null));
  for (const card of [...(m.mine || []), ...(m.marked || [])]) {
    check(deckIds.has(card) && deck.has(card), `${where}: la carta ${card} non e' nel mazzo della missione`);
  }
  if (m.mine && plan) {
    check(Math.min(...plan.map((r) => r.cards)) >= m.mine.length, `${where}: un round ha meno carte di quelle che ti spettano`);
  }
  if (m.modifiers) check(plan && m.modifiers.length === plan.length, `${where}: serve un modificatore (o null) per ogni round`);
  // Mani preparate solo per i maestri: altrove la fortuna resta quella di sempre.
  check(!m.puzzle || (m.chapter === "maestri" && Number.isInteger(m.puzzle.seed) && m.puzzle.seed > 0),
        `${where}: mani preparate fuori dal capitolo dei maestri, o senza seme`);
}
check(MISSIONS.filter((m) => m.puzzle).length === 4, "i rompicapo dovrebbero essere quattro");
check(new Set(REWARDS.map((r) => r.id)).size === REWARDS.length, "due premi con lo stesso id");
// Ogni id che il tavolo accetta e' un premio vero, e viceversa (looks.js).
const shown = (kind) => REWARDS.filter((r) => r.kind === kind).map((r) => r.value).sort().join();
check(shown("title") === [...TITLES].sort().join(), "titoli dei premi e titoli accettati dal tavolo non coincidono");
check(shown("felt") === [...FELTS].sort().join(), "tavoli dei premi e tavoli accettati dal tavolo non coincidono");
check(CARDS.length === 4, "gli stili delle carte dovrebbero essere quattro");
// Ogni capitolo ha il suo premio, e tutte le stelle danno i due premi finali.
for (const chapter of CHAPTERS) {
  check(REWARDS.some((r) => r.unlock.chapter === chapter.id), `il capitolo ${chapter.id} non da' nessun premio`);
}
check(same(REWARDS.filter((r) => r.unlock.stars).map((r) => [r.id, r.unlock.stars]),
           [["cards:figure", 60], ["cards:oro", 90], ["title:leggenda", 90]]),
      "le figure chiedono 60 stelle, carte d'oro e Leggenda tutte le 90");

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
  check(same(plain.schedule, buildSchedule("fast")), "senza schedule la partita veloce e' cambiata");
  const custom = new Game(players, { schedule: [[2, RoundKind.MISERE]] });
  check(custom.schedule.length === 1 && custom.spec.kind === "misere" && custom.players[0].hand.length === 2,
        "una partita con lo schedule della campagna non parte dal suo primo round");
}

/* ------------------------------------------------ obiettivi su partite finte */

/** Un round finto. dealer: in quel round distribuivi tu (dichiari per ultimo). */
const r = (kind, bid, tricks, cards = 7, extra = {}) => ({ kind, bid, tricks, cards, delta: 0, dealer: false, ...extra });
/** Una presa finta: chi l'ha vinta e le carte, giocate dai posti 0, 1, 2... */
const t = (round, winner, cards) => ({ round, winner, plays: cards.map((card, player) => ({ player, card })) });
function sum(rounds, { score = 0, margin = 0, history = [], rank = null } = {}) {
  rounds.forEach((x, index) => { x.index = index; });
  return {
    me: 0, rounds, history, score, margin, won: margin > 0, first: margin >= 0,
    rank: rank ?? (margin >= 0 ? 1 : 2),
  };
}
const judge = (id, s) => evaluate(byId(id), s);

{
  // Primo capitolo: a pari merito si e' primi.
  const all = sum([r("normal", 1, 1, 3), r("normal", 1, 1, 2), r("normal", 0, 0, 1)], { score: 40, margin: 0 });
  check(same(judge("prima-mano", all), { goal: true, stars: [true, true] }), "prima mano: a pari merito non si arriva primi");
  const none = sum([r("normal", 1, 0, 3), r("normal", 1, 2, 2), r("normal", 0, 1, 1)], { score: 4, margin: 30 });
  check(same(judge("prima-mano", none), { goal: false, stars: [false, false] }), "prima mano: le bonus contano senza obiettivo");
  const behind = sum([r("normal", 1, 1, 3), r("normal", 1, 0, 2), r("normal", 0, 1, 1)], { score: 16, margin: -1 });
  check(same(judge("prima-mano", behind), { goal: true, stars: [false, false] }), "prima mano: secondo per un punto risulta primo");
}
{
  // L'impiccato: contano solo i round in cui distribuivi tu.
  const rounds = () => [0, 1, 2, 3, 4, 5].map((i) => r("normal", 1, 1, 5, { dealer: i % 3 === 0 }));
  const others = rounds().map((x) => (x.dealer ? { ...x, tricks: 2 } : x));
  check(!judge("impiccato", sum(others)).goal, "impiccato: centrare quando distribuiscono gli altri non vale");
  const once = rounds().map((x, i) => (i === 3 ? { ...x, tricks: 0 } : x));
  check(judge("impiccato", sum(once)).goal && !judge("impiccato", sum(once)).stars[0], "impiccato: una volta sola su due");
  check(judge("impiccato", sum(rounds())).stars[0], "impiccato: tutte e due le volte non danno la stella");
}
{
  const zero = sum([r("normal", 0, 0, 5), r("normal", 0, 0, 4), r("normal", 0, 1, 3)], { margin: -2 });
  check(judge("zero", zero).goal && !judge("zero", zero).stars[0], "zero: due dichiarazioni da zero centrate");
  check(!judge("dichiara-forte", sum([r("normal", 2, 2), r("normal", 3, 2)], { margin: 1 })).goal, "dichiara forte: un 3 sbagliato vale");
  check(judge("dichiara-forte", sum([r("normal", 3, 3), r("normal", 4, 4)])).stars[0], "dichiara forte: due da 3+ centrate");
}
{
  // Senza sbagliare: la serie piu' lunga di dichiarazioni centrate.
  const run = (pattern) => sum(pattern.split("").map((c, i) => r("normal", 1, c === "x" ? 1 : 0, 7 - i)));
  check(!judge("senza-sbagliare", run("xx-xx-x")).goal, "senza sbagliare: due serie da due non fanno tre di fila");
  check(judge("senza-sbagliare", run("-xxx-x-")).goal && !judge("senza-sbagliare", run("-xxx-x-")).stars[0],
        "senza sbagliare: tre di fila");
  check(judge("senza-sbagliare", run("x-xxxx-")).stars[0], "senza sbagliare: quattro di fila senza stella");
}
{
  // Tra i primi due: il pari merito con il secondo vale.
  check(judge("partita-circolo", sum([r("normal", 1, 1)], { margin: -5, rank: 2 })).goal, "partita del circolo: secondo non basta");
  check(!judge("partita-circolo", sum([r("normal", 1, 1)], { margin: -5, rank: 3 })).goal, "partita del circolo: terzo basta");
}
{
  const m = (tricks) => sum(tricks.map((n) => r("misere", null, n)), { margin: 3 });
  check(judge("mani-pulite", m([2, 2, 0])).goal && !judge("mani-pulite", m([2, 2, 0])).stars[0], "mani pulite: quattro prese");
  check(judge("mani-pulite", m([1, 1, 0])).stars[0], "mani pulite: due prese senza stella");
  check(!judge("mani-pulite", m([2, 2, 1])).goal, "mani pulite: cinque prese non sono 'al massimo quattro'");
}
{
  const ok = sum([r("normal", 2, 1), r("normal", 1, 1), r("normal", 0, 1), r("misere", null, 0), r("normal", 3, 3),
    r("normal", 1, 1), r("normal", 2, 2), r("normal", 0, 0), r("normal", 1, 1)], { margin: 31 });
  const streak = sum([r("normal", 2, 1), r("normal", 1, 0), r("normal", 0, 0)], { margin: 31 });
  check(same(judge("finale-torneo", ok).stars, [true, true]), "finale: errori non consecutivi (con A PERDERE in mezzo) contati male");
  check(judge("finale-torneo", streak).stars[1] === false, "finale: due errori di fila non tolgono la stella");
}
{
  const sweep = sum([r("misere", null, 3, 3), r("misere", null, 2, 3)], { margin: -5 });
  const twice = sum([r("misere", null, 3, 3), r("misere", null, 3, 3)], { margin: 40 });
  check(judge("cappotto", sweep).goal && !judge("cappotto", sweep).stars[0], "cappotto: tutte le prese di un round");
  check(same(judge("cappotto", twice).stars, [true, true]), "cappotto: due cappotti e vittoria");
  check(!judge("cappotto", sum([r("misere", null, 2, 3)], { margin: -40 })).goal, "cappotto: due prese su tre non sono un cappotto");
}
{
  // I compiti: chi ha preso la presa con la carta, round per round.
  const three = [r("normal", 1, 1, 5), r("normal", 1, 1, 5), r("normal", 1, 0, 5)];
  const ace = (rounds) => rounds.map((round) => t(round, 0, ["AS", "2S", "3S"]));
  check(!judge("asso-manica", sum(three, { history: [...ace([0]), t(1, 1, ["2S", "AH", "3S"])] })).goal,
        "asso nella manica: un round solo basta");
  check(!judge("asso-manica", sum(three, { history: [t(0, 1, ["AS", "2H", "3S"]), t(1, 1, ["AS", "2H", "3S"]), ...ace([2])] })).goal,
        "asso nella manica: conta anche l'Asso finito nella presa di un altro");
  const twoAces = sum(three, { history: [...ace([0, 2]), t(0, 0, ["AS", "4S", "5S"])] });
  check(judge("asso-manica", twoAces).goal && !judge("asso-manica", twoAces).stars[0],
        "asso nella manica: due prese nello stesso round contano due round");
  check(judge("asso-manica", sum(three, { history: ace([0, 1, 2]) })).stars[0], "asso nella manica: tutti e tre i round");

  const queen = (winner) => [t(0, winner, ["QS", "KS", "2S"])];
  check(judge("donna-nera", sum(three, { history: queen(1) })).goal, "donna nera: la Donna presa da un altro");
  check(!judge("donna-nera", sum(three, { history: queen(0) })).goal, "donna nera: la Donna presa da te va bene");
  check(judge("serata-compiti", sum(three, { history: queen(0) })).goal, "serata dei compiti: una volta e' ancora permessa");
  check(!judge("serata-compiti", sum(three, { history: [...queen(0), t(1, 0, ["QS", "2S", "3S"])] })).goal,
        "serata dei compiti: due volte e' ancora permesso");
  const both = sum(three, { history: [...ace([0, 1]), t(2, 2, ["QS", "AS", "KS"])] });
  check(judge("due-compiti", both).goal && !judge("due-compiti", both).stars[0], "due compiti: Asso in due round, Donna mai");
  check(!judge("due-compiti", sum(three, { history: [...ace([0, 1]), t(2, 0, ["QS", "2S", "KS"])] })).goal,
        "due compiti: la Donna presa da te va bene");
}
{
  // Prima e ultima presa dello stesso round; l'ultima presa di ogni round.
  const rounds = [r("normal", 2, 2, 3), r("normal", 1, 2, 3), r("normal", 0, 0, 3)];
  const tricks = (round, winners) => winners.map((w) => t(round, w, ["2H", "3H", "4H"]));
  const split = sum(rounds, { history: [...tricks(0, [0, 1, 1]), ...tricks(1, [1, 1, 0])] });
  check(!judge("prima-e-ultima", split).goal, "prima e ultima: la prima di un round e l'ultima di un altro valgono");
  const missed = sum(rounds, { history: [...tricks(0, [1, 1, 0]), ...tricks(1, [0, 1, 0])] });
  check(judge("prima-e-ultima", missed).goal && !judge("prima-e-ultima", missed).stars[0],
        "prima e ultima: in quel round la dichiarazione era sbagliata");
  const hit = sum(rounds, { history: [...tricks(0, [0, 1, 0])] });
  check(judge("prima-e-ultima", hit).stars[0], "prima e ultima: con la dichiarazione centrata non c'e' la stella");

  const four = [0, 1, 2, 3].map(() => r("normal", 1, 1, 2));
  const last = (winners) => sum(four, { history: winners.flatMap((w, round) => tricks(round, [1, w])) });
  check(!judge("ultima-parola", last([0, 0, 1, 1])).goal, "ultima parola: due round bastano");
  check(judge("ultima-parola", last([0, 1, 0, 0])).goal && !judge("ultima-parola", last([0, 1, 0, 0])).stars[1],
        "ultima parola: tre round su quattro");
  check(judge("ultima-parola", last([0, 0, 0, 0])).stars[1], "ultima parola: tutti e quattro senza stella");
}
{
  // I rompicapo: obiettivi interi, e stelle in punti o sulla Donna di Donna Clelia.
  const notaio = (score) => sum([r("normal", 2, 2, 5), r("normal", 1, 1, 4), r("normal", 1, 1, 3)], { score });
  check(same(judge("problema-notaio", notaio(55)), { goal: true, stars: [true, false] }), "Notaio: 55 punti");
  check(same(judge("problema-notaio", notaio(65)), { goal: true, stars: [true, true] }), "Notaio: 65 punti");
  const conte = (misere) => sum([r("normal", 3, 3, 5), r("misere", null, misere, 5), r("normal", 4, 4, 5)], { score: 55 });
  check(judge("doppio-gioco", conte(0)).goal && !judge("doppio-gioco", conte(1)).goal, "Conte: una presa nel round A PERDERE");
  const clelia = (taker, tricks = 2) => sum([r("normal", 2, tricks, 7)], {
    margin: 3, history: [t(0, 0, ["AS", "KD", "2S", "3S"]), t(0, taker, ["5S", "QS", "6S", "7S"])],
  });
  check(same(judge("compito-clelia", clelia(1)), { goal: true, stars: [true, true] }), "Clelia: la Donna a Donna Clelia");
  check(same(judge("compito-clelia", clelia(2)), { goal: true, stars: [false, true] }), "Clelia: la Donna al Maestro");
  check(!judge("compito-clelia", clelia(0)).goal, "Clelia: la Donna presa da te va bene");
  check(!judge("compito-clelia", clelia(1, 3)).goal, "Clelia: senza centrare la dichiarazione va bene");
}

{
  // Vincere e' arrivare primo da solo; "primo" vale anche a pari merito; chi distribuisce gira.
  const fake = (scores, results = []) => ({
    indexOf: () => 0, results, history: [], schedule: results.map(() => ({ cards: 3 })),
    players: scores.map((score) => ({ score })),
  });
  const tie = summarize(fake([30, 30, 12]), "io");
  const ahead = summarize(fake([31, 30, 12]), "io");
  const third = summarize(fake([10, 30, 12, 10]), "io");
  check(tie.won === false && tie.first === true && tie.margin === 0 && tie.rank === 1, "a pari merito summarize sbaglia");
  check(ahead.won === true && ahead.margin === 1, "primo da solo summarize non da' la vittoria");
  check(third.rank === 3 && !third.first, `terzo (a pari merito col quarto): posto ${third.rank}`);
  const row = { bid: 1, tricks: 1, delta: 15 };
  const results = [1, 2, 3, 4].map((roundNumber) => ({ roundNumber, kind: "normal", rows: [row, row, row] }));
  check(same(summarize(fake([0, 0, 0], results), "io").rounds.map((x) => x.dealer), [true, false, false, true]),
        "chi distribuisce: con tre giocatori tocca a te nel primo e nel quarto round");
}

/* --------------------------------------------------- avanzamento e premi */

const win = (progress, id, stars = [false, false]) => recordResult(progress, id, { goal: true, stars }, 10);
const chapterIds = (id) => MISSIONS.filter((m) => m.chapter === id).map((m) => m.id);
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

  // Capitolo dopo capitolo: si apre il successivo e arrivano i suoi premi.
  const expected = {
    circolo: "felt:notte,title:circolo",
    torneo: "felt:bordeaux,title:campione",
    compiti: "cards:quattro",
    matto: "cards:antiche",
    maestri: "felt:oro,title:maestro",
  };
  CHAPTERS.forEach((chapter, ci) => {
    let unlocked = [];
    for (const id of chapterIds(chapter.id)) {
      if (!progress.missions[id]?.done) ({ progress, unlocked } = win(progress, id));
    }
    const next = CHAPTERS[ci + 1];
    check(chapterDone(progress, chapter.id), `capitolo ${chapter.id} non risulta finito`);
    check(!next || chapterOpen(progress, next.id), `finito ${chapter.id} non si apre ${next?.id}`);
    check(!CHAPTERS[ci + 2] || !chapterOpen(progress, CHAPTERS[ci + 2].id), `finito ${chapter.id} si apre anche quello dopo ancora`);
    check(unlocked.map((x) => x.id).sort().join() === expected[chapter.id],
          `premi del capitolo ${chapter.id}: ${unlocked.map((x) => x.id)}`);
    if (next) {
      const last = chapterIds(chapter.id).pop();
      check(nextMission(progress, last)?.id === chapterIds(next.id)[0], `dopo ${last} non viene la prima di ${next.id}`);
    }
  });
  check(nextMission(emptyProgress(), "partita-circolo") === null, "la missione dopo, se chiusa, non va proposta");
  check(totalStars(progress) === 32 && !rewardUnlocked(progress, REWARDS.find((x) => x.id === "cards:oro")),
        "le carte d'oro arrivano prima di tutte le stelle");
  // Le figure arrivano con la sessantesima stella, non con la cinquantanovesima.
  {
    const figure = REWARDS.find((x) => x.id === "cards:figure");
    const seen = {};
    let p = progress;
    for (const m of MISSIONS) {
      for (const one of [[true, false], [false, true]]) {
        if (totalStars(p) >= 60) break;
        const r = recordResult(p, m.id, { goal: true, stars: one }, 10);
        p = r.progress;
        seen[totalStars(p)] = { open: rewardUnlocked(p, figure), news: r.unlocked.map((x) => x.id).join() };
      }
    }
    check(seen[59] && !seen[59].open && seen[60]?.open && seen[60].news === "cards:figure",
          `figure a 59 e 60 stelle: ${JSON.stringify([seen[59], seen[60]])}`);
  }
  // Tutte le stelle: carte d'oro e Leggenda.
  let last = [];
  for (const m of MISSIONS) ({ progress, unlocked: last } = recordResult(progress, m.id, { goal: true, stars: [true, true] }, 10));
  check(last.map((x) => x.id).sort().join() === "cards:oro,title:leggenda", `premi delle 90 stelle: ${last.map((x) => x.id)}`);

  // Cosa si puo' indossare, e un look salvato con premi non sbloccati.
  let small = emptyProgress();
  for (const id of chapterIds("circolo")) small = win(small, id).progress;
  check(same(equippable(small), { title: ["circolo"], felt: ["notte"], cards: [] }), "premi indossabili sbagliati");
  const look = cleanEquipped(JSON.stringify({ title: "maestro", felt: "notte", cards: "oro", extra: "<b>" }), small);
  check(same(look, { felt: "notte" }), `look non ripulito: ${JSON.stringify(look)}`);
  check(same(cleanEquipped("{rotto", small), {}), "un look illeggibile non diventa vuoto");

  // Lo stato salvato si rilegge uguale, e quello sporco non passa.
  check(same(parseProgress(JSON.stringify(small)), small), "lo stato salvato non si rilegge uguale");
  const dirty = parseProgress(JSON.stringify({ v: 2, kept: ["title:maestro", "boh", 3], missions: { "prima-mano": { done: "si", stars: [true, true] }, boh: { done: true } } }));
  check(missionStars(dirty, "prima-mano") === 0 && !("boh" in dirty.missions), "uno stato salvato sporco e' stato creduto");
  check(same(dirty.kept, ["title:maestro"]), `premi tenuti non ripuliti: ${JSON.stringify(dirty.kept)}`);
  check(same(parseProgress(JSON.stringify({ v: 2, kept: "tutto", missions: {} })).kept, []), "premi tenuti che non sono una lista");
  check(same(parseProgress("{rotto"), emptyProgress()), "uno stato illeggibile non riparte da zero");

  // Il gesto nascosto per provare: tutto fatto, tutte le stelle, tutti i premi.
  const all = completeProgress();
  check(totalStars(all) === STAR_TOTAL && unlockedRewards(all).length === REWARDS.length, "completeProgress non sblocca tutto");
  check(same(parseProgress(JSON.stringify(all)), all), "lo stato 'tutto fatto' non si rilegge uguale");
}

{
  // Chi arriva dalla prima campagna (progressi v1): tiene missioni, stelle e premi.
  const v1 = (ids, stars = [true, true]) => JSON.stringify({
    v: 1, missions: Object.fromEntries(ids.map((id) => [id, { done: true, stars, best: 50, tries: 2 }])),
  });
  const oldCircolo = ["prima-mano", "zero", "al-buio", "partita-circolo"];
  const old = parseProgress(v1(oldCircolo));
  check(old.v === 2 && totalStars(old) === 12 && old.missions["al-buio"].tries === 2, "i progressi v1 non si leggono");
  check(same([...old.kept].sort(), ["cards:quattro", "felt:notte", "title:circolo"]),
        `premi della prima campagna non tenuti: ${JSON.stringify(old.kept)}`);
  check(!chapterDone(old, "circolo") && rewardUnlocked(old, REWARDS.find((x) => x.id === "title:circolo")),
        "il titolo del circolo sparisce perche' il capitolo ha missioni nuove");
  // al-buio e' passata al torneo: il capitolo resta aperto, la missione vinta pure.
  check(chapterOpen(old, "torneo") && missionOpen(old, "al-buio") && !chapterOpen(old, "compiti"),
        "con una missione del torneo gia' vinta il torneo e' chiuso (o si apre troppo)");
  check(same(parseProgress(JSON.stringify(old)), old), "i premi tenuti non restano dopo il salvataggio");
  check(same(recordResult(old, "impiccato", { goal: false, stars: [false, false] }, 3).progress.kept, old.kept),
        "una partita fa perdere i premi della prima campagna");
  // Stelle: 9 per le carte a quattro colori, 18 per le antiche; i capitoli interi per titoli e tavoli.
  const few = parseProgress(v1(["prima-mano", "zero", "mani-pulite"], [false, false]));
  check(few.kept.length === 0, `con 3 stelle della prima campagna non si tiene niente: ${few.kept}`);
  const torneo = parseProgress(v1(["mani-pulite", "senza-briscola", "dichiara-forte", "finale-torneo", "cappotto", "risalita"]));
  check(same([...torneo.kept].sort(), ["cards:antiche", "cards:quattro", "felt:bordeaux", "title:campione"]),
        `torneo della prima campagna e 18 stelle: ${JSON.stringify(torneo.kept)}`);
  check(chapterOpen(torneo, "maestri") && chapterOpen(torneo, "circolo") && !chapterOpen(torneo, "matto"),
        "capitoli aperti sbagliati per chi aveva vinto la risalita");
  const OLD = ["prima-mano", "zero", "al-buio", "partita-circolo", "mani-pulite", "senza-briscola",
    "dichiara-forte", "finale-torneo", "notte-fonda", "cappotto", "risalita", "gran-finale"];
  const everything = parseProgress(v1(OLD));
  // Le figure non c'erano nella prima campagna (36 stelle in tutto): si prendono a 60.
  check(same([...everything.kept].sort(), REWARDS.map((r) => r.id).filter((id) => id !== "cards:figure").sort()),
        `chi aveva finito la prima campagna perde dei premi: ${everything.kept}`);
  // Le soglie al confine: con una stella in meno il premio non si tiene.
  const keptWith = (n) => {
    const missions = {};
    for (const id of OLD) {
      const take = Math.min(3, n);
      if (take > 0) missions[id] = { done: true, stars: [take > 1, take > 2], best: 40, tries: 1 };
      n -= take;
    }
    return parseProgress(JSON.stringify({ v: 1, missions })).kept;
  };
  for (const [stars, ids] of [[9, ["cards:quattro"]], [18, ["cards:antiche"]], [36, ["cards:oro", "title:leggenda"]]]) {
    check(ids.every((id) => keptWith(stars).includes(id)) && ids.every((id) => !keptWith(stars - 1).includes(id)),
          `prima campagna: ${ids.join(", ")} non si tiene esattamente da ${stars} stelle`);
  }
  // Senza versione: come la v1 (i salvataggi piu' vecchi non la scrivevano).
  check(same(parseProgress(JSON.stringify({ missions: JSON.parse(v1(oldCircolo)).missions })).kept, old.kept),
        "un salvataggio senza versione non e' letto come la prima campagna");
}

/* ------------------------------------------- il mazzo controllato dei compiti */

{
  let bad = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const random = seededRandom(seed);
    const deck = buildDeck({ J: 1 });
    const dealFn = controlledDeal(["AS", "*J1"], random, deck);
    for (const [n, cards] of [[3, 5], [4, 7], [3, 1], [6, 2], [2, 7]]) {
      const hands = dealFn(n, cards);
      const flat = hands.flat();
      // Con una carta sola in mano ne resta una delle due (le missioni non lo fanno mai).
      const ok = hands.length === n && hands.every((h) => h.length === cards)
        && new Set(flat).size === flat.length && flat.every((c) => deck.includes(c))
        && ["AS", "*J1"].filter((c) => hands[0].includes(c)).length === Math.min(cards, 2);
      if (!ok) bad++;
    }
  }
  check(bad === 0, `il mazzo controllato ha sbagliato ${bad} distribuzioni`);
  // La carta tolta finisce a chi aveva quella del compito: nessuna carta sparisce.
  const plain = (seed) => controlledDeal([], seededRandom(seed), fullDeck());
  let moved = 0;
  for (let seed = 1; seed <= 200 && !moved; seed++) {
    const before = plain(seed)(4, 7);
    const owner = before.findIndex((h) => h.includes("QS"));
    if (owner <= 0) continue;
    const after = controlledDeal(["QS"], seededRandom(seed), fullDeck())(4, 7);
    const all = (hands) => hands.flat().sort().join();
    const gone = before[0].filter((c) => !after[0].includes(c));
    moved = gone.length === 1 && after[owner].includes(gone[0]) && after[0].includes("QS") && all(before) === all(after) ? 1 : -1;
  }
  check(moved === 1, "la carta scambiata con quella del compito non va a chi l'aveva");
}

/* ------------------------------------------------ le opzioni della partita */

{
  const plain = missionSetup(byId("zero"));
  check(same(Object.keys(plain.options), ["schedule"]) && plain.botRandom === null, "una missione normale ha seme o bot fissi");
  const task = missionSetup(byId("due-compiti"));
  check(typeof task.options.dealFn === "function" && !task.options.random, "nei compiti manca il mazzo controllato");
  const matto = missionSetup(byId("tavolo-matto"));
  check(same(matto.options.specials, { J: 1, F: 1, M: 1 }) && matto.options.modifiers.length === 10, "carte speciali o modificatori persi");
  matto.options.modifiers[0] = "boh";
  check(byId("tavolo-matto").modifiers[0] === "double", "la partita puo' cambiare i modificatori della missione");
  const puzzle = byId("problema-notaio");
  const a = missionSetup(puzzle);
  const b = missionSetup(puzzle);
  check(a.options.random() === b.options.random() && a.botRandom() === b.botRandom(), "due tentativi del rompicapo non partono uguali");
  check(missionSetup(puzzle).botRandom() === seededRandom(botSeed(puzzle.puzzle.seed))(), "il seme dei bot non e' quello del risolutore");
  check(botSeed(puzzle.puzzle.seed) !== puzzle.puzzle.seed, "carte e bot usano lo stesso seme");
}

/* ------------------------------------------ i bot muovono da soli in missione */

const join = (link) => link.send({ type: "join", room: null, name: "Luigi", player_id: null, secret: null });
async function until(test, ms = 4000) {
  const deadline = Date.now() + ms;
  while (!test() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  return test();
}

{
  // Il guasto della rc11: in "Prima mano" dichiara per prima Nonna Pina e il gioco
  // restava fermo per sempre. Qui nessuno muove al posto dei bot: devono farlo da soli.
  const link = campaignTable({ onOpen() {}, onMessage() {}, onClose() {} }, "prima-mano");
  join(link);
  const game = link.table.game;
  check(game.currentActor() === 1, "in Prima mano dovrebbe dichiarare per prima Nonna Pina");
  check(await until(() => game.players[1].bid !== null), "in missione il primo bot non dichiara mai: la partita resta ferma");
  check(link.table.botRandom === null, "fuori dai rompicapo i bot hanno un generatore fisso");
  link.close();
}
{
  // Nei rompicapo il tavolo fa scegliere i bot con il suo generatore fisso.
  const link = campaignTable({ onOpen() {}, onMessage() {}, onClose() {} }, "problema-notaio");
  const original = link.table.botRandom;
  let calls = 0;
  link.table.botRandom = () => { calls++; return original(); };
  join(link);
  const game = link.table.game;
  check(await until(() => game.players[1].bid !== null), "nel rompicapo il primo bot non dichiara");
  check(calls > 0, "nel rompicapo i bot non usano il generatore fisso del tavolo");
  link.close();
}
{
  // Chi esce e gioca in automatico usa il caso vero: se consumasse il generatore
  // fisso, i maestri risponderebbero diversamente al tentativo dopo.
  const link = campaignTable({ onOpen() {}, onMessage() {}, onClose() {} }, "problema-notaio");
  const table = link.table;
  const original = table.botRandom;
  const callers = [];
  table.botRandom = () => { callers.push(table.game.currentActor()); return original(); };
  join(link);
  table.seats[0].connected = false;
  table.pump();
  check(await until(() => table.game.players[0].bid !== null, 8000), "chi e' uscito dal rompicapo non dichiara in automatico");
  check(callers.length > 0 && !callers.includes(0),
        `chi gioca in automatico consuma il generatore dei bot (${callers.filter((i) => i === 0).length} volte)`);
  link.close();
}

/* ------------------------- i rompicapo: stesse carte, e le soluzioni funzionano */

/**
 * Linee trovate dal risolutore (site/tools/campaign-puzzles.mjs): per ogni round
 * la dichiarazione (null nei round A PERDERE) e le carte di chi gioca, in ordine.
 * Se cambiano i bot o il motore, questi test cadono: i semi vanno riscelti.
 */
const SOLUTIONS = {
  "problema-notaio": [
    { stars: [true, true], score: 65, plan: [[5, ["KH", "AD", "AC", "JC", "5C"]], [1, ["10H", "QS", "4C", "4D"]], [1, ["AH", "7S", "QD"]]] },
    { stars: [false, false], score: 45, plan: [[2, ["KH", "AD", "5C", "AC", "JC"]], [0, ["10H", "4C", "QS", "4D"]], [1, ["AH", "7S", "QD"]]] },
  ],
  "doppio-gioco": [
    { stars: [true, true], score: 55, plan: [[3, ["9S", "2D", "8H", "7C", "6C"]], [null, ["AS", "8S", "KS", "7C", "3H"]], [4, ["9H", "QS", "7C", "3H", "KC"]]] },
    { stars: [false, false], score: 30, plan: [[1, ["9S", "8H", "2D", "7C", "6C"]], [null, ["AS", "8S", "KS", "7C", "3H"]], [1, ["3H", "QS", "KC", "7C", "9H"]]] },
  ],
  "compito-clelia": [
    { stars: [true, false], score: 15, plan: [[1, ["QD", "JH", "8D", "QS", "10H", "2H", "2S"]]] },
    { stars: [false, true], score: 20, plan: [[2, ["QD", "JH", "8D", "10H", "2S", "2H", "QS"]]] },
    { stars: [true, true], score: 20, plan: [[2, ["8D", "JH", "2S", "QS", "QD", "2H", "10H"]]] },
    { stars: [false, false], score: 15, plan: [[1, ["QD", "JH", "QS", "8D", "10H", "2H", "2S"]]] },
  ],
  "scala-maestro": [
    { stars: [true, true], score: 65, plan: [[0, ["5D"]], [1, ["7H", "4C"]], [1, ["7D", "5D", "2H"]], [3, ["8H", "KS", "5S", "KC"]]] },
    { stars: [false, false], score: 50, plan: [[0, ["5D"]], [0, ["4C", "7H"]], [1, ["7D", "5D", "2H"]], [1, ["KS", "8H", "KC", "5S"]]] },
  ],
};

/** Gioca la linea al posto di chi gioca; i bot rispondono come al tavolo, col generatore fisso. */
function replay(missionId, plan) {
  const inbox = [];
  const link = campaignTable({ onOpen() {}, onMessage: (m) => inbox.push(m), onClose() {} }, missionId);
  join(link);
  const table = link.table;
  const next = plan.map(() => 0);
  let guard = 0;
  let refused = null;
  while (!table.game.isOver && !refused) {
    if (++guard > 3000) throw new Error(`${missionId}: la partita non finisce`);
    const game = table.game;
    if (game.phase === "round_over") { link.send({ type: "next_round" }); continue; }
    const i = game.currentActor();
    if (i === 0) {
      const [bid, cards] = plan[game.roundIndex];
      if (game.phase === "bidding") link.send({ type: "bid", value: bid });
      else link.send({ type: "play", card: cards[next[game.roundIndex]++] });
      refused = inbox.find((m) => m.type === "error") || null;
    } else {
      bots.act(game, i, table.botRandom);
      table.broadcast();
    }
  }
  link.close();
  return refused ? { refused: refused.message } : inbox.find((m) => m.type === "campaign_result");
}

for (const [id, lines] of Object.entries(SOLUTIONS)) {
  const mission = byId(id);
  // Stesso seme, stesse carte: due tentativi partono dalle stesse mani.
  const hands = () => {
    const link = campaignTable({ onOpen() {}, onMessage() {}, onClose() {} }, id);
    join(link);
    const out = link.table.game.players.map((p) => p.hand.join(" "));
    link.close();
    return out;
  };
  check(same(hands(), hands()), `${id}: due tentativi non hanno le stesse carte`);
  for (const line of lines) {
    const result = replay(id, line.plan);
    const what = `${id}, linea da ${line.score}`;
    check(result && !result.refused, `${what}: mossa rifiutata (${result?.refused})`);
    if (!result || result.refused) continue;
    check(result.goal === true && same(result.stars, line.stars) && result.score === line.score,
          `${what}: obiettivo ${result.goal}, stelle ${JSON.stringify(result.stars)}, punti ${result.score}`);
  }
  check(lines.some((l) => same(l.stars, [true, true])), `${id}: nessuna linea prova che le due stelle si possono prendere insieme`);
  check(mission.puzzle && lines.every((l) => l.plan.length === mission.schedule.length), `${id}: linee e round non tornano`);
}

/* -------------------------- in missione: come stanno andando obiettivo e stelle */

{
  // La donna nera: obiettivo "mai la presa con la Donna", stelle "almeno 2 centrate" e "vinci".
  const m = byId("donna-nera");
  const game = (results, history, scores) => ({
    indexOf: (id) => (id === "me" ? 0 : -1),
    players: scores.map((score) => ({ score })),
    schedule: [{ cards: 6 }, { cards: 6 }, { cards: 6 }],
    results: results.map(([bid, tricks, delta], i) => ({ roundNumber: i + 1, kind: RoundKind.NORMAL, rows: [{ bid, tricks, delta }] })),
    history,
  });
  const queen = (round, winner) => ({ round, winner, plays: [{ card: "QS" }, { card: "2H" }, { card: "3H" }] });
  const other = (round, winner) => ({ round, winner, plays: [{ card: "4C" }, { card: "5C" }, { card: "6C" }] });
  // Prima della fine del primo round non risulta riuscito niente, nemmeno "mai la Donna".
  check(same(missionProgress(m, game([], [other(0, 1)], [0, 0, 0]), "me"), { rounds: 0, goal: false, stars: [false, false] }),
        "prima della fine del primo round qualcosa risulta gia' riuscito");
  // La Donna presa nel round in corso non conta ancora; si vince con un round centrato.
  check(same(missionProgress(m, game([[1, 1, 15]], [other(0, 0), queen(1, 0)], [15, 0, 1]), "me"),
             { rounds: 1, goal: true, stars: [false, true] }),
        "le prese del round in corso contano gia'");
  // Presa in un round finito: obiettivo mancato, ma le stelle si vedono lo stesso.
  check(same(missionProgress(m, game([[1, 1, 15], [0, 0, 10]], [queen(0, 0), other(1, 2)], [25, 3, 1]), "me"),
             { rounds: 2, goal: false, stars: [true, true] }),
        "nel riquadro le stelle dipendono dall'obiettivo, o la Donna di un round finito non conta");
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
  check(same(names, mission.opponents.map(([n]) => n)), `${where}: avversari ${names}`);
  check(table.seats.slice(1).every((s, i) => s.isBot && s.botLevel === mission.opponents[i][1]), `${where}: livelli dei bot sbagliati`);
  const expected = mission.schedule ? mission.schedule.length : buildSchedule(mission.mode).length;
  check(table.game.schedule.length === expected, `${where}: ${table.game.schedule.length} round invece di ${expected}`);
  const specials = Object.entries(mission.specials || {}).flatMap(([kind, n]) => Array.from({ length: n }, (_, i) => `*${kind}${i + 1}`));
  check(specials.every((c) => table.game.deck.includes(c)) && table.game.deck.length === 52 + specials.length,
        `${where}: il mazzo non ha le carte speciali della missione`);
  check(same(table.game.schedule.map((s) => s.modifier || null), mission.modifiers || table.game.schedule.map(() => null)),
        `${where}: modificatori della partita diversi da quelli della missione`);

  // Niente lobby: rivincita, ritorno in lobby, bot in piu' e Partita speciale non passano.
  link.send({ type: "add_bot", level: "facile" });
  link.send({ type: "new_game" });
  link.send({ type: "set_special", cards: ["J"], modifiers: [] });
  check(table.seats.length === mission.opponents.length + 1 && table.game, `${where}: dal tavolo della missione si cambia il tavolo`);
  if (!table.game) { link.close(); continue; }

  let guard = 0;
  let missing = 0;
  let round = -1;
  let wrongProgress = 0;
  const progress = () => inbox.filter((m) => m.type === "campaign_progress");
  check(same(progress()[0], { type: "campaign_progress", mission: mission.id, rounds: 0, goal: false, stars: mission.stars.map(() => false) }),
        `${where}: all'inizio il riquadro degli obiettivi non parte da zero`);
  while (!table.game.isOver) {
    if (++guard > 5000) throw new Error(`${where}: la partita non finisce`);
    const game = table.game;
    if (game.roundIndex !== round) {
      // Le carte che ti spettano sono in mano a ogni round (se il round ne ha abbastanza).
      round = game.roundIndex;
      const hand = game.players[0].hand;
      missing += (mission.mine || []).slice(0, hand.length).filter((c) => !hand.includes(c)).length;
    }
    if (game.phase === "round_over") {
      // A fine round il riquadro degli obiettivi dice come andrebbe se finisse qui.
      const s = summarize(game, me);
      const last = progress().at(-1);
      if (!last || !same([last.rounds, last.goal, last.stars], [game.results.length, !!mission.goal.test(s), mission.stars.map((x) => !!x.test(s))])) {
        wrongProgress++;
      }
      link.send({ type: "next_round" });
      continue;
    }
    const i = game.currentActor();
    // Anche al posto di chi gioca: e' un test, non una partita.
    bots.act(game, i, i > 0 && table.botRandom ? table.botRandom : Math.random);
    table.broadcast();
  }
  check(missing === 0, `${where}: ${missing} volte mancava in mano una carta che ti spetta`);
  check(wrongProgress === 0, `${where}: ${wrongProgress} volte a fine round il riquadro degli obiettivi era sbagliato`);
  // Un messaggio all'inizio e uno per round finito, anche l'ultimo (l'esito arriva dopo): niente doppioni.
  check(progress().length === table.game.schedule.length + 1, `${where}: ${progress().length} aggiornamenti degli obiettivi`);
  // Dopo la fine qualcuno puo' ancora scrivere in chat: l'esito non deve ripartire.
  link.send({ type: "chat", text: "bella partita" });
  const result = inbox.find((m) => m.type === "campaign_result");
  check(result && result.mission === mission.id, `${where}: a fine partita non arriva l'esito`);
  if (!result) continue;
  const summary = summarize(table.game, me);
  check(same(evaluate(mission, summary), { goal: result.goal, stars: result.stars }),
        `${where}: l'esito mandato non coincide con la valutazione`);
  check(result.score === summary.score && result.won === summary.won, `${where}: punteggio o vittoria sbagliati nell'esito`);
  check(inbox.filter((m) => m.type === "campaign_result").length === 1, `${where}: l'esito arriva piu' di una volta`);
  link.close();
}

{
  // I testi inglesi chiamano i round coi loro nomi inglesi (MISÈRE, NO TRUMP, BLIND):
  // si guardano tutte le coppie [italiano, inglese] di capitoli e missioni.
  const ITALIAN = /A PERDERE|NO BRISCOLA|\bBUIO\b|\bbriscola\b|\bpunti\b/;
  const english = [];
  const walk = (value) => {
    if (Array.isArray(value)) {
      if (value.length === 2 && value.every((v) => typeof v === "string")) english.push(value[1]);
      else value.forEach(walk);
    } else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(CHAPTERS);
  walk(MISSIONS);
  check(english.length > 100, `troppo pochi testi inglesi trovati: ${english.length}`);
  const wrong = english.filter((text) => ITALIAN.test(text));
  check(!wrong.length, `testi inglesi con parole italiane dei round: ${wrong.join(" | ")}`);
}

if (failures.length) {
  console.error(`\n✗ ${failures.length} problemi su ${checks} controlli:\n`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`✓ campagna — ${checks} controlli superati`);
process.exit(0);
