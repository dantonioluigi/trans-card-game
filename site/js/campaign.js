/* La campagna: missioni da giocare da soli, sul dispositivo, contro bot con un nome.
 *
 * Cinque capitoli da sei missioni, come il diario di bordo di The Crew: ogni
 * capitolo porta una cosa nuova (le basi, i round speciali, i compiti sulle
 * carte, le carte speciali e i modificatori, i rompicapo). Ogni missione ha un
 * obiettivo (una stella) e due obiettivi bonus (altre due stelle, che valgono
 * solo se l'obiettivo riesce nella stessa partita). Un capitolo si apre finendo
 * tutte le missioni di quello prima; capitoli e stelle sbloccano i premi: titoli
 * e tavoli, che vedono anche gli altri giocatori (looks.js), e stili delle carte,
 * solo per te.
 *
 * Le percentuali nei commenti vengono da site/tools/campaign-sim.mjs: un bot
 * gioca al posto tuo, "bravo" e' il bot esperto che gioca anche per l'obiettivo,
 * "principiante" il bot facile.
 *
 * Qui stanno solo dati e funzioni pure, piu' il tavolo della missione
 * (campaignTable, costruito come localTable): dove salvare i progressi lo decide
 * chi le usa (web/app.js, nella memoria del dispositivo). I testi sono coppie
 * [italiano, inglese], come in web/i18n.js.
 */

import { RoundKind, buildDeck, deal, sortHand } from "./engine.js";
import { FELTS, TITLES } from "./looks.js";
import { seededRandom } from "./rng.js";
import { Table, handleClientMessage, newRoomCode } from "./room.js";
import { TASKS } from "./tasks.js";

const N = RoundKind.NORMAL;
const B = RoundKind.BLIND;
const M = RoundKind.MISERE;
const X = RoundKind.NO_TRUMP;

/* -------------------------------------------------- come si legge una partita */

/**
 * Quello che serve per giudicare una missione, dal punto di vista di chi gioca:
 * i round (con chi distribuiva), le prese di tutta la partita e la classifica.
 */
export function summarize(game, playerId) {
  const me = game.indexOf(playerId);
  const n = game.players.length;
  const rounds = game.results.map((result, index) => {
    const row = result.rows[me];
    return {
      index,
      kind: result.kind,
      cards: game.schedule[result.roundNumber - 1].cards,
      bid: row.bid,
      tricks: row.tricks,
      delta: row.delta,
      // Il tavolo della campagna non sceglie il mazziere: parte il posto 0 e gira.
      dealer: index % n === me,
    };
  });
  const score = game.players[me].score;
  const others = game.players.filter((_, i) => i !== me).map((p) => p.score);
  const best = Math.max(...others);
  return {
    me,
    rounds,
    history: game.history,
    score,
    margin: score - best,
    // Vincere vuol dire arrivare primo da solo; "primo" vale anche a pari merito.
    won: score > best,
    first: score >= best,
    rank: 1 + others.filter((s) => s > score).length,
  };
}

const hit = (r) => r.kind !== M && r.bid === r.tricks;
const bidding = (s) => s.rounds.filter((r) => r.kind !== M);
const hits = (s, kind = null) => s.rounds.filter((r) => hit(r) && (kind === null || r.kind === kind)).length;
const allHits = (s) => hits(s) === bidding(s).length;
const zeroHits = (s) => s.rounds.filter((r) => hit(r) && r.bid === 0).length;
const bigHits = (s, min) => s.rounds.filter((r) => hit(r) && r.bid >= min).length;
const misereTricks = (s) => s.rounds.filter((r) => r.kind === M).reduce((n, r) => n + r.tricks, 0);
const sweeps = (s) => s.rounds.filter((r) => r.kind === M && r.tricks === r.cards).length;
/** Chi distribuisce dichiara per ultimo, e per lui vale l'impiccato. */
const dealerHits = (s) => s.rounds.filter((r) => r.dealer && hit(r)).length;

/** La serie piu' lunga di dichiarazioni centrate (o sbagliate) di fila. */
function longestRun(s, wanted) {
  let run = 0;
  let longest = 0;
  for (const r of bidding(s)) {
    run = hit(r) === wanted ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

const tricksOf = (s, round) => s.history.filter((t) => t.round === round);
/** Le prese vinte che contengono la carta (per esempio la Donna di picche). */
const tookCard = (s, card) => s.history.filter((t) => t.winner === s.me && t.plays.some((p) => p.card === card)).length;
/** I round in cui hai vinto la presa che contiene la carta. */
const roundsTook = (s, card) => s.rounds.filter((r) => TASKS.take(card)(tricksOf(s, r.index), s.me)).length;
/** I round in cui hai vinto la prima e l'ultima presa. */
const firstLast = (s) => s.rounds.filter((r) => TASKS.firstAndLast(r.index)(s.history, s.me));
const lastTricks = (s) => s.rounds.filter((r) => {
  const tricks = tricksOf(s, r.index);
  return tricks.length > 0 && tricks[tricks.length - 1].winner === s.me;
}).length;
/** Di chi e' la presa che contiene la carta: indice al tavolo, -1 se non e' uscita. */
function takerOf(s, card) {
  const trick = s.history.find((t) => t.plays.some((p) => p.card === card));
  return trick ? trick.winner : -1;
}

const WIN = { text: ["Vinci la partita", "Win the game"], test: (s) => s.won };
// Nel primo capitolo basta arrivare primi, anche a pari merito.
const FIRST = { text: ["Arriva primo (vale anche il pari merito)", "Finish first (a tie counts)"], test: (s) => s.first };
const atLeast = (points, text) => ({ text, test: (s) => s.score >= points });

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
      "Il torneo provinciale: mani al buio, senza briscola e A PERDERE, contro gente che conta le carte.",
      "The provincial tournament: blind hands, no trumps and MISÈRE rounds, against people who count cards.",
    ],
  },
  {
    id: "compiti",
    title: ["I compiti", "The tasks"],
    story: [
      "Al circolo è arrivata una moda nuova: a ogni partita un compito, una carta da prendere o da lasciare. La carta del compito ti arriva sempre in mano.",
      "A new fashion has reached the club: every game comes with a task, a card to take or to leave. The task card is always dealt to you.",
    ],
  },
  {
    id: "matto",
    title: ["Il tavolo matto", "The mad table"],
    story: [
      "Nella saletta in fondo si gioca con il Jolly, la Fuga e il Matto, e le regole cambiano a ogni mano.",
      "In the back room they play with the Joker, the Escape and the Fool, and the rules change every hand.",
    ],
  },
  {
    id: "maestri",
    title: ["I maestri", "The masters"],
    story: [
      "Il tavolo dei maestri: si gioca su invito, con mani preparate come problemi di scacchi. A chi perde nessuno stringe la mano.",
      "The masters' table: by invitation only, with hands prepared like chess problems. Nobody shakes the loser's hand.",
    ],
  },
];

