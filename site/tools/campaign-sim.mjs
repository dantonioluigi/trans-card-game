/* Taratura della campagna: ogni missione di site/js/campaign.js giocata da un bot
 * al posto tuo, a tre livelli.
 *
 *   node site/tools/campaign-sim.mjs [--only zero,cappotto] [--chapter compiti] [--runs 400]
 *
 *   principiante  il bot facile: dichiara e gioca a caso fra le mosse lecite;
 *   medio         il bot normale;
 *   bravo         il bot esperto.
 *
 * Medio e bravo giocano anche per l'obiettivo, con i suggerimenti di HINTS:
 * cercano gli zeri, dichiarano alto, si tengono la carta forte per l'ultima
 * presa, scaricano la Donna di picche. Senza suggerimento giocano come al tavolo.
 * Per ogni livello: partite con l'obiettivo, con ciascuna stella bonus (che vale
 * solo con l'obiettivo, come nel gioco) e punteggio mediano. Le partite sono 400
 * per missione (250 le veloci, 120 le lunghe), se --runs non dice altro.
 *
 * Regole di taratura: nessuna stella bonus sotto il 5-10% per il bravo; stelle
 * piu' facili dove conta la fortuna (al buio). Nei rompicapo il bravo conta al
 * primo tentativo: le stelle li' si prendono riprovando (campaign-puzzles.mjs).
 *
 * Limiti: misura i bot. Un giocatore vero ricorda le carte uscite, legge le
 * dichiarazioni degli altri e impara le mani preparate riprovando.
 */

import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { Game, Phase } from "../js/engine.js";
import * as bots from "../js/bots.js";
import { taskPlay } from "../js/aims.js";
import { MISSIONS, evaluate, missionSetup, summarize } from "../js/campaign.js";

export const LEVELS = ["facile", "normale", "esperto"];

/* ------------------------------------------------- giocare per l'obiettivo */

/** Quante prese stima il bot, come quando dichiara. */
function estimate(game, i, level) {
  const hand = game.players[i].hand;
  const inHand = new Set(hand);
  return bots.estimateTricks(hand, game.n, game.trump, game.deck.filter((c) => !inHand.has(c)), level === "esperto" ? 140 : 40);
}
function nearest(game, i, wanted) {
  return game.legalBids(i).reduce((a, b) => {
    const da = Math.abs(a - wanted);
    const db = Math.abs(b - wanted);
    return db < da || (db === da && b < a) ? b : a;
  });
}
/** Chi cerca gli zeri: zero appena la mano e' debole. */
const zeroBid = (limit) => (game, i, level) => {
  if (game.spec.blindBidding) return null;
  const e = estimate(game, i, level);
  return e <= limit && game.legalBids(i).includes(0) ? 0 : nearest(game, i, e);
};
/** Chi cerca le dichiarazioni alte: da `from` arrotonda in su, almeno a `target`. */
const bigBid = (from, target = 3) => (game, i, level) => {
  if (game.spec.blindBidding) return null;
  const e = estimate(game, i, level);
  return nearest(game, i, e >= from ? Math.max(target, Math.ceil(e)) : e);
};

/** Come gioca per l'obiettivo chi sa quello che fa (medio e bravo). */
export const HINTS = {
  zero: { bid: zeroBid(1.0) },
  "dichiara-forte": { bid: bigBid(2.3) },
  cappotto: { play: taskPlay({ moon: 2 }) },
  "asso-manica": { play: taskPlay({ take: ["AS"] }) },
  "donna-nera": { play: taskPlay({ avoid: ["QS"] }) },
  "prima-e-ultima": { play: taskPlay({ firstLast: true }) },
  "due-compiti": { play: taskPlay({ take: ["AS"], avoid: ["QS"] }) },
  "ultima-parola": { play: taskPlay({ lastTrick: true }) },
  "serata-compiti": { play: taskPlay({ avoid: ["QS"] }) },
  "compito-clelia": { play: taskPlay({ take: ["AS"], avoid: ["QS"] }) },
};

/* ----------------------------------------------------------------- partite */

/** Al posto 0 chi gioca (un bot del livello scelto), poi gli avversari della missione. */
export function players(mission, level) {
  return [
    { id: "me", name: "Io", isBot: true, botLevel: level },
    ...mission.opponents.map(([name, botLevel], k) => ({ id: "b" + k, name, isBot: true, botLevel })),
  ];
}

