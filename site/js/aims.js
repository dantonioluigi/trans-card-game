/* Giocare per l'obiettivo: come gioca un bot che sa quale compito ha.
 *
 * I bot del tavolo (bots.js) giocano per centrare la dichiarazione e basta. Qui
 * gioca chi ha anche un compito: prendere una carta o non prenderla, vincere
 * l'ultima presa, la prima e l'ultima dello stesso round, il cappotto A PERDERE.
 * Serve alle tarature: quella della campagna (site/tools/campaign-sim.mjs) e
 * quella della sfida del giorno (daily.js), che fa il telefono da solo. Per
 * questo sta con i moduli dell'app e non fra gli strumenti.
 *
 * Il caso non c'entra: per i livelli normale ed esperto, a parita' di partita,
 * la mossa e' sempre la stessa.
 */

import { RoundKind, Special, isSpecial, leadOf, playKey, rankOf, specialOf, suitOf, trickKey } from "./engine.js";
import * as bots from "./bots.js";

const minBy = (xs, f) => xs.reduce((a, b) => (f(b) < f(a) ? b : a));
const maxBy = (xs, f) => xs.reduce((a, b) => (f(b) > f(a) ? b : a));
// Il Matto pesa come Jolly (per vincere) o come Fuga (per perdere).
const asJ = (c) => (specialOf(c) === Special.MATTO ? "*J" + c.slice(2) + "m" : c);
const asF = (c) => (specialOf(c) === Special.MATTO ? "*F" + c.slice(2) + "m" : c);
const move = (c, want) => (specialOf(c) === Special.MATTO ? { card: c, as: want ? "J" : "F" } : { card: c });

function best(trick, trump) {
  const lead = leadOf(trick);
  return trick.reduce((a, b) => (playKey(b, lead, trump) > playKey(a, lead, trump) ? b : a));
}
function winsNow(card, trick, trump) {
  if (!trick.length) return true;
  const lead = leadOf([...trick, { card }]);
  return trickKey(card, lead, trump) > playKey(best(trick, trump), lead, trump);
}
const strength = (c, lead, trump) => trickKey(c, lead || suitOf(c), trump);
function unseen(game, i) {
  const known = new Set([...game.players[i].hand, ...game.playedCards, ...game.currentTrick.map((p) => p.card)]);
  return game.deck.filter((c) => !known.has(c));
}
/** Nessuna carta ancora in giro la batte (il conto delle carte dell'esperto). */
function safe(card, game, i) {
  const c = asJ(card);
  if (specialOf(c) === Special.JOLLY) return true;
  const lead = game.leadSuit || suitOf(c);
  const k = trickKey(c, lead, game.trump);
  return !unseen(game, i).some((o) => trickKey(asJ(o), lead, game.trump) > k);
}

/**
 * Gioco per i compiti: take (carte da prendere), avoid (da non prendere),
 * lastTrick (l'ultima presa), firstLast (prima e ultima presa dello stesso round),
 * moon (cappotto A PERDERE quando le carte da `moon` in su sono abbastanza).
 * Restituisce la mossa, o null per lasciar fare al bot.
 */
export const taskPlay = (task) => (game, i) => {
  const legal = game.legalCards(i);
  if (!legal.length) return null;
  const trick = game.currentTrick;
  const trump = game.trump;
  const lead = game.leadSuit;
  const me = game.players[i];
  const last = trick.length === game.n - 1;
  const onTable = trick.map((p) => p.card);
  const st = (c) => strength(asJ(c), lead, trump);
  const wins = (c) => winsNow(asJ(c), trick, trump);
  const def = () => bots.chooseMove(game, i);
  const keepStrongest = () => {
    const keep = maxBy(me.hand, (c) => strength(asJ(c), suitOf(c), trump));
    const d = def();
    return d.card === keep && legal.length > 1 ? move(minBy(legal.filter((c) => c !== keep), st), false) : d;
  };

  if (legal.length === 1 && specialOf(legal[0]) !== Special.MATTO) return { card: legal[0] };

  if (task.moon && game.spec.kind === RoundKind.MISERE) {
    const played = game.spec.cards - me.hand.length;
    if (played === 0) {
      const strong = (c) => isSpecial(c) || rankOf(c) >= task.moon || (trump && suitOf(c) === trump && rankOf(c) >= 10);
      me._moon = me.hand.filter(strong).length >= me.hand.length;
    }
    if (me._moon && me.tricks === played) {
      if (!trick.length) return move(maxBy(legal, (c) => strength(asJ(c), suitOf(c), trump)), true);
      const w = legal.filter(wins);
      if (w.length) return move(last ? minBy(w, st) : maxBy(w, st), true);
    }
    return null;
  }

  if (task.avoid && onTable.some((c) => task.avoid.includes(c))) {
    const losers = legal.filter((c) => !winsNow(asF(c), trick, trump));
    if (losers.length) return move(maxBy(losers, (c) => strength(asF(c), lead, trump)), false);
    return move(minBy(legal, st), false);
  }
  if (task.take && onTable.some((c) => task.take.includes(c))) {
    const w = legal.filter(wins);
    if (w.length) {
      const sure = last ? w : w.filter((c) => safe(c, game, i));
      return move(minBy(sure.length ? sure : w, st), true);
    }
  }
  for (const c of task.take || []) {
    if (!legal.includes(c)) continue;
    if (!trick.length ? safe(c, game, i) : wins(c) && (last || safe(c, game, i))) return { card: c };
  }
  for (const c of task.avoid || []) {
    if (legal.includes(c) && trick.length && !wins(c)) return { card: c };
  }
  if (task.lastTrick && me.hand.length > 1) return keepStrongest();
  if (task.firstLast) {
    if (game.spec.cards - me.hand.length === 0) {
      const pool = trick.length ? legal.filter(wins) : legal;
      const sure = !trick.length || !last ? pool.filter((c) => safe(c, game, i)) : pool;
      if (sure.length) {
        return move(trick.length ? minBy(sure, st) : minBy(sure, (c) => strength(asJ(c), suitOf(c), trump)), true);
      }
    } else if (me.hand.length > 1) {
      return keepStrongest();
    }
  }
  const d = def();
  if (task.take && task.take.includes(d.card) && legal.length > 1 && !(trick.length ? wins(d.card) : safe(d.card, game, i))) {
    const others = legal.filter((c) => !task.take.includes(c));
    if (others.length) return move(minBy(others, st), false);
  }
  if (task.avoid && task.avoid.includes(d.card) && !trick.length && legal.length > 1) {
    const others = legal.filter((c) => !task.avoid.includes(c));
    if (others.length) return move(minBy(others, (c) => strength(asJ(c), suitOf(c), trump)), false);
  }
  return d;
};
