/* Misure della sfida del giorno (site/js/daily.js) su molti giorni: quanto ci
 * mette a tararla (qui sul PC: sul telefono da 4 a 6 volte tanto), quanti
 * formati scarta, che obiettivi e stelle escono, e quanto riescono al primo
 * tentativo.
 *
 *   node site/tools/daily-sim.mjs [--from 2026-12-01] [--days 120] [--runs 200] [--json]
 *
 * Per ogni giorno, partite nuove (semi diversi da quelli della taratura):
 *   bravo   il bot esperto che sbaglia una mossa su dieci;
 *   medio   il bot normale che sbaglia una mossa su dieci;
 *   a caso  il bot facile.
 * Bravo e medio giocano anche per l'obiettivo (zeri, carta da prendere o
 * lasciare), come nella taratura. Le stelle contano solo con l'obiettivo.
 * Con --json escono i dati di ogni giorno.
 *
 * Limiti: misura i bot. Chi gioca davvero riprova, e con carte e bot fissi
 * impara la mano: le stelle difficili si prendono cosi'.
 */

import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { hashSeed } from "../js/rng.js";
import { challengeFor, conditionText, format, policyKey, prepare, simulate, testOf } from "../js/daily.js";

const PLAYERS = [["umano", "bravo"], ["medio", "medio"], ["princ", "a caso"]];

/** Un giorno: la sfida, il tempo per farla e come va a ogni gruppo. */
function measure(date, runs) {
  const t0 = performance.now();
  const spec = challengeFor(date);
  const ms = performance.now() - t0;
  const f = format(date, spec.k);
  const prep = prepare(f);
  const goal = testOf(spec.goal);
  const stars = spec.stars.map(testOf);
  const rates = {};
  for (const [who] of PLAYERS) {
    const all = Array.from({ length: runs }, (_, j) => simulate(f, prep, who, policyKey(spec.goal), hashSeed(`verifica:${date}:${who}:${j}`)).metrics);
    const share = (test) => all.filter(test).length / runs;
    rates[who] = [share(goal), ...stars.map((star) => share((m) => goal(m) && star(m)))];
  }
  return {
    date,
    ms,
    k: spec.k,
    fallback: !!spec.fallback,
    format: { schedule: spec.schedule, opponents: spec.opponents, rule: spec.rule },
    text: [spec.goal, ...spec.stars].map((o) => conditionText(o)[0]),
    goal: spec.goal.kind,
    stars: spec.stars.map((s) => s.kind),
    rates,
  };
}

const pct = (x) => `${Math.round(100 * x)}%`.padStart(4);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const count = (xs) => Object.entries(xs.reduce((acc, x) => ({ ...acc, [x]: (acc[x] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);

function report(days) {
  const ms = days.map((d) => d.ms);
  const sorted = [...ms].sort((a, b) => a - b);
  console.log(`giorni ${days.length}, di riserva ${days.filter((d) => d.fallback).length}`);
  console.log(`taratura sul PC: mediana ${median(ms).toFixed(0)} ms, 90% ${sorted[Math.floor(0.9 * sorted.length)].toFixed(0)} ms, peggiore ${sorted.at(-1).toFixed(0)} ms`);
  console.log(`formati provati: in media ${(days.reduce((n, d) => n + d.k + 1, 0) / days.length).toFixed(1)}, al massimo ${Math.max(...days.map((d) => d.k + 1))}`);
  console.log(`obiettivi: ${count(days.map((d) => d.goal)).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  console.log(`stelle:    ${count(days.flatMap((d) => d.stars)).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  console.log("\nal primo tentativo   obiettivo           1a stella           2a stella");
  console.log("                     media [min-max] <5%");
  for (const [who, name] of PLAYERS) {
    const cells = [0, 1, 2].map((i) => {
      const xs = days.map((d) => d.rates[who][i]);
      const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
      return `${pct(mean)} [${pct(Math.min(...xs))}-${pct(Math.max(...xs))}] ${String(xs.filter((x) => x < 0.05).length).padStart(3)}`;
    });
    console.log(`${name.padEnd(20)} ${cells.join("   ")}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const from = opt("from", "2026-12-01");
  const total = parseInt(opt("days", "120"), 10);
  const runs = parseInt(opt("runs", "200"), 10);
  const start = new Date(`${from}T12:00:00Z`);
  const dates = Array.from({ length: total }, (_, i) => new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10));

  const days = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), dates.length) }, () => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { worker: true, runs } });
    const feed = () => {
      if (next >= dates.length) {
        worker.terminate();
        resolve();
        return;
      }
      worker.postMessage(dates[next++]);
    };
    worker.on("message", (day) => {
      days.push(day);
      feed();
    });
    worker.on("error", reject);
    feed();
  })));
  days.sort((a, b) => a.date.localeCompare(b.date));
  if (args.includes("--json")) console.log(JSON.stringify(days));
  else report(days);
}

if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
} else if (workerData && workerData.worker) {
  parentPort.on("message", (date) => parentPort.postMessage(measure(date, workerData.runs)));
}
