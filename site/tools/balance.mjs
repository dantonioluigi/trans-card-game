/* Bilanciamento della Partita speciale: carte speciali e modificatori contro
 * la partita classica, giocati dai bot.
 *
 *   node site/tools/balance.mjs [--games 2000] [--mode fast|long] [--only base,J1,double] [--json]
 *
 * Ogni variante gioca le stesse partite (stessi semi per le mani e per i bot)
 * su due tavoli da quattro:
 *
 *   A  un esperto contro tre normali: quanto vince l'esperto (equo: 25%) e
 *      con che distacco medio sugli altri;
 *   B  due esperti contro due facili: quanto vincono gli esperti (equo: 50%).
 *
 * Se l'esperto vince molto meno che nella classica, la variante toglie peso
 * alla bravura. Punti a round e dichiarazioni centrate dicono invece quanto
 * la variante sposta i punteggi. Il posto dell'esperto ruota a ogni partita,
 * cosi' chi distribuisce per primo non conta.
 *
 * Limiti: misura la bravura dei bot. Quello che i bot non sanno sfruttare
 * (ricordarsi la briscola cambiata, leggere le dichiarazioni degli altri,
 * puntare alla prima e all'ultima presa) qui non si vede.
 */

import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { Game, MODIFIERS, Phase, buildSchedule, drawModifiers, modifierFits } from "../js/engine.js";
import * as bots from "../js/bots.js";
import { hashSeed, seededRandom } from "../js/rng.js";
import { defaultChoice, specialOptions } from "../js/special.js";

/**
 * Le varianti: carte speciali nel mazzo, un modificatore in ogni round dove ha
 * senso (la prova piu' dura), oppure modificatori estratti come in partita.
 */
export const VARIANTS = {
  base: {},
  J1: { specials: { J: 1 } },
  J2: { specials: { J: 2 } },
  F1: { specials: { F: 1 } },
  F2: { specials: { F: 2 } },
  M1: { specials: { M: 1 } },
  M2: { specials: { M: 2 } },
  J1F1: { specials: { J: 1, F: 1 } },
  J2F2: { specials: { J: 2, F: 2 } },
  J1F1M1: { specials: { J: 1, F: 1, M: 1 } },
  // Tante speciali quante in Wizard (8 su 60): la prova del mazzo pieno.
  J4F4: { specials: { J: 4, F: 4 } },
  J2F2M2: { specials: { J: 2, F: 2, M: 2 } },
  trump: { every: "trump" },
  double: { every: "double" },
  no_hook: { every: "no_hook" },
  first_last: { every: "first_last" },
  hidden_bids: { every: "hidden_bids" },
  // Come in una partita vera: un modificatore in circa un round su tre.
  double30: { pool: ["double"], chance: 0.3 },
  mix30: { pool: ["trump_S", "double", "no_hook", "first_last", "hidden_bids"], chance: 0.3 },
  // La Partita speciale come si gioca davvero (approvata il 2026-12-07): le
  // scelte di partenza della lobby, con le stesse estrazioni del tavolo.
  proposta: { choice: defaultChoice() },
};

const TABLES = {
  A: ["esperto", "normale", "normale", "normale"],
  B: ["esperto", "esperto", "facile", "facile"],
};

/** I modificatori della variante, uno per round (la briscola diversa estrae il seme). */
function modifiersFor(variant, schedule, random) {
  if (variant.pool) return drawModifiers(schedule, variant.pool, variant.chance, random);
  if (!variant.every) return null;
  return schedule.map((spec) => {
    const id = variant.every === "trump" ? MODIFIERS.filter((m) => m.startsWith("trump_"))[Math.floor(random() * 3)] : variant.every;
    return modifierFits(spec, id) ? id : null;
  });
}

/** Una partita: chi vince (quota, con i pareggi divisi), punti e dichiarazioni. */
export function playGame(variantName, tableName, index, mode = "fast") {
  const variant = VARIANTS[variantName];
  const levels = TABLES[tableName];
  const shift = index % levels.length;
  const seats = levels.map((_, i) => levels[(i + shift) % levels.length]);
  const dealRandom = seededRandom(hashSeed(`mani-${mode}-${index}`));
  const botRandom = seededRandom(hashSeed(`bot-${mode}-${index}`));
  const schedule = buildSchedule(mode);
  const modRandom = seededRandom(hashSeed(`mod-${index}`));
  const options = variant.choice
    ? specialOptions(mode, variant.choice, modRandom)
    : { specials: variant.specials || null, modifiers: modifiersFor(variant, schedule, modRandom) };
  const game = new Game(
    seats.map((level, i) => ({ id: `p${i}`, name: `Bot ${i}`, isBot: true, botLevel: level })),
    { mode, random: dealRandom, ...options },
  );
  while (!game.isOver) {
    if (game.phase === Phase.ROUND_OVER) game.advanceRound();
    else bots.act(game, game.currentActor(), botRandom);
  }

  const scores = game.players.map((p) => p.score);
  const best = Math.max(...scores);
  const winners = scores.filter((s) => s === best).length;
  const experts = seats.map((level, i) => (level === "esperto" ? i : -1)).filter((i) => i >= 0);
  const others = seats.map((_, i) => i).filter((i) => !experts.includes(i));
  const mean = (idx) => idx.reduce((s, i) => s + scores[i], 0) / idx.length;
  let bids = 0;
  let hits = 0;
  for (const result of game.results) {
    for (const row of result.rows) {
      if (row.bid === null) continue;
      bids += 1;
      hits += row.bid === row.tricks ? 1 : 0;
    }
  }
  return {
    win: experts.reduce((s, i) => s + (scores[i] === best ? 1 / winners : 0), 0),
    margin: mean(experts) - mean(others),
    average: mean(seats.map((_, i) => i)),
    points: scores.reduce((a, b) => a + b, 0) / (scores.length * game.schedule.length),
    bids,
    hits,
  };
}