/* ------------------------------------------------------------------- missioni */

const CLUB = [["Nonna Pina", "facile"], ["Zio Tonino", "facile"]];
const PAIR = [["Carmela", "normale"], ["Gino", "normale"]];
const TOURNAMENT = [["Il Ragioniere", "normale"], ["La Professoressa", "normale"], ["Il Conte", "normale"]];
const TOURNAMENT_BEST = TOURNAMENT.map(([name]) => [name, "esperto"]);
const MASTERS = [["La Sfinge", "esperto"], ["Il Maestro", "esperto"], ["Donna Clelia", "esperto"],
  ["Il Notaio", "esperto"], ["Il Conte", "esperto"]];
const repeat = (count, spec) => Array.from({ length: count }, () => spec);

/*
 * Oltre a titolo, storia, avversari, round, obiettivo e stelle, una missione puo' avere:
 * - mine: carte che ti arrivano sempre in mano (il compito, la carta speciale);
 * - marked: carte del compito, evidenziate in mano e sul tavolo;
 * - specials, modifiers: carte speciali nel mazzo e un modificatore (o null) per round;
 * - puzzle: { seed } mani preparate. Stesso seme, stesse carte e stesse risposte
 *   dei bot a ogni tentativo: il rompicapo si impara riprovando. I semi li ha
 *   scelti site/tools/campaign-puzzles.mjs, che li risolve mossa per mossa.
 *
 * Gli id delle dodici missioni della prima campagna non cambiano: i progressi
 * salvati restano (anche quando la missione ha cambiato capitolo).
 */
