/* I premi della campagna che si vedono al tavolo: il titolo sotto il nome e il
 * colore del tavolo (quello di chi lo crea).
 *
 * Al tavolo viaggiano solo questi id: il testo lo scrive ogni client nella sua
 * lingua, e un id sconosciuto viene scartato. Cosi' un ospite non puo' far
 * comparire testo suo sotto il proprio nome. Stessa lista in server/room.py
 * (tests/test_server.py controlla che coincidano).
 *
 * I dorsi delle carte non sono qui: si vedono solo sul proprio schermo.
 */

export const TITLES = ["circolo", "campione", "maestro", "leggenda"];
export const FELTS = ["notte", "bordeaux", "oro"];

/** Tiene solo i campi noti con valori noti; tutto il resto sparisce. */
export function cleanLook(raw) {
  const look = {};
  if (raw && typeof raw === "object") {
    if (TITLES.includes(raw.title)) look.title = raw.title;
    if (FELTS.includes(raw.felt)) look.felt = raw.felt;
  }
  return look;
}
