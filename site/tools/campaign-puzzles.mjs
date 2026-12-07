/* I rompicapo della campagna (capitolo dei maestri): mani preparate, risolte
 * mossa per mossa.
 *
 *   node site/tools/campaign-puzzles.mjs                            controlla i rompicapo
 *   node site/tools/campaign-puzzles.mjs search <missione> [da] [quanti]   cerca semi nuovi
 *
 * Un rompicapo ha un seme per le carte e uno per i bot (botSeed in campaign.js):
 * a ogni tentativo stesse carte e stesse risposte. I bot non guardano i punti e
 * consumano il loro generatore sempre allo stesso modo, quindi i round sono
 * indipendenti: il risolutore esplora un round alla volta, ogni dichiarazione e
 * ogni sequenza di carte di chi gioca, con le risposte dei bot, poi combina i
 * round e giudica ogni combinazione con l'obiettivo e le stelle della missione.
 *
 * Per ogni rompicapo dice: se l'obiettivo si puo' fare, quanto spesso riesce
 * per caso (una riga a caso per round), con quali punti, se ogni stella si puo'
 * prendere (e una linea che la prende: sono quelle dei test), e quante volte i
 * bot del simulatore ci riescono al primo colpo.
 *
 * "search" prova i semi hashSeed("<missione>:<k>") con la regola della Fase 4,
 * "come il Notaio": obiettivo possibile, per caso al massimo il 5%, il bravo (o
 * il medio) al primo colpo almeno 1 volta su 10, il principiante al massimo 1 su
 * 10, e le due stelle possibili ma non regalate al primo colpo. Le soglie in
 * punti delle stelle sono quelle della missione: con un seme nuovo vanno
 * rifatte guardando i punti possibili.
 */

import { Game, Phase, RoundKind, specialOf } from "../js/engine.js";
import * as bots from "../js/bots.js";
import { hashSeed } from "../js/rng.js";
import { MISSIONS, evaluate, missionSetup } from "../js/campaign.js";
import { measure, players } from "./campaign-sim.mjs";

function cloneGame(g) {
  const c = Object.create(Object.getPrototypeOf(g));
  Object.assign(c, g);
  c.players = g.players.map((p) => ({ ...p, hand: [...p.hand] }));
  c.currentTrick = g.currentTrick.map((p) => ({ ...p }));
  c.playedCards = [...g.playedCards];
  c.history = [...g.history];
  c.results = [...g.results];
  c.log = [];
  return c;
}

/** La partita all'inizio del round r, col generatore dei bot gia' dove deve essere. */
function atRound(mission, r) {
  const { options, botRandom } = missionSetup(mission);
  const game = new Game(players(mission, "normale"), { mode: mission.mode || "fast", ...options });
  while (!(game.roundIndex === r && game.phase !== Phase.ROUND_OVER)) {
    if (game.phase === Phase.ROUND_OVER) {
      game.advanceRound();
      continue;
    }
    const i = game.currentActor();
    bots.act(game, i, i === 0 ? Math.random : botRandom);
  }
  return { game, botRandom };
}

/** Tutti gli esiti del round r: una riga per dichiarazione e sequenza di carte di chi gioca. */
export function solveRound(mission, r) {
  const spec = atRound(mission, r).game.spec;
  const bids = spec.kind === RoundKind.MISERE ? [null] : [...Array(spec.cards + 1).keys()];
  const leaves = [];
  for (const bid of bids) {
    const { game, botRandom } = atRound(mission, r);
    let legal = true;
    while (game.phase === Phase.BIDDING) {
      const i = game.currentActor();
      if (i !== 0) {
        bots.act(game, i, botRandom);
      } else if (game.legalBids(0).includes(bid)) {
        game.placeBid("me", bid);
      } else {
        legal = false;
        break;
      }
    }
    if (!legal) continue;
    const walk = (g, line) => {
      while (g.phase === Phase.PLAYING && g.currentActor() !== 0) bots.act(g, g.currentActor(), botRandom);
      if (g.phase !== Phase.PLAYING) {
        const rows = g.results[g.results.length - 1].rows;
        leaves.push({
          bid, line, kind: spec.kind, cards: spec.cards, tricks: rows[0].tricks, delta: rows[0].delta,
          others: rows.slice(1).map((x) => x.delta), history: g.history.filter((t) => t.round === r),
        });
        return;
      }
      for (const card of g.legalCards(0)) {
        for (const as of specialOf(card) === "M" ? ["J", "F"] : [null]) {
          const c = cloneGame(g);
          c.playCard("me", card, as);
          walk(c, [...line, as ? card + as : card]);
        }
      }
    };
    walk(game, []);
  }
  return leaves;
}

/** Le righe che per la missione si equivalgono: stessa dichiarazione, prese, punti e carte del compito. */
function classes(mission, leaves) {
  const out = new Map();
  for (const l of leaves) {
    const takers = (mission.marked || []).map((card) => l.history.find((t) => t.plays.some((p) => p.card === card))?.winner ?? -1);
    const key = [l.bid, l.tricks, l.delta, l.others.join(","), takers.join(","), l.history.map((t) => t.winner).join("")].join("|");
    const c = out.get(key);
    if (c) c.count++;
    else out.set(key, { leaf: l, count: 1 });
  }
  return [...out.values()];
}

