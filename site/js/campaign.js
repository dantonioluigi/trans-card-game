/* La campagna: missioni da giocare da soli, sul dispositivo, contro bot con un nome.
 *
 * Tre capitoli da quattro missioni. Ogni missione ha un obiettivo (una stella) e
 * due obiettivi bonus (altre due stelle, che valgono solo se l'obiettivo riesce
 * nella stessa partita). Un capitolo si apre finendo tutte le missioni di quello
 * prima; capitoli e stelle sbloccano i premi: titoli e tavoli, che vedono anche
 * gli altri giocatori (looks.js), e stili delle carte, solo per te.
 *
 * Qui stanno solo dati e funzioni pure, piu' il tavolo della missione
 * (campaignTable, costruito come localTable): dove salvare i progressi lo decide
 * chi le usa (web/app.js, nella memoria del dispositivo). I testi sono coppie
 * [italiano, inglese], come in web/i18n.js.
 */

import { RoundKind } from "./engine.js";
import { FELTS, TITLES } from "./looks.js";
import { Table, handleClientMessage, newRoomCode } from "./room.js";

const N = RoundKind.NORMAL;
const B = RoundKind.BLIND;
const M = RoundKind.MISERE;
const X = RoundKind.NO_TRUMP;

/* -------------------------------------------------- come si legge una partita */

/** Quello che serve per giudicare una missione, dal punto di vista di chi gioca. */
export function summarize(game, playerId) {
  const me = game.indexOf(playerId);
  const rounds = game.results.map((result) => {
    const row = result.rows[me];
    return {
      kind: result.kind,
      cards: game.schedule[result.roundNumber - 1].cards,
      bid: row.bid,
      tricks: row.tricks,
      delta: row.delta,
    };
  });
  const score = game.players[me].score;
  const best = Math.max(...game.players.filter((_, i) => i !== me).map((p) => p.score));
  // Vincere vuol dire arrivare primo da solo: a pari merito non basta.
  return { rounds, score, margin: score - best, won: score > best };
}

const hit = (r) => r.kind !== M && r.bid === r.tricks;
const bidding = (s) => s.rounds.filter((r) => r.kind !== M);
const hits = (s, kind = null) => s.rounds.filter((r) => hit(r) && (kind === null || r.kind === kind)).length;
const zeroHits = (s) => s.rounds.filter((r) => hit(r) && r.bid === 0).length;
const bigHits = (s, min) => s.rounds.filter((r) => hit(r) && r.bid >= min).length;
const misereTricks = (s) => s.rounds.filter((r) => r.kind === M).reduce((n, r) => n + r.tricks, 0);
const sweeps = (s) => s.rounds.filter((r) => r.kind === M && r.tricks === r.cards).length;

function longestMissRun(s) {
  let run = 0;
  let longest = 0;
  for (const r of bidding(s)) {
    run = hit(r) ? 0 : run + 1;
    longest = Math.max(longest, run);
  }
  return longest;
}

const WIN = { text: ["Vinci la partita", "Win the game"], test: (s) => s.won };

/* ------------------------------------------------------------------- capitoli */

export const CHAPTERS = [
  {
    id: "circolo",
    title: ["Il circolo", "The club"],
    story: [
      "Il circolo del paese: tavoli di legno, caffè e gente che gioca da quarant'anni. Fatti conoscere.",
      "The village club: wooden tables, coffee and people who have played for forty years. Make a name for yourself.",
    ],
  },
  {
    id: "torneo",
    title: ["Il torneo", "The tournament"],
    story: [
      "Il torneo provinciale: avversari che contano le carte e non perdonano niente.",
      "The provincial tournament: opponents who count cards and forgive nothing.",
    ],
  },
  {
    id: "maestri",
    title: ["I maestri", "The masters"],
    story: [
      "Il tavolo dei maestri: si gioca su invito, e a chi perde nessuno stringe la mano.",
      "The masters' table: by invitation only, and nobody shakes the loser's hand.",
    ],
  },
];

/* ------------------------------------------------------------------- missioni */