/** Una partita della missione, come al suo tavolo: stesse opzioni, bot fissi nei rompicapo. */
export function playOnce(mission, level) {
  const { options, botRandom } = missionSetup(mission);
  const game = new Game(players(mission, level), { mode: mission.mode || "fast", ...options });
  const hint = level === "facile" ? null : HINTS[mission.id] || null;
  let guard = 0;
  while (!game.isOver) {
    if (++guard > 20000) throw new Error(`partita infinita: ${mission.id}`);
    if (game.phase === Phase.ROUND_OVER) {
      game.advanceRound();
      continue;
    }
    const i = game.currentActor();
    if (i === 0 && hint) {
      if (game.phase === Phase.BIDDING && hint.bid) {
        const bid = hint.bid(game, 0, level);
        if (bid !== null && game.legalBids(0).includes(bid)) {
          game.placeBid("me", bid);
          continue;
        }
      }
      if (game.phase === Phase.PLAYING && hint.play) {
        const mv = hint.play(game, 0, level);
        if (mv) {
          game.playCard("me", mv.card, mv.as || null);
          continue;
        }
      }
    }
    bots.act(game, i, i > 0 && botRandom ? botRandom : Math.random);
  }
  const summary = summarize(game, "me");
  return { ...evaluate(mission, summary), score: summary.score };
}

/** Conta `runs` partite: obiettivi, stelle e punteggi. */
export function measure(mission, level, runs) {
  const out = { runs, goal: 0, stars: mission.stars.map(() => 0), scores: [] };
  for (let k = 0; k < runs; k++) {
    const r = playOnce(mission, level);
    out.goal += r.goal;
    r.stars.forEach((s, j) => { out.stars[j] += s; });
    out.scores.push(r.score);
  }
  return out;
}

const defaultRuns = (mission) => (mission.mode === "long" ? 120 : mission.mode === "fast" ? 250 : 400);

/* ----------------------------------------------------------------- comando */

async function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : null;
  };
  const only = opt("only") ? opt("only").split(",") : null;
  const chapter = opt("chapter");
  const runs = opt("runs") ? parseInt(opt("runs"), 10) : null;
  const missions = MISSIONS.filter((m) => (!only || only.includes(m.id)) && (!chapter || m.chapter === chapter));
  if (!missions.length) throw new Error("nessuna missione con questi filtri");

  // A blocchi di 50 partite, su tutti i processori.
  const BLOCK = 50;
  const jobs = [];
  for (const m of missions) {
    const total = runs || defaultRuns(m);
    for (const level of LEVELS) {
      for (let from = 0; from < total; from += BLOCK) jobs.push({ id: m.id, level, runs: Math.min(BLOCK, total - from) });
    }
  }
  const totals = {};
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), jobs.length) }, () => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { worker: true } });
    const feed = () => {
      if (next >= jobs.length) {
        worker.terminate();
        resolve();
        return;
      }
      worker.postMessage(jobs[next++]);
    };
    worker.on("message", ({ job, acc }) => {
      const key = `${job.id}/${job.level}`;
      const t = totals[key];
      totals[key] = !t ? acc : {
        runs: t.runs + acc.runs, goal: t.goal + acc.goal,
        stars: t.stars.map((s, j) => s + acc.stars[j]), scores: [...t.scores, ...acc.scores],
      };
      feed();
    });
    worker.on("error", reject);
    feed();
  })));

  const pct = (x, n) => (Math.round((1000 * x) / n) / 10).toFixed(1).padStart(5);
  console.log("missione            principiante                medio                       bravo");
  console.log("                    obiettivo [stelle] mediana  (stesso)                    (stesso)");
  for (const m of missions) {
    const cells = LEVELS.map((level) => {
      const t = totals[`${m.id}/${level}`];
      const scores = [...t.scores].sort((a, b) => a - b);
      return `${pct(t.goal, t.runs)} [${t.stars.map((s) => pct(s, t.runs)).join(" ")}] ${String(scores[Math.floor(scores.length / 2)]).padStart(4)}`;
    });
    console.log(`${m.id.padEnd(18)}  ${cells.join("   ")}`);
  }
}

if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
} else if (workerData && workerData.worker) {
  parentPort.on("message", (job) => {
    const mission = MISSIONS.find((m) => m.id === job.id);
    parentPort.postMessage({ job, acc: measure(mission, job.level, job.runs) });
  });
}
