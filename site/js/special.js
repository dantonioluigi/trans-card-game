/* La Partita speciale: cosa si sceglie nella lobby e cosa diventa per il motore.
 *
 * Le carte e i modificatori sono quelli approvati dopo le simulazioni del
 * 2026-12-07 (site/tools/balance.mjs, variante "proposta"): Jolly, Fuga e
 * Matto in una copia ciascuno, e un modificatore circa un round su tre, mai
 * due insieme. Si gioca solo contro i bot, nel tavolo della pagina: online la
 * partita resta quella classica.
 */

import { buildSchedule, drawModifiers } from "./engine.js";

/** Jolly, Fuga, Matto: una copia per tipo. */
export const SPECIAL_CARDS = ["J", "F", "M"];
/** I modificatori come li sceglie chi gioca: la briscola diversa e' uno solo. */
export const MODIFIER_KINDS = ["trump", "double", "no_hook", "first_last", "hidden_bids"];
/** Circa un round su tre ha un modificatore. */
export const MODIFIER_CHANCE = 1 / 3;
const TRUMP_SUITS = ["S", "D", "C"];

/** Tutto acceso: e' la partita delle simulazioni. */
export function defaultChoice() {
  return { cards: [...SPECIAL_CARDS], modifiers: [...MODIFIER_KINDS] };
}

/** Le scelte arrivate dal client, ripulite: solo id noti, niente doppioni, nell'ordine di sempre. */
export function cleanChoice(raw) {
  const pick = (list, known) => known.filter((id) => Array.isArray(list) && list.includes(id));
  return { cards: pick(raw && raw.cards, SPECIAL_CARDS), modifiers: pick(raw && raw.modifiers, MODIFIER_KINDS) };
}

/**
 * Le opzioni per new Game: le carte scelte nel mazzo e, per ogni round, un
 * modificatore o niente. La briscola diversa pesa quanto gli altri: prima si
 * estrae il modificatore, poi il seme.
 */
export function specialOptions(mode, choice, random = Math.random) {
  const specials = choice.cards.length ? Object.fromEntries(choice.cards.map((kind) => [kind, 1])) : null;
  const pool = choice.modifiers.map((kind) => (kind === "trump" ? "trump_S" : kind));
  const modifiers = drawModifiers(buildSchedule(mode), pool, MODIFIER_CHANCE, random)
    .map((id) => (id === "trump_S" ? `trump_${TRUMP_SUITS[Math.floor(random() * TRUMP_SUITS.length)]}` : id));
  return { specials, modifiers };
}