export const MISSIONS = [
  /* --- capitolo 1: il circolo. Le basi, con meno fortuna possibile --- */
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
    // bravo 91% (stelle 57 e 22), principiante 78%
    goal: { text: ["Centra almeno una dichiarazione", "Make at least one declaration"], test: (s) => hits(s) >= 1 },
    stars: [FIRST, { text: ["Centra tutte le dichiarazioni", "Make every declaration"], test: allHits }],
  },
  {
    id: "impiccato",
    chapter: "circolo",
    title: ["L'impiccato", "The hook"],
    story: [
      "Chi distribuisce dichiara per ultimo, e la somma delle dichiarazioni non può fare il numero delle carte: è l'impiccato. Al circolo lo temono tutti.",
      "The dealer declares last, and the declarations can't add up to the number of cards: that's the hook. Everyone at the club fears it.",
    ],
    opponents: CLUB,
    schedule: repeat(6, [5, N]),
    // bravo 69% (18, 52), principiante 49%
    goal: {
      text: ["Centra una dichiarazione quando distribuisci tu (dichiari per ultimo)", "Make a declaration when you deal (you declare last)"],
      test: (s) => dealerHits(s) >= 1,
    },
    stars: [
      { text: ["Centrale tutte e due le volte che distribuisci", "Make it both times you deal"], test: (s) => dealerHits(s) >= 2 },
      FIRST,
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
    opponents: [["Nonna Pina", "facile"], ["Gino", "normale"]],
    schedule: [[5, N], [4, N], [3, N], [2, N], [1, N]],
    // bravo 59% (25, 20), principiante 16%
    goal: { text: ["Centra almeno 2 dichiarazioni da zero", "Make at least 2 zero declarations"], test: (s) => zeroHits(s) >= 2 },
    stars: [FIRST, { text: ["Centra 3 dichiarazioni da zero", "Make 3 zero declarations"], test: (s) => zeroHits(s) >= 3 }],
  },
  {
    id: "dichiara-forte",
    chapter: "circolo",
    title: ["Dichiara forte", "Bid big"],
    story: [
      "Carmela e Gino dicono che al circolo si dichiara troppo poco. Punta in alto e centra.",
      "Carmela and Gino say people at the club bid too low. Aim high and make it.",
    ],
    opponents: PAIR,
    schedule: repeat(4, [7, N]),
    // bravo 44% (11, 26), principiante 32%
    goal: {
      text: ["Centra una dichiarazione da almeno 3 prese", "Make a declaration of at least 3 tricks"],
      test: (s) => bigHits(s, 3) >= 1,
    },
    stars: [{ text: ["Fallo due volte", "Do it twice"], test: (s) => bigHits(s, 3) >= 2 }, FIRST],
  },
  {
    id: "senza-sbagliare",
    chapter: "circolo",
    title: ["Senza sbagliare", "No slip-ups"],
    story: [
      "Da sette carte a una. Nonna Pina dice che chi centra tre volte di fila ha la mano calda.",
      "From seven cards down to one. Granny Pina says whoever makes three in a row has a hot hand.",
    ],
    opponents: CLUB,
    schedule: [[7, N], [6, N], [5, N], [4, N], [3, N], [2, N], [1, N]],
    // bravo 33% (12, 28), principiante 14%
    goal: { text: ["Centra 3 dichiarazioni di fila", "Make 3 declarations in a row"], test: (s) => longestRun(s, true) >= 3 },
    stars: [{ text: ["Centrane 4 di fila", "Make 4 in a row"], test: (s) => longestRun(s, true) >= 4 }, FIRST],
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
    // bravo 56% (33, 36), principiante 15%
    goal: { text: ["Arriva tra i primi due (vale anche il pari merito)", "Finish in the top two (a tie counts)"], test: (s) => s.rank <= 2 },
    stars: [FIRST, { text: ["Centra almeno 6 dichiarazioni", "Make at least 6 declarations"], test: (s) => hits(s) >= 6 }],
  },

  /* --- capitolo 2: il torneo. I round speciali --- */
  {
    id: "al-buio",
    chapter: "torneo",
    title: ["Al buio", "In the dark"],
    story: [
      "Tre mani da dichiarare senza guardare le carte. Qui conta il coraggio, non la memoria.",
      "Three hands to declare without looking at your cards. Courage counts here, not memory.",
    ],
    opponents: PAIR,
    schedule: repeat(3, [7, B]),
    // Una missione a fortuna: stelle piu' facili. Bravo 65% (24, 32), principiante 57%.
    goal: { text: ["Centra almeno una dichiarazione al buio", "Make at least one blind declaration"], test: (s) => hits(s, B) >= 1 },
    stars: [
      { text: ["Centrane almeno due", "Make at least two"], test: (s) => hits(s, B) >= 2 },
      atLeast(30, ["Chiudi con almeno 30 punti", "Finish with at least 30 points"]),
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
    schedule: repeat(3, [7, X]),
    // bravo 46% (23, 10), principiante 16%
    goal: { text: ["Centra almeno 2 dichiarazioni", "Make at least 2 declarations"], test: (s) => hits(s, X) >= 2 },
    stars: [WIN, { text: ["Centrale tutte e tre", "Make all three"], test: (s) => hits(s, X) === 3 }],
  },
  {
    id: "mani-pulite",
    chapter: "torneo",
    title: ["Mani pulite", "Clean hands"],
    story: [
      "Tre round A PERDERE di fila contro gente che sa scaricare le prese. Restane fuori.",
      "Three MISÈRE rounds in a row against people who know how to dump tricks. Stay out of it.",
    ],
    opponents: TOURNAMENT,
    schedule: repeat(3, [7, M]),
    // bravo 44% (12, 23), principiante 12%
    goal: { text: ["Prendi al massimo 4 prese in tutto", "Take at most 4 tricks in total"], test: (s) => misereTricks(s) <= 4 },
    stars: [{ text: ["Prendine al massimo 2", "Take at most 2"], test: (s) => misereTricks(s) <= 2 }, WIN],
  },
  {
    id: "notte-fonda",
    chapter: "torneo",
    title: ["Notte fonda", "Dead of night"],
    story: [
      "Cinque mani al buio contro i tre del torneo. Dichiara senza vedere e non tremare.",
      "Five blind hands against the tournament three. Declare without looking and don't flinch.",
    ],
    opponents: TOURNAMENT,
    schedule: repeat(5, [7, B]),
    // bravo 55% (19, 19), principiante 39%
    goal: { text: ["Centra almeno 2 dichiarazioni al buio", "Make at least 2 blind declarations"], test: (s) => hits(s, B) >= 2 },
    stars: [{ text: ["Centrane almeno tre", "Make at least three"], test: (s) => hits(s, B) >= 3 }, WIN],
  },
  {
    id: "cappotto",
    chapter: "torneo",
    title: ["Cappotto", "Clean sweep"],
    story: [
      "Cinque round A PERDERE da tre carte. Chi prende tutte le prese ribalta il round: +35. Due maestri sono venuti a guardare, e dicono che è impossibile.",
      "Five MISÈRE rounds of three cards. Whoever takes every trick turns the round around: +35. Two masters came to watch, and they say it can't be done.",
    ],
    opponents: MASTERS.slice(0, 2),
    // Con sette carte il cappotto riesce una volta su cento: con tre, molto di piu'.
    schedule: repeat(5, [3, M]),
    // bravo 57% (14, 41), principiante 42%
    goal: {
      text: ["Prendi tutte le prese di un round almeno una volta (+35)", "Take every trick of a round at least once (+35)"],
      test: (s) => sweeps(s) >= 1,
    },
    stars: [{ text: ["Fallo due volte", "Do it twice"], test: (s) => sweeps(s) >= 2 }, WIN],
  },
  {
    id: "finale-torneo",
    chapter: "torneo",
    title: ["La finale", "The final"],
    story: [
      "La finale del torneo: una partita veloce contro tre esperti.",
      "The tournament final: a quick game against three experts.",
    ],
    opponents: TOURNAMENT_BEST,
    mode: "fast",
    // bravo 33% (24, 16), principiante 5%
    goal: WIN,
    stars: [
      { text: ["Centra almeno 6 dichiarazioni", "Make at least 6 declarations"], test: (s) => hits(s) >= 6 },
      { text: ["Non sbagliare mai due dichiarazioni di fila", "Never miss two declarations in a row"], test: (s) => longestRun(s, false) <= 1 },
    ],
  },

  /* --- capitolo 3: i compiti. La carta del compito ti arriva sempre in mano --- */
  {
    id: "asso-manica",
    chapter: "compiti",
    title: ["L'asso nella manica", "Ace up your sleeve"],
    story: [
      "Il primo compito: l'Asso di picche è tuo in ogni mano. Fallo valere, prendi la presa in cui lo giochi.",
      "Your first task: the ace of spades is yours in every hand. Make it count: win the trick you play it in.",
    ],
    opponents: PAIR,
    schedule: repeat(3, [5, N]),
    mine: ["AS"],
    marked: ["AS"],
    // bravo 71% (28, 16), principiante 58%
    goal: {
      text: ["Prendi la presa con il tuo Asso di picche in almeno 2 round", "Win the trick with your ace of spades in at least 2 rounds"],
      test: (s) => roundsTook(s, "AS") >= 2,
    },
    stars: [
      { text: ["In tutti e 3 i round", "In all 3 rounds"], test: (s) => roundsTook(s, "AS") === 3 },
      { text: ["Centra almeno 2 dichiarazioni", "Make at least 2 declarations"], test: (s) => hits(s) >= 2 },
    ],
  },
  {
    id: "donna-nera",
    chapter: "compiti",
    title: ["La donna nera", "The black queen"],
    story: [
      "Ora la Donna di picche è tua, e porta sfortuna: liberatene senza prendere la presa in cui cade.",
      "Now the queen of spades is yours, and she's bad luck: get rid of her without winning the trick she falls in.",
    ],
    opponents: PAIR,
    schedule: repeat(3, [6, N]),
    mine: ["QS"],
    marked: ["QS"],
    // bravo 66% (25, 20), principiante 26%. Chi ignora il compito: 19%.
    goal: {
      text: ["Non prendere mai la presa con la Donna di picche", "Never win the trick with the queen of spades"],
      test: (s) => tookCard(s, "QS") === 0,
    },
    stars: [{ text: ["Centra almeno 2 dichiarazioni", "Make at least 2 declarations"], test: (s) => hits(s) >= 2 }, WIN],
  },
  {
    id: "prima-e-ultima",
    chapter: "compiti",
    title: ["Prima e ultima", "First and last"],
    story: [
      "Carmela ha una teoria: contano solo la prima e l'ultima presa. Vincile tutte e due nella stessa mano.",
      "Carmela has a theory: only the first and the last trick matter. Win both in the same hand.",
    ],
    opponents: PAIR,
    schedule: repeat(3, [5, N]),
    // bravo 50% (23, 17), principiante 23%
    goal: {
      text: ["Vinci la prima e l'ultima presa di uno stesso round", "Win the first and the last trick of the same round"],
      test: (s) => firstLast(s).length >= 1,
    },
    stars: [
      {
        text: ["…e in quel round centra la dichiarazione", "…and make your declaration in that round"],
        test: (s) => firstLast(s).some(hit),
      },
      WIN,
    ],
  },
  {
    id: "due-compiti",
    chapter: "compiti",
    title: ["Due compiti", "Two tasks"],
    story: [
      "Asso e Donna di picche, tutti e due tuoi: uno da far valere, l'altra da far sparire.",
      "Ace and queen of spades, both yours: one to make count, the other to make disappear.",
    ],
    opponents: PAIR,
    schedule: repeat(3, [6, N]),
    mine: ["AS", "QS"],
    marked: ["AS", "QS"],
    // bravo 43% (16, 12), principiante 9%
    goal: {
      text: ["Prendi la presa con l'Asso in almeno 2 round, e mai quella con la Donna", "Win the ace's trick in at least 2 rounds, and never the queen's"],
      test: (s) => roundsTook(s, "AS") >= 2 && tookCard(s, "QS") === 0,
    },
    stars: [
      { text: ["Quella con l'Asso in tutti e 3 i round", "The ace's trick in all 3 rounds"], test: (s) => roundsTook(s, "AS") === 3 },
      { text: ["Centra almeno 2 dichiarazioni", "Make at least 2 declarations"], test: (s) => hits(s) >= 2 },
    ],
  },
  {
    id: "ultima-parola",
    chapter: "compiti",
    title: ["L'ultima parola", "The last word"],
    story: [
      "Gino vuole sempre avere l'ultima parola. Tu vuoi l'ultima presa.",
      "Gino always wants the last word. You want the last trick.",
    ],
    opponents: PAIR,
    schedule: repeat(4, [5, N]),
    // bravo 38% (17, 9), principiante 19%
    goal: { text: ["Vinci l'ultima presa in almeno 3 round", "Win the last trick in at least 3 rounds"], test: (s) => lastTricks(s) >= 3 },
    stars: [
      { text: ["Centra almeno 2 dichiarazioni", "Make at least 2 declarations"], test: (s) => hits(s) >= 2 },
      { text: ["Vinci l'ultima presa in tutti e 4 i round", "Win the last trick in all 4 rounds"], test: (s) => lastTricks(s) === 4 },
    ],
  },
  {
    id: "serata-compiti",
    chapter: "compiti",
    title: ["La serata dei compiti", "Task night"],
    story: [
      "Una partita veloce con i tre del torneo, e la Donna di picche sempre in mano a te.",
      "A quick game with the tournament three, and the queen of spades always in your hand.",
    ],
    opponents: TOURNAMENT,
    mode: "fast",
    mine: ["QS"],
    marked: ["QS"],
    // bravo 60% (23, 10), principiante 20%
    goal: {
      text: ["Prendi la presa con la Donna di picche al massimo una volta", "Win the queen of spades' trick at most once"],
      test: (s) => tookCard(s, "QS") <= 1,
    },
    stars: [{ text: ["Non prenderla mai", "Never win it"], test: (s) => tookCard(s, "QS") === 0 }, WIN],
  },

  /* --- capitolo 4: il tavolo matto. Carte speciali e modificatori --- */
  {
    id: "il-jolly",
    chapter: "matto",
    title: ["Il Jolly", "The Joker"],
    story: [
      "Nella saletta in fondo il Jolly prende tutto. Stasera ce l'hai tu, in ogni mano.",
      "In the back room the Joker takes everything. Tonight it's yours, every hand.",
    ],
    opponents: TOURNAMENT,
    schedule: repeat(4, [5, N]),
    specials: { J: 1 },
    mine: ["*J1"],
    // bravo 63% (27, 40), principiante 44%
    goal: { text: ["Centra almeno 2 dichiarazioni", "Make at least 2 declarations"], test: (s) => hits(s) >= 2 },
    stars: [{ text: ["Centrane almeno 3", "Make at least 3"], test: (s) => hits(s) >= 3 }, WIN],
  },
  {
    id: "la-fuga",
    chapter: "matto",
    title: ["La Fuga", "The Escape"],
    story: [
      "La Fuga non prende mai: è la tua via d'uscita. Usala al momento giusto.",
      "The Escape never takes a trick: it's your way out. Use it at the right moment.",
    ],
    opponents: PAIR,
    schedule: repeat(3, [6, N]),
    specials: { F: 1 },
    mine: ["*F1"],
    // bravo 55% (15, 34), principiante 12%
    goal: { text: ["Centra almeno 2 dichiarazioni", "Make at least 2 declarations"], test: (s) => hits(s) >= 2 },
    stars: [{ text: ["Centrale tutte e 3", "Make all 3"], test: allHits }, WIN],
  },
  {
    id: "il-matto",
    chapter: "matto",
    title: ["Il Matto", "The Fool"],
    story: [
      "Il Matto vale come Jolly o come Fuga: decidi tu, quando lo giochi. È tuo in ogni mano.",
      "The Fool counts as a Joker or an Escape: you decide when you play it. It's yours every hand.",
    ],
    opponents: PAIR,
    schedule: repeat(4, [6, N]),
    specials: { M: 1 },
    mine: ["*M1"],
    // bravo 52% (16, 39), principiante 25%
    goal: { text: ["Centra almeno 2 dichiarazioni", "Make at least 2 declarations"], test: (s) => hits(s) >= 2 },
    stars: [{ text: ["Centrane almeno 3", "Make at least 3"], test: (s) => hits(s) >= 3 }, WIN],
  },
  {
    id: "doppia-posta",
    chapter: "matto",
    title: ["Doppia posta", "Double stakes"],
    story: [
      "Quattro mani in cui chi centra prende il doppio. Il Ragioniere ha già fatto i conti.",
      "Four hands where whoever makes it scores double. The Accountant has already done the maths.",
    ],
    opponents: TOURNAMENT,
    schedule: repeat(4, [5, N]),
    modifiers: repeat(4, "double"),
    // bravo 71% (32, 23), principiante 29%
    goal: { text: ["Centra almeno 2 dichiarazioni", "Make at least 2 declarations"], test: (s) => hits(s) >= 2 },
    stars: [atLeast(80, ["Chiudi con almeno 80 punti", "Finish with at least 80 points"]), WIN],
  },
  {
    id: "carnevale",
    chapter: "matto",
    title: ["Carnevale", "Carnival"],
    story: [
      "Jolly, Fuga e Matto nel mazzo, e a ogni mano una regola diversa: è carnevale anche al circolo.",
      "Joker, Escape and Fool in the deck, and a different rule every hand: it's carnival at the club too.",
    ],
    opponents: TOURNAMENT,
    schedule: [[6, N], [5, N], [4, N], [3, N]],
    specials: { J: 1, F: 1, M: 1 },
    modifiers: ["trump_S", "hidden_bids", "first_last", "no_hook"],
    // bravo 69% (37, 24), principiante 37%
    goal: { text: ["Centra almeno 2 dichiarazioni", "Make at least 2 declarations"], test: (s) => hits(s) >= 2 },
    stars: [{ text: ["Centrane almeno 3", "Make at least 3"], test: (s) => hits(s) >= 3 }, WIN],
  },
  {
    id: "tavolo-matto",
    chapter: "matto",
    title: ["Il tavolo matto", "The mad table"],
    story: [
      "Una partita veloce contro i tre del torneo al loro meglio: carte speciali, e una regola nuova quasi a ogni mano.",
      "A quick game against the tournament three at their best: special cards, and a new rule almost every hand.",
    ],
    opponents: TOURNAMENT_BEST,
    mode: "fast",
    specials: { J: 1, F: 1, M: 1 },
    modifiers: ["double", "trump_S", null, "hidden_bids", "first_last", "trump_D", null, "no_hook", "double", null],
    // bravo 25% (18, 8), principiante 4%
    goal: WIN,
    stars: [
      { text: ["Centra almeno 6 dichiarazioni", "Make at least 6 declarations"], test: (s) => hits(s) >= 6 },
      { text: ["Non sbagliare mai due dichiarazioni di fila", "Never miss two declarations in a row"], test: (s) => longestRun(s, false) <= 1 },
    ],
  },

  /* --- capitolo 5: i maestri. Quattro rompicapo e due partite vere --- */
  {
    id: "problema-notaio",
    chapter: "maestri",
    title: ["Il problema del Notaio", "The Notary's problem"],
    story: [
      "Il Notaio ha preparato le carte come un problema di scacchi: a ogni tentativo le stesse mani e le stesse risposte. Trova la strada.",
      "The Notary has prepared the cards like a chess problem: every attempt has the same hands and the same replies. Find the way.",
    ],
    opponents: [["Il Notaio", "esperto"], ["La Sfinge", "esperto"]],
    schedule: [[5, N], [4, N], [3, N]],
    // Per caso meno di una volta su cento; il bravo centra tutto al primo colpo il 62%
    // delle volte. Con tutte centrate si fanno da 45 a 65 punti.
    puzzle: { seed: 1449583508 },
    goal: { text: ["Centra tutte e 3 le dichiarazioni", "Make all 3 declarations"], test: allHits },
    stars: [
      atLeast(55, ["Chiudi con almeno 55 punti", "Finish with at least 55 points"]),
      atLeast(65, ["Chiudi con 65 punti, il massimo", "Finish with 65 points, the maximum"]),
    ],
  },
  {
    id: "doppio-gioco",
    chapter: "maestri",
    title: ["Il doppio gioco del Conte", "The Count's double game"],
    story: [
      "Il Conte alterna: una mano da centrare, una A PERDERE e un'altra da centrare. Le carte sono sempre quelle: impara il suo gioco.",
      "The Count switches: a hand to make, a MISÈRE hand and another to make. The cards are always the same: learn his game.",
    ],
    opponents: [["Il Conte", "esperto"], ["La Sfinge", "esperto"]],
    schedule: [[5, N], [5, M], [5, N]],
    // Per caso una volta su mille; il bravo ci riesce al primo colpo, ma con 40 punti
    // o meno. Riuscendo si fanno da 30 a 55 punti.
    puzzle: { seed: 884169205 },
    goal: {
      text: ["Centra il 1° e il 3° round, e nel 2° non prendere prese", "Make rounds 1 and 3, and take no tricks in round 2"],
      test: (s) => s.rounds.every((r) => (r.kind === M ? r.tricks === 0 : hit(r))),
    },
    stars: [
      atLeast(45, ["Chiudi con almeno 45 punti", "Finish with at least 45 points"]),
      atLeast(55, ["Chiudi con 55 punti, il massimo", "Finish with 55 points, the maximum"]),
    ],
  },
  {
    id: "compito-clelia",
    chapter: "maestri",
    title: ["Il compito di Donna Clelia", "Donna Clelia's task"],
    story: [
      "Donna Clelia ti dà un compito: prendi l'Asso di picche e lascia la Donna a qualcun altro. Una sola mano, sempre la stessa.",
      "Donna Clelia sets you a task: take the ace of spades and leave the queen to someone else. A single hand, always the same.",
    ],
    opponents: [["Donna Clelia", "esperto"], ["Il Maestro", "esperto"], ["Il Conte", "esperto"]],
    schedule: [[7, N]],
    marked: ["AS", "QS"],
    // Per caso il 2% delle volte; il bravo ci riesce al primo colpo, le stelle no.
    puzzle: { seed: 3252487970 },
    goal: {
      text: ["Prendi la presa con l'Asso di picche, non quella con la Donna, e centra la dichiarazione", "Win the ace of spades' trick but not the queen's, and make your declaration"],
      test: (s) => tookCard(s, "AS") >= 1 && tookCard(s, "QS") === 0 && allHits(s),
    },
    stars: [
      // Donna Clelia e' la prima avversaria: siede subito dopo chi gioca.
      { text: ["La Donna se la prende proprio Donna Clelia", "Donna Clelia herself takes the queen"], test: (s) => takerOf(s, "QS") === s.me + 1 },
      WIN,
    ],
  },
  {
    id: "scala-maestro",
    chapter: "maestri",
    title: ["La scala del Maestro", "The Master's ladder"],
    story: [
      "Una carta, poi due, tre e quattro: il Maestro ha preparato una scala, e ogni gradino va centrato.",
      "One card, then two, three and four: the Master has built a ladder, and every step must be made.",
    ],
    opponents: [["Il Maestro", "esperto"], ["Il Notaio", "esperto"], ["Donna Clelia", "esperto"]],
    schedule: [[1, N], [2, N], [3, N], [4, N]],
    // Per caso meno di due volte su cento; il bravo ci riesce al primo colpo, ma con
    // 55 punti. Riuscendo si fanno da 50 a 65 punti.
    puzzle: { seed: 232908989 },
    goal: { text: ["Centra tutte e 4 le dichiarazioni", "Make all 4 declarations"], test: allHits },
    stars: [
      atLeast(60, ["Chiudi con almeno 60 punti", "Finish with at least 60 points"]),
      atLeast(65, ["Chiudi con 65 punti, il massimo", "Finish with 65 points, the maximum"]),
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
    // bravo 56% (20, 12), principiante 11%
    goal: { text: ["Centra almeno 5 dichiarazioni", "Make at least 5 declarations"], test: (s) => hits(s) >= 5 },
    stars: [{ text: ["Centrane almeno 6", "Make at least 6"], test: (s) => hits(s) >= 6 }, WIN],
  },
  {
    id: "gran-finale",
    chapter: "maestri",
    title: ["Il gran finale", "The grand finale"],
    story: [
      "La partita lunga contro tre maestri. Vinci, e al circolo parleranno di te per anni.",
      "The long game against three masters. Win, and the club will talk about you for years.",
    ],
    opponents: MASTERS.slice(0, 3),
    mode: "long",
    // Con cinque maestri vinceva solo l'8% dei bravi. Con tre: bravo 22% (13, 12), principiante 0%.
    goal: WIN,
    stars: [
      { text: ["Centra almeno 12 dichiarazioni", "Make at least 12 declarations"], test: (s) => hits(s) >= 12 },
      { text: ["Vinci con almeno 20 punti di vantaggio", "Win by at least 20 points"], test: (s) => s.margin >= 20 },
    ],
  },
];

export const STAR_TOTAL = MISSIONS.length * 3;

/** Obiettivo e stelle di una partita finita. Le bonus contano solo se l'obiettivo riesce. */
export function evaluate(mission, summary) {
  const goal = !!mission.goal.test(summary);
  return { goal, stars: mission.stars.map((star) => goal && !!star.test(summary)) };
}

/**
 * Come sta andando una missione, per il riquadro degli obiettivi al tavolo: ogni
 * condizione giudicata sui round gia' finiti, come se la partita finisse li'.
 * Prima della fine del primo round non risulta riuscito niente ("centra tutte
 * le dichiarazioni" sarebbe vera a vuoto), e le prese del round in corso non
 * contano ancora. Qui le stelle non dipendono dall'obiettivo: a fine partita si'.
 */
export function missionProgress(mission, game, playerId) {
  const rounds = game.results.length;
  if (!rounds) return { rounds, goal: false, stars: mission.stars.map(() => false) };
  const summary = summarize(game, playerId);
  const done = { ...summary, history: summary.history.filter((t) => t.round < rounds) };
  return { rounds, goal: !!mission.goal.test(done), stars: mission.stars.map((star) => !!star.test(done)) };
}

/* ------------------------------------------------------- le carte della missione */

/**
 * Il mazzo controllato dei compiti: si distribuisce come sempre, poi ogni carta
 * di `mine` che non e' gia' in mano a chi gioca (posto 0, il primo a sedersi)
 * prende il posto di una sua carta a caso. Se la carta era in mano a un altro,
 * quello riceve in cambio la carta tolta; se non era uscita, la carta tolta
 * torna nel mazzo. Le carte di `mine` non si scambiano fra loro.
 */
export function controlledDeal(mine, random, deck) {
  return (n, cards) => {
    const hands = deal(n, cards, random, deck).map((hand) => [...hand]);
    for (const card of mine) {
      if (hands[0].includes(card)) continue;
      const free = hands[0].map((c, k) => (mine.includes(c) ? -1 : k)).filter((k) => k >= 0);
      if (!free.length) continue; // mano piu' piccola dei compiti: restano quelli gia' in mano
      const k = free[Math.floor(random() * free.length)];
      const from = hands.findIndex((hand) => hand.includes(card));
      const out = hands[0][k];
      hands[0][k] = card;
      if (from > 0) hands[from][hands[from].indexOf(card)] = out;
    }
    return hands.map(sortHand);
  };
}

/** Il seme dei bot nei rompicapo: diverso da quello delle carte, ma fisso anche lui. */
export const botSeed = (seed) => (seed ^ 0x5bd1e995) >>> 0;

/**
 * Le opzioni della partita (vanno a new Game) e il generatore dei bot, nuovi a
 * ogni tentativo: nei rompicapo si riparte sempre dalle stesse carte.
 */
export function missionSetup(mission) {
  const options = {};
  const random = mission.puzzle ? seededRandom(mission.puzzle.seed) : Math.random;
  if (mission.puzzle) options.random = random;
  if (mission.schedule) options.schedule = mission.schedule;
  if (mission.specials) options.specials = { ...mission.specials };
  if (mission.modifiers) options.modifiers = [...mission.modifiers];
  if (mission.mine) options.dealFn = controlledDeal(mission.mine, random, buildDeck(mission.specials || null));
  return { options, botRandom: mission.puzzle ? seededRandom(botSeed(mission.puzzle.seed)) : null };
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
  { id: "cards:quattro", kind: "cards", value: "quattro", unlock: { chapter: "compiti" } },
  { id: "cards:antiche", kind: "cards", value: "antiche", unlock: { chapter: "matto" } },
  { id: "title:maestro", kind: "title", value: "maestro", unlock: { chapter: "maestri" } },
  { id: "felt:oro", kind: "felt", value: "oro", unlock: { chapter: "maestri" } },
  // Re, regine e fanti disegnati: a due terzi delle stelle, prima di quelle d'oro.
  { id: "cards:figure", kind: "cards", value: "figure", unlock: { stars: 60 } },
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
 * La prima campagna (versione 1 dei progressi): tre capitoli da quattro missioni,
 * e gli stili delle carte a 9, 18 e 36 stelle. Chi aveva gia' sbloccato un premio
 * con quelle regole lo tiene (progress.kept), anche se ora il suo capitolo ha
 * missioni nuove.
 */
const V1_CHAPTERS = {
  circolo: ["prima-mano", "zero", "al-buio", "partita-circolo"],
  torneo: ["mani-pulite", "senza-briscola", "dichiara-forte", "finale-torneo"],
  maestri: ["notte-fonda", "cappotto", "risalita", "gran-finale"],
};
const V1_UNLOCK = {
  "title:circolo": { chapter: "circolo" },
  "felt:notte": { chapter: "circolo" },
  "title:campione": { chapter: "torneo" },
  "felt:bordeaux": { chapter: "torneo" },
  "title:maestro": { chapter: "maestri" },
  "felt:oro": { chapter: "maestri" },
  "cards:quattro": { stars: 9 },
  "cards:antiche": { stars: 18 },
  "cards:oro": { stars: 36 },
  "title:leggenda": { stars: 36 },
};

function keptFromV1(missions) {
  const done = (id) => missions[id]?.done === true;
  const stars = Object.values(V1_CHAPTERS).flat()
    .reduce((n, id) => n + (done(id) ? 1 + missions[id].stars.filter(Boolean).length : 0), 0);
  return Object.entries(V1_UNLOCK)
    .filter(([, rule]) => (rule.chapter ? V1_CHAPTERS[rule.chapter].every(done) : stars >= rule.stars))
    .map(([id]) => id);
}

/**
 * Lo stato salvato: per ogni missione se l'obiettivo e' riuscito, quali stelle
 * bonus sono state prese (restano tue anche se non le rifai), il punteggio
 * migliore e i tentativi. In `kept` i premi della prima campagna.
 */
export function emptyProgress() {
  return { v: 2, missions: {}, kept: [] };
}

/** Tutto fatto, tutte le stelle: per provare i premi senza giocare tutta la campagna. */
export function completeProgress() {
  return {
    v: 2,
    missions: Object.fromEntries(MISSIONS.map((m) => [
      m.id, { done: true, stars: m.stars.map(() => true), best: null, tries: 0 },
    ])),
    kept: [],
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
  if (data.v === 2) {
    const known = new Set(REWARDS.map((r) => r.id));
    out.kept = Array.isArray(data.kept) ? [...new Set(data.kept.filter((id) => known.has(id)))] : [];
  } else {
    out.kept = keptFromV1(out.missions);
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

/**
 * Il primo capitolo e' sempre aperto; gli altri quando e' finito quello prima.
 * Resta aperto anche un capitolo dove hai gia' vinto qualcosa: con la campagna
 * nuova alcune missioni gia' vinte sono finite in capitoli piu' avanti.
 */
export function chapterOpen(progress, chapterId) {
  const i = CHAPTERS.findIndex((c) => c.id === chapterId);
  if (i < 0) return false;
  return i === 0 || chapterDone(progress, CHAPTERS[i - 1].id)
    || MISSIONS.some((m) => m.chapter === chapterId && progress.missions[m.id]?.done);
}

export function missionOpen(progress, missionId) {
  const mission = MISSIONS.find((m) => m.id === missionId);
  return !!mission && chapterOpen(progress, mission.chapter);
}

export function rewardUnlocked(progress, reward) {
  if ((progress.kept || []).includes(reward.id)) return true;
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
    v: 2,
    missions: {
      ...progress.missions,
      [missionId]: {
        done: old.done || evaluation.goal,
        stars: mission.stars.map((_, i) => !!old.stars[i] || !!evaluation.stars[i]),
        best: Number.isFinite(score) ? Math.max(old.best ?? score, score) : old.best,
        tries: old.tries + 1,
      },
    },
    kept: [...(progress.kept || [])],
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
const NOT_IN_A_MISSION = new Set(["add_bot", "remove_player", "set_mode", "set_special", "start", "rematch", "new_game"]);

/** Il tavolo di una missione della campagna (vedi missionTable). */
export function campaignTable(handlers, missionId) {
  const mission = MISSIONS.find((m) => m.id === missionId);
  if (!mission) {
    setTimeout(() => handlers.onClose({ fatal: true, message: "missione sconosciuta" }), 0);
    return { send() {}, close() {} };
  }
  return missionTable(handlers, mission, missionSetup(mission));
}

/** Round per round, se e' andato bene: dichiarazione centrata, o A PERDERE nessuna presa (o tutte). */
export const roundMarks = (summary) =>
  summary.rounds.map((r) => (r.kind === M ? r.tricks === 0 || r.tricks === r.cards : hit(r)));

/**
 * Come localTable (room.js): un tavolo nella pagina, senza rete, per una missione
 * della campagna o per la sfida del giorno (daily.js), con le sue opzioni e il suo
 * generatore per i bot (setup, come da missionSetup). Al "join" siede chi gioca,
 * aggiunge gli avversari della missione e parte. Durante la partita, quando
 * cambia, manda "campaign_progress" (missionProgress: come stanno andando
 * obiettivo e stelle); a partita finita, dopo l'ultimo stato, "campaign_result"
 * con l'esito e com'e' andato ogni round.
 */
export function missionTable(handlers, mission, setup) {
  let table = new Table(newRoomCode());
  table.mode = mission.mode || "fast";
  table.gameOptions = setup.options;
  table.botRandom = setup.botRandom;
  let reported = false;
  let progressSent = "";

  const session = {
    playerId: null,
    sink: (msg) => {
      if (!table) return;
      handlers.onMessage(msg);
      progress();
      report();
    },
  };

  function progress() {
    const game = table && table.game;
    if (!game || !session.playerId) return;
    const now = missionProgress(mission, game, session.playerId);
    const key = JSON.stringify(now);
    if (key === progressSent) return;
    progressSent = key;
    handlers.onMessage({ type: "campaign_progress", mission: mission.id, ...now });
  }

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
      squares: roundMarks(summary),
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