const CLUB = [["Nonna Pina", "facile"], ["Zio Tonino", "facile"]];
const TOURNAMENT = [["Il Ragioniere", "normale"], ["La Professoressa", "normale"], ["Il Conte", "normale"]];
const MASTERS = [["La Sfinge", "esperto"], ["Il Maestro", "esperto"], ["Donna Clelia", "esperto"],
  ["Il Notaio", "esperto"], ["Il Conte", "esperto"]];

export const MISSIONS = [
  /* --- capitolo 1: il circolo --- */
  {
    id: "prima-mano",
    chapter: "circolo",
    title: ["Prima mano", "First hand"],
    story: [
      "Nonna Pina e Zio Tonino ti fanno sedere al tavolo dei principianti: tre mani brevi per vedere come giochi.",
      "Granny Pina and Uncle Tonino seat you at the beginners' table: three short hands to see how you play.",
    ],
    opponents: CLUB,
    schedule: [[3, N], [2, N], [1, N]],
    goal: WIN,
    stars: [
      { text: ["Centra tutte le dichiarazioni", "Make every declaration"], test: (s) => hits(s) === bidding(s).length },
      { text: ["Chiudi con almeno 40 punti", "Finish with at least 40 points"], test: (s) => s.score >= 40 },
    ],
  },
  {
    id: "zero",
    chapter: "circolo",
    title: ["Zero è un numero", "Zero is a number"],
    story: [
      "Al circolo dicono che chi dichiara zero ha paura. Dimostra che è un'arte.",
      "At the club they say declaring zero is for cowards. Show them it is an art.",
    ],
    opponents: [["Carmela", "normale"], ["Gino", "normale"]],
    schedule: [[5, N], [4, N], [3, N], [2, N], [1, N]],
    goal: { text: ["Centra almeno 2 dichiarazioni da zero", "Make at least 2 zero declarations"], test: (s) => zeroHits(s) >= 2 },
    stars: [
      WIN,
      { text: ["Centra 3 dichiarazioni da zero", "Make 3 zero declarations"], test: (s) => zeroHits(s) >= 3 },
    ],
  },
  {
    id: "al-buio",
    chapter: "circolo",
    title: ["Al buio", "In the dark"],
    story: [
      "Tre mani da dichiarare senza guardare le carte. Qui conta il coraggio, non la memoria.",
      "Three hands to declare without looking at your cards. Courage counts here, not memory.",
    ],
    opponents: [["Carmela", "normale"], ["Gino", "normale"]],
    schedule: [[7, B], [7, B], [7, B]],
    goal: { text: ["Centra almeno una dichiarazione al buio", "Make at least one blind declaration"], test: (s) => hits(s, B) >= 1 },
    stars: [
      { text: ["Centrane almeno due", "Make at least two"], test: (s) => hits(s, B) >= 2 },
      WIN,
    ],
  },
  {
    id: "partita-circolo",
    chapter: "circolo",
    title: ["La partita del circolo", "The club game"],
    story: [
      "Una partita veloce vera, contro i tre più bravi del circolo.",
      "A real quick game against the three best players at the club.",
    ],
    opponents: [["Nonna Pina", "normale"], ["Zio Tonino", "normale"], ["Carmela", "normale"]],
    mode: "fast",
    goal: WIN,
    stars: [
      { text: ["Centra almeno 6 dichiarazioni", "Make at least 6 declarations"], test: (s) => hits(s) >= 6 },
      {
        text: ["Nel round A PERDERE non prendere nessuna presa", "Take no tricks in the A PERDERE round"],
        test: (s) => misereTricks(s) === 0,
      },
    ],
  },

  /* --- capitolo 2: il torneo --- */
  {
    id: "mani-pulite",
    chapter: "torneo",
    title: ["Mani pulite", "Clean hands"],
    story: [
      "Tre round A PERDERE di fila contro gente che sa scaricare le prese. Restane fuori.",
      "Three A PERDERE rounds in a row against people who know how to dump tricks. Stay out of it.",
    ],
    opponents: TOURNAMENT,
    schedule: [[7, M], [7, M], [7, M]],
    // Tarata con i bot: anche un esperto resta sotto le 3 prese una volta su quattro.
    goal: { text: ["Prendi al massimo 3 prese in tutto", "Take at most 3 tricks in total"], test: (s) => misereTricks(s) <= 3 },
    stars: [
      { text: ["Prendine al massimo 2", "Take at most 2"], test: (s) => misereTricks(s) <= 2 },
      WIN,
    ],
  },
  {
    id: "senza-briscola",
    chapter: "torneo",
    title: ["Senza briscola", "No trumps"],
    story: [
      "Al torneo si gioca anche senza briscola: vince solo il seme di uscita.",
      "At the tournament they also play without trumps: only the led suit wins.",
    ],
    opponents: TOURNAMENT,
    schedule: [[7, X], [7, X], [7, X]],
    goal: WIN,
    stars: [
      { text: ["Centra tutte e tre le dichiarazioni", "Make all three declarations"], test: (s) => hits(s, X) === 3 },
      { text: ["Vinci con almeno 15 punti di vantaggio", "Win by at least 15 points"], test: (s) => s.margin >= 15 },
    ],
  },
  {
    id: "dichiara-forte",
    chapter: "torneo",
    title: ["Dichiara forte", "Bid big"],
    story: [
      "Contro due esperti chi dichiara poco non va da nessuna parte. Punta in alto e centra.",
      "Against two experts, small declarations get you nowhere. Aim high and make it.",
    ],
    opponents: [["Il Conte", "esperto"], ["La Professoressa", "esperto"]],
    schedule: [[7, N], [6, N], [5, N]],
    goal: {
      text: ["Centra una dichiarazione da almeno 3 prese", "Make a declaration of at least 3 tricks"],
      test: (s) => bigHits(s, 3) >= 1,
    },
    stars: [
      { text: ["Fallo due volte", "Do it twice"], test: (s) => bigHits(s, 3) >= 2 },
      WIN,
    ],
  },
  {
    id: "finale-torneo",
    chapter: "torneo",
    title: ["La finale", "The final"],
    story: [
      "La finale del torneo: una partita veloce contro tre esperti.",
      "The tournament final: a quick game against three experts.",
    ],
    opponents: [["Il Ragioniere", "esperto"], ["La Professoressa", "esperto"], ["Il Conte", "esperto"]],
    mode: "fast",
    goal: WIN,
    stars: [
      { text: ["Vinci con almeno 30 punti di vantaggio", "Win by at least 30 points"], test: (s) => s.margin >= 30 },
      {
        text: ["Non sbagliare mai due dichiarazioni di fila", "Never miss two declarations in a row"],
        test: (s) => longestMissRun(s) <= 1,
      },
    ],
  },

  /* --- capitolo 3: i maestri --- */
  {
    id: "notte-fonda",
    chapter: "maestri",
    title: ["Notte fonda", "Dead of night"],
    story: [
      "Cinque mani al buio contro quattro maestri. Dichiara senza vedere e non tremare.",
      "Five blind hands against four masters. Declare without looking and don't flinch.",
    ],
    opponents: MASTERS.slice(0, 4),
    schedule: [[7, B], [7, B], [7, B], [7, B], [7, B]],
    goal: {
      text: ["Centra almeno 3 dichiarazioni al buio", "Make at least 3 blind declarations"],
      test: (s) => hits(s, B) >= 3,
    },
    stars: [
      { text: ["Centrane almeno quattro", "Make at least four"], test: (s) => hits(s, B) >= 4 },
      WIN,
    ],
  },
  {
    id: "cappotto",
    chapter: "maestri",
    title: ["Cappotto", "Clean sweep"],
    story: [
      "Cinque round A PERDERE da tre carte. Chi prende tutte le prese ribalta il round: +35. I maestri dicono che è impossibile.",
      "Five A PERDERE rounds of three cards. Whoever takes every trick turns the round around: +35. The masters say it can't be done.",
    ],
    opponents: MASTERS.slice(0, 2),
    // Con sette carte il cappotto riesce una volta su cento: con tre, quasi una su tre.
    schedule: [[3, M], [3, M], [3, M], [3, M], [3, M]],
    goal: {
      text: ["Prendi tutte le prese di un round almeno una volta (+35)", "Take every trick of a round at least once (+35)"],
      test: (s) => sweeps(s) >= 1,
    },
    stars: [
      { text: ["Fallo due volte", "Do it twice"], test: (s) => sweeps(s) >= 2 },
      WIN,
    ],
  },
  {
    id: "risalita",
    chapter: "maestri",
    title: ["La risalita", "The climb"],
    story: [
      "Da una carta a sette, contro cinque maestri: ogni round vale di più.",
      "From one card to seven, against five masters: every round is worth more.",
    ],
    opponents: MASTERS,
    schedule: [[1, N], [2, N], [3, N], [4, N], [5, N], [6, N], [7, N]],
    goal: { text: ["Centra almeno 6 dichiarazioni", "Make at least 6 declarations"], test: (s) => hits(s) >= 6 },
    stars: [
      { text: ["Centrale tutte e sette", "Make all seven"], test: (s) => hits(s) === 7 },
      WIN,
    ],
  },
  {
    id: "gran-finale",
    chapter: "maestri",
    title: ["Il gran finale", "The grand finale"],
    story: [
      "La partita lunga contro i cinque maestri. Vinci, e al circolo parleranno di te per anni.",
      "The long game against the five masters. Win, and the club will talk about you for years.",
    ],
    opponents: MASTERS,
    mode: "long",
    goal: WIN,
    stars: [
      { text: ["Centra almeno 14 dichiarazioni", "Make at least 14 declarations"], test: (s) => hits(s) >= 14 },
      { text: ["Vinci con almeno 50 punti di vantaggio", "Win by at least 50 points"], test: (s) => s.margin >= 50 },
    ],
  },
];

