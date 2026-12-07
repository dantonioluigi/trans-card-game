/* Numeri a caso ripetibili: stesso seme, stesse mani.
 *
 * Servono a Partita speciale, campagna e sfida del giorno per distribuire le
 * stesse carte a tutti, per esempio partendo dalla data. Si passano al motore
 * come gameOptions.random, che lo usa solo per mescolare il mazzo: i bot
 * restano liberi (Math.random), il seme decide solo le carte. Solo i rompicapo
 * della campagna fissano anche i bot, con un secondo generatore (Table.botRandom).
 */

/** Un seme a 32 bit da un testo qualunque, per esempio "2026-12-05" (FNV-1a). */
export function hashSeed(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Un generatore come Math.random, ma ripetibile (mulberry32): 32 bit di
 * stato, veloce, e abbastanza buono per mescolare un mazzo di carte.
 */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
