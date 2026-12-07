/* I compiti alla The Crew: carte da prendere o da evitare, prese da vincere.
 *
 * Ogni compito e' una funzione pura che legge la storia delle prese della
 * partita (game.history: { round, plays, winner }) e dice se il giocatore
 * `me` (indice al tavolo) l'ha rispettato. La campagna e la sfida del giorno
 * li useranno come obiettivi; i testi da mostrare stanno con la missione, qui
 * ci sono solo le regole.
 *
 * Un compito su una carta ha senso solo se la carta e' in gioco: con 4
 * giocatori e 7 carte a testa ne escono 28 su 52. Le missioni che lo usano
 * devono avere mani preparate (o controllare il mazzo).
 */

import { rankOf } from "./engine.js";

/** La carta con cui chi ha vinto la presa l'ha presa. */
export function winningCard(trick) {
  return trick.plays.find((p) => p.player === trick.winner).card;
}

const won = (history, me) => history.filter((t) => t.winner === me);
const holds = (trick, card) => trick.plays.some((p) => p.card === card);

export const TASKS = {
  /** Prendi la presa che contiene questa carta (per esempio l'Asso di picche). */
  take: (card) => (history, me) => won(history, me).some((t) => holds(t, card)),

  /** Non prendere la presa che contiene questa carta. */
  avoid: (card) => (history, me) => !won(history, me).some((t) => holds(t, card)),

  /** Vinci almeno una presa giocando una carta di questo valore (per esempio un 2). */
  winWithRank: (rank) => (history, me) => won(history, me).some((t) => rankOf(winningCard(t)) === rank),

  /** Non vincere nessuna presa giocando una carta di questo valore (per esempio i 7). */
  neverWinWithRank: (rank) => (history, me) => !won(history, me).some((t) => rankOf(winningCard(t)) === rank),

  /** Vinci la prima e l'ultima presa del round (0 e' il primo round). */
  firstAndLast: (round) => (history, me) => {
    const tricks = history.filter((t) => t.round === round);
    return tricks.length > 1 && tricks[0].winner === me && tricks[tricks.length - 1].winner === me;
  },
};