export const STAR_TOTAL = MISSIONS.length * 3;

/** Obiettivo e stelle di una partita finita. Le bonus contano solo se l'obiettivo riesce. */
export function evaluate(mission, summary) {
  const goal = !!mission.goal.test(summary);
  return { goal, stars: mission.stars.map((star) => goal && !!star.test(summary)) };
}

/* ---------------------------------------------------------------------- premi */

/**
 * Titoli e tavoli: li vedono anche gli altri al tavolo (gli id stanno in
 * looks.js). Stili delle carte: solo per te, sulle carte che vedi in mano e sul
 * tavolo. I nomi li traduce web/i18n.js (title.*, felt.*, cards.*): li legge anche
 * chi non ha la campagna.
 */
export const REWARDS = [
  { id: "title:circolo", kind: "title", value: "circolo", unlock: { chapter: "circolo" } },
  { id: "felt:notte", kind: "felt", value: "notte", unlock: { chapter: "circolo" } },
  { id: "title:campione", kind: "title", value: "campione", unlock: { chapter: "torneo" } },
  { id: "felt:bordeaux", kind: "felt", value: "bordeaux", unlock: { chapter: "torneo" } },
  { id: "title:maestro", kind: "title", value: "maestro", unlock: { chapter: "maestri" } },
  { id: "felt:oro", kind: "felt", value: "oro", unlock: { chapter: "maestri" } },
  { id: "cards:quattro", kind: "cards", value: "quattro", unlock: { stars: 9 } },
  { id: "cards:antiche", kind: "cards", value: "antiche", unlock: { stars: 18 } },
  { id: "cards:oro", kind: "cards", value: "oro", unlock: { stars: STAR_TOTAL } },
  { id: "title:leggenda", kind: "title", value: "leggenda", unlock: { stars: STAR_TOTAL } },
];