/** Somme di un blocco di partite, da unire poi con le altre. */
export function runBlock(variantName, tableName, from, to, mode) {
  const acc = { games: 0, win: 0, win2: 0, margin: 0, margin2: 0, average: 0, points: 0, bids: 0, hits: 0 };
  for (let i = from; i < to; i++) {
    const g = playGame(variantName, tableName, i, mode);
    acc.games += 1;
    acc.win += g.win;
    acc.win2 += g.win * g.win;
    acc.margin += g.margin;
    acc.margin2 += g.margin * g.margin;
    acc.average += g.average;
    acc.points += g.points;
    acc.bids += g.bids;
    acc.hits += g.hits;
  }
  return acc;
}

function merge(a, b) {
  const out = { ...a };
  for (const k of Object.keys(b)) out[k] = (out[k] || 0) + b[k];
  return out;
}

/** Media e mezza ampiezza dell'intervallo al 95%. */
function meanCi(sum, sum2, n) {
  const mean = sum / n;
  const variance = Math.max(0, sum2 / n - mean * mean) * (n / Math.max(1, n - 1));
  return [mean, 1.96 * Math.sqrt(variance / n)];
}

export function summarize(acc) {
  const [win, winCi] = meanCi(acc.win, acc.win2, acc.games);
  const [margin, marginCi] = meanCi(acc.margin, acc.margin2, acc.games);
  // Il vantaggio dei bravi in proporzione ai punti, cosi' una variante che
  // raddoppia tutti i punteggi non sembra premiare il doppio la bravura.
  const edge = acc.margin / acc.average;
  return { games: acc.games, win, winCi, margin, marginCi, edge, points: acc.points / acc.games, hitRate: acc.hits / Math.max(1, acc.bids) };
}

/* ----------------------------------------------------------------- comando */

async function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const games = parseInt(opt("games", "2000"), 10);
  const mode = opt("mode", "fast");
  const names = opt("only", Object.keys(VARIANTS).join(",")).split(",");
  for (const name of names) if (!VARIANTS[name]) throw new Error(`variante sconosciuta: ${name}`);
  if (!names.includes("base")) names.unshift("base");

  const BLOCK = 100;
  const jobs = [];
  for (const variant of names) {
    for (const table of Object.keys(TABLES)) {
      for (let from = 0; from < games; from += BLOCK) jobs.push({ variant, table, from, to: Math.min(games, from + BLOCK), mode });
    }
  }
  const totals = {};
  const workers = Math.min(availableParallelism(), jobs.length);
  let next = 0;
  let done = 0;
  await Promise.all(Array.from({ length: workers }, () => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { worker: true } });
    const feed = () => {
      if (next >= jobs.length) { worker.terminate(); resolve(); return; }
      worker.postMessage(jobs[next++]);
    };
    worker.on("message", ({ job, acc }) => {
      const key = `${job.variant}/${job.table}`;
      totals[key] = totals[key] ? merge(totals[key], acc) : acc;
      done += 1;
      if (process.stderr.isTTY) process.stderr.write(`\r${done}/${jobs.length} blocchi`);
      feed();
    });
    worker.on("error", reject);
    feed();
  })));
  if (process.stderr.isTTY) process.stderr.write("\n");

  const report = names.map((name) => ({
    variant: name,
    A: summarize(totals[`${name}/A`]),
    B: summarize(totals[`${name}/B`]),
  }));
  if (args.includes("--json")) {
    console.log(JSON.stringify({ games, mode, report }, null, 1));
    return;
  }
  const pct = (x) => (100 * x).toFixed(1).padStart(5);
  const base = report[0];
  console.log(`${games} partite ${mode === "long" ? "lunghe" : "veloci"} per tavolo e variante\n`);
  console.log("variante      A: esperto vince   B: esperti vincono   B: vantaggio   punti/round      centrate");
  for (const r of report) {
    const all = { points: (r.A.points + r.B.points) / 2, hit: (r.A.hitRate + r.B.hitRate) / 2 };
    const ref = { points: (base.A.points + base.B.points) / 2 };
    const shift = r === base ? "" : ` (${all.points >= ref.points ? "+" : ""}${(100 * (all.points / ref.points - 1)).toFixed(0)}%)`;
    console.log(
      `${r.variant.padEnd(12)}  ${pct(r.A.win)}% ±${(100 * r.A.winCi).toFixed(1)}     ${pct(r.B.win)}% ±${(100 * r.B.winCi).toFixed(1)}       ` +
      `${pct(r.B.edge)}%       ${all.points.toFixed(2).padStart(5)}${shift.padEnd(7)}   ${pct(all.hit)}%`,
    );
  }
}

// Il comando solo se lanciato direttamente: importato (da un test o da uno
// script di prova) offre solo playGame, runBlock e summarize.
if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
} else if (workerData && workerData.worker) {
  parentPort.on("message", (job) => {
    parentPort.postMessage({ job, acc: runBlock(job.variant, job.table, job.from, job.to, job.mode) });
  });
}
