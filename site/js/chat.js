/* La chat del tavolo: solo frasi pronte ed emoji, niente testo libero.
 *
 * Al tavolo viaggia l'id della frase (per un'emoji, l'emoji stessa): ogni client
 * scrive la frase nella sua lingua (web/i18n.js, chiavi "say.<id>"), e l'host
 * scarta ogni id che non conosce. Cosi' nessuno puo' far comparire al tavolo
 * testo suo. Il testo italiano qui sotto lo tiene l'host per i client vecchi, che
 * leggono solo il testo. Stessa lista in server/room.py e in web/app.js
 * (tests/test_server.py e site/tests/i18n.mjs controllano che coincidano).
 */

export const SAYS = {
  ciao: "Ciao a tutti!",
  fortuna: "Buona fortuna!",
  bella_mano: "Bella mano!",
  ben_giocata: "Ben giocata!",
  centrata: "Centrata!",
  per_un_pelo: "Per un pelo!",
  ops: "Ops!",
  scusa: "Scusa!",
  grazie: "Grazie!",
  che_fortuna: "Che fortuna!",
  che_sfortuna: "Che sfortuna…",
  pensare: "Fammi pensare…",
  tocca_a_te: "Tocca a te!",
  mano_dura: "Che mano difficile…",
  ci_riprovo: "Ci riprovo!",
  prossima: "La prossima è mia!",
  torno: "Torno subito",
  bella_partita: "Bella partita!",
  rivincita: "Rivincita?",
  a_presto: "Ciao, alla prossima!",
};

export const EMOJI = ["👍", "👏", "😄", "😅", "😮", "🤔", "😎", "🙈", "😬", "🔥", "🍀", "🙌"];

/** Fra un messaggio e l'altro della stessa persona: le nuvolette non diventano una raffica. */
export const CHAT_GAP = 1;

/** L'id se e' una frase o un'emoji della lista, altrimenti null. */
export function cleanSay(raw) {
  if (typeof raw !== "string") return null;
  if (Object.hasOwn(SAYS, raw) || EMOJI.includes(raw)) return raw;
  return null;
}

/** Il testo che l'host tiene accanto all'id, per i client che leggono solo quello. */
export function sayText(id) {
  return Object.hasOwn(SAYS, id) ? SAYS[id] : id;
}