export const CARDS = REWARDS.filter((r) => r.kind === "cards").map((r) => r.value);

// I premi che si vedono al tavolo devono essere quelli che il tavolo accetta.
for (const r of REWARDS) {
  if ((r.kind === "title" && !TITLES.includes(r.value)) || (r.kind === "felt" && !FELTS.includes(r.value))) {
    throw new Error(`premio senza id in looks.js: ${r.id}`);
  }
}

/* --------------------------------------------------------------- avanzamento */

/**
 * Lo stato salvato: per ogni missione se l'obiettivo e' riuscito, quali stelle
 * bonus sono state prese (restano tue anche se non le rifai), il punteggio
 * migliore e i tentativi.
 */
export function emptyProgress() {
  return { v: 1, missions: {} };
}

/** Tutto fatto, tutte le stelle: per provare i premi senza giocare tutta la campagna. */
export function completeProgress() {
  return {
    v: 1,
    missions: Object.fromEntries(MISSIONS.map((m) => [
      m.id, { done: true, stars: m.stars.map(() => true), best: null, tries: 0 },
    ])),
  };
}

/** Legge lo stato salvato senza fidarsi: quello che non torna si scarta. */
export function parseProgress(raw) {
  let data = raw;
  try {
    if (typeof raw === "string") data = JSON.parse(raw);
  } catch {
    return emptyProgress();
  }
  const out = emptyProgress();
  if (!data || typeof data !== "object" || !data.missions || typeof data.missions !== "object") return out;
  for (const mission of MISSIONS) {
    const saved = data.missions[mission.id];
    if (!saved || typeof saved !== "object") continue;
    const done = saved.done === true;
    out.missions[mission.id] = {
      done,
      stars: mission.stars.map((_, i) => done && Array.isArray(saved.stars) && saved.stars[i] === true),
      best: Number.isFinite(saved.best) ? saved.best : null,
      tries: Number.isInteger(saved.tries) && saved.tries > 0 ? saved.tries : 0,
    };
  }
  return out;
}