/** Il riassunto di una partita fatta di queste righe, come summarize in campaign.js. */
function summaryOf(mission, leaves) {
  const n = mission.opponents.length + 1;
  const rounds = leaves.map((l, index) => ({
    index, kind: l.kind, cards: l.cards, bid: l.bid, tricks: l.tricks, delta: l.delta, dealer: index % n === 0,
  }));
  const score = leaves.reduce((s, l) => s + l.delta, 0);
  const others = mission.opponents.map((_, j) => leaves.reduce((s, l) => s + l.others[j], 0));
  const best = Math.max(...others);
  return {
    me: 0, rounds, history: leaves.flatMap((l) => l.history), score, margin: score - best,
    won: score > best, first: score >= best, rank: 1 + others.filter((s) => s > score).length,
  };
}

const LIMIT = 300000;

/** Tutto quello che si sa di un rompicapo: obiettivo, caso, punti, stelle, bot al primo colpo. */
export function study(mission, { runs = 30 } = {}) {
  const perRound = mission.schedule.map((_, r) => classes(mission, solveRound(mission, r)));
  const size = perRound.reduce((p, cs) => p * cs.length, 1);
  if (size > LIMIT) throw new Error(`${mission.id}: ${size} combinazioni, troppe`);
  const found = { goal: null, stars: mission.stars.map(() => null), both: null };
  const scores = new Set();
  const walk = (r, picked) => {
    if (r === perRound.length) {
      const leaves = picked.map((c) => c.leaf);
      const e = evaluate(mission, summaryOf(mission, leaves));
      if (!e.goal) return;
      const score = leaves.reduce((s, l) => s + l.delta, 0);
      scores.add(score);
      found.goal ||= leaves;
      e.stars.forEach((s, j) => { if (s) found.stars[j] ||= leaves; });
      if (e.stars.every(Boolean)) found.both ||= leaves;
      return;
    }
    for (const c of perRound[r]) walk(r + 1, [...picked, c]);
  };
  walk(0, []);
  // Per caso: una riga qualsiasi per round, tante volte.
  let lucky = 0;
  const SAMPLES = 20000;
  for (let k = 0; k < SAMPLES; k++) {
    const leaves = perRound.map((cs) => {
      const total = cs.reduce((s, c) => s + c.count, 0);
      let x = Math.random() * total;
      for (const c of cs) if ((x -= c.count) < 0) return c.leaf;
      return cs[cs.length - 1].leaf;
    });
    if (evaluate(mission, summaryOf(mission, leaves)).goal) lucky++;
  }
  const bots3 = Object.fromEntries(["facile", "normale", "esperto"].map((level) => {
    const m = measure(mission, level, runs);
    return [level, { goal: (100 * m.goal) / runs, stars: m.stars.map((s) => (100 * s) / runs) }];
  }));
  const sorted = [...scores].sort((a, b) => a - b);
  return { found, chance: (100 * lucky) / SAMPLES, scores: sorted, bots: bots3 };
}

const lineOf = (leaves) => leaves && leaves.map((l) => [l.bid, l.line]);
const pct = (x) => `${x.toFixed(1)}%`;

function report(mission, s) {
  const b = s.bots;
  console.log(`${mission.id} (seme ${mission.puzzle.seed})`);
  if (!s.found.goal) {
    console.log("  obiettivo impossibile");
    return;
  }
  console.log(`  obiettivo possibile · per caso ${pct(s.chance)} · punti ${s.scores[0]}..${s.scores[s.scores.length - 1]}`);
  mission.stars.forEach((star, j) => {
    console.log(`  stella "${star.text[0]}": ${s.found.stars[j] ? "possibile" : "IMPOSSIBILE"}`);
  });
  console.log(`  tutte e tre insieme: ${s.found.both ? JSON.stringify(lineOf(s.found.both)) : "IMPOSSIBILE"}`);
  console.log(`  al primo colpo: principiante ${pct(b.facile.goal)}, medio ${pct(b.normale.goal)}, bravo ${pct(b.esperto.goal)}`
    + ` · stelle del bravo ${b.esperto.stars.map(pct).join(", ")}`);
}

/** La regola "come il Notaio". */
function good(s) {
  const b = s.bots;
  return !!s.found.goal && s.chance <= 5 && Math.max(b.normale.goal, b.esperto.goal) >= 10 && b.facile.goal <= 10
    && s.found.stars.every(Boolean) && b.esperto.stars.every((x) => x <= 10);
}

function main() {
  const [command, id, from = "0", count = "100"] = process.argv.slice(2);
  if (!command) {
    for (const mission of MISSIONS.filter((m) => m.puzzle)) report(mission, study(mission));
    return;
  }
  if (command !== "search") throw new Error(`comando sconosciuto: ${command}`);
  const mission = MISSIONS.find((m) => m.id === id && m.puzzle);
  if (!mission) throw new Error(`non e' un rompicapo: ${id}`);
  let shown = 0;
  for (let k = Number(from); k < Number(from) + Number(count); k++) {
    const candidate = { ...mission, puzzle: { seed: hashSeed(`${id}:${k}`) } };
    let s;
    try {
      s = study(candidate);
    } catch (err) {
      console.log(`${id}:${k} ${err.message}`);
      continue;
    }
    if (!good(s)) continue;
    shown++;
    console.log(`\n${id}:${k}`);
    report(candidate, s);
  }
  console.log(`\n${shown} semi buoni su ${count}`);
}

main();
process.exit(0);