export function missionStars(progress, missionId) {
  const saved = progress.missions[missionId];
  if (!saved || !saved.done) return 0;
  return 1 + saved.stars.filter(Boolean).length;
}

export function totalStars(progress) {
  return MISSIONS.reduce((n, m) => n + missionStars(progress, m.id), 0);
}

export function missionsDone(progress) {
  return MISSIONS.filter((m) => progress.missions[m.id]?.done).length;
}

export function chapterDone(progress, chapterId) {
  return MISSIONS.filter((m) => m.chapter === chapterId).every((m) => progress.missions[m.id]?.done);
}

/** Il primo capitolo e' sempre aperto; gli altri quando e' finito quello prima. */
export function chapterOpen(progress, chapterId) {
  const i = CHAPTERS.findIndex((c) => c.id === chapterId);
  return i === 0 || (i > 0 && chapterDone(progress, CHAPTERS[i - 1].id));
}

export function missionOpen(progress, missionId) {
  const mission = MISSIONS.find((m) => m.id === missionId);
  return !!mission && chapterOpen(progress, mission.chapter);
}

export function rewardUnlocked(progress, reward) {
  if (reward.unlock.chapter) return chapterDone(progress, reward.unlock.chapter);
  return totalStars(progress) >= reward.unlock.stars;
}

export function unlockedRewards(progress) {
  return REWARDS.filter((r) => rewardUnlocked(progress, r));
}

/** La missione dopo, se c'e' e se e' gia' aperta. */
export function nextMission(progress, missionId) {
  const i = MISSIONS.findIndex((m) => m.id === missionId);
  const next = MISSIONS[i + 1];
  return next && missionOpen(progress, next.id) ? next : null;
}

/** Aggiunge l'esito di una partita: restituisce lo stato nuovo e i premi appena sbloccati. */
export function recordResult(progress, missionId, evaluation, score) {
  const mission = MISSIONS.find((m) => m.id === missionId);
  if (!mission) return { progress, unlocked: [] };
  const before = new Set(unlockedRewards(progress).map((r) => r.id));
  const old = progress.missions[missionId] || { done: false, stars: mission.stars.map(() => false), best: null, tries: 0 };
  const next = {
    v: 1,
    missions: {
      ...progress.missions,
      [missionId]: {
        done: old.done || evaluation.goal,
        stars: mission.stars.map((_, i) => !!old.stars[i] || !!evaluation.stars[i]),
        best: Number.isFinite(score) ? Math.max(old.best ?? score, score) : old.best,
        tries: old.tries + 1,
      },
    },
  };
  return { progress: next, unlocked: unlockedRewards(next).filter((r) => !before.has(r.id)) };
}

/** Quello che si puo' indossare: per ogni tipo, i valori gia' sbloccati. */
export function equippable(progress) {
  const out = { title: [], felt: [], cards: [] };
  for (const r of unlockedRewards(progress)) out[r.kind].push(r.value);
  return out;
}

/** Il look salvato, ma solo con premi davvero sbloccati. */
export function cleanEquipped(raw, progress) {
  let data = raw;
  try {
    if (typeof raw === "string") data = JSON.parse(raw);
  } catch {
    data = null;
  }
  const can = equippable(progress);
  const look = {};
  if (data && typeof data === "object") {
    for (const kind of ["title", "felt", "cards"]) {
      if (can[kind].includes(data[kind])) look[kind] = data[kind];
    }
  }
  return look;
}

/* ------------------------------------------------------- il tavolo della missione */

// Durante una missione il tavolo lo guida la campagna: niente lobby, niente
// rivincita o ritorno in lobby dal tavolo (li fa la schermata della campagna).
const NOT_IN_A_MISSION = new Set(["add_bot", "remove_player", "set_mode", "start", "rematch", "new_game"]);

/**
 * Come localTable (room.js): un tavolo nella pagina, senza rete. Al "join" siede
 * chi gioca, aggiunge gli avversari della missione e parte. A partita finita
 * manda, dopo l'ultimo stato, un messaggio "campaign_result" con l'esito.
 */
export function campaignTable(handlers, missionId) {
  const mission = MISSIONS.find((m) => m.id === missionId);
  if (!mission) {
    setTimeout(() => handlers.onClose({ fatal: true, message: "missione sconosciuta" }), 0);
    return { send() {}, close() {} };
  }
  let table = new Table(newRoomCode());
  table.mode = mission.mode || "fast";
  table.gameOptions = mission.schedule ? { schedule: mission.schedule } : {};
  let reported = false;

  const session = {
    playerId: null,
    sink: (msg) => {
      if (!table) return;
      handlers.onMessage(msg);
      report();
    },
  };

  function report() {
    const game = table && table.game;
    if (reported || !game || !game.isOver || !session.playerId) return;
    reported = true;
    const summary = summarize(game, session.playerId);
    handlers.onMessage({
      type: "campaign_result",
      mission: mission.id,
      ...evaluate(mission, summary),
      score: summary.score,
      margin: summary.margin,
      won: summary.won,
    });
  }

  setTimeout(() => {
    if (table) handlers.onOpen();
  }, 0);

  return {
    /** Per i test: il tavolo vero, per far muovere i bot anche al posto di chi gioca. */
    get table() {
      return table;
    },
    send(message) {
      if (!table || !message || typeof message !== "object") return;
      if (message.type === "join") {
        if (session.playerId) return;
        handleClientMessage(table, session, message, session.sink);
        if (!session.playerId) return;
        for (const [name, level] of mission.opponents) {
          table.addBot(session.playerId, level);
          const seat = table.seats[table.seats.length - 1];
          seat.name = table._uniqueName(name, seat.id);
        }
        table.start(session.playerId);
        table.broadcast();
        table.pump();
        return;
      }
      if (NOT_IN_A_MISSION.has(message.type)) return;
      handleClientMessage(table, session, message, session.sink);
    },
    close() {
      table = null;
    },
  };
}

/* ------------------------------------------------------------- per web/app.js */

// app.js e' uno script classico: trova la campagna qui, come trova il trasporto
// in window.TRANS_TRANSPORT. Nei test (Node) window non c'e'.
if (typeof window !== "undefined") {
  window.TRANS_CAMPAIGN = {
    CHAPTERS, MISSIONS, REWARDS, CARDS, STAR_TOTAL,
    emptyProgress, completeProgress, parseProgress, missionStars, totalStars, missionsDone, chapterDone, chapterOpen,
    missionOpen, rewardUnlocked, unlockedRewards, nextMission, recordResult, equippable, cleanEquipped,
  };
}
