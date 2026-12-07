/* Motore di TRANS in JavaScript — porto fedele di trans/cards.py, trans/rules.py
 * e trans/engine.py.
 *
 * Serve alla versione peer-to-peer: su GitHub Pages non gira nessun processo,
 * quindi le regole devono stare nel browser di chi apre la stanza.
 *
 * Le carte sono stringhe ("AH", "10S", "2C"): stesso formato che il server
 * Python manda sul filo, cosi' la UI non distingue da dove arriva lo stato.
 *
 * L'unica fonte di verita' sulle regole restano i test Python. site/tests/
 * riesegue qui le partite registrate da quelli e pretende gli stessi punti.
 */

export const SUITS = ["H", "D", "C", "S"];
export const TRUMP_SUIT = "H";

const RANK_LABELS = { 11: "J", 12: "Q", 13: "K", 14: "A" };
const LABEL_RANKS = { J: 11, Q: 12, K: 13, A: 14 };
export const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

// Ordine di visualizzazione: briscola per prima.
const DISPLAY_ORDER = ["H", "S", "D", "C"];

export const SUIT_NAMES = { H: "cuori", D: "quadri", C: "fiori", S: "picche" };

/* ---------------------------------------------------------- carte speciali */

/**
 * Le carte speciali della "Partita speciale". Esistono solo li': il motore
 * Python non le conosce e le partite normali non le vedono mai.
 *
 *   Jolly  prende la presa; se ce n'e' piu' di uno, vince il primo giocato.
 *   Fuga   non prende mai, salvo una presa fatta solo di Fughe: allora la
 *          prende chi l'ha aperta.
 *   Matto  chi lo gioca sceglie se vale come Jolly o come Fuga.
 *
 * Si giocano sempre, anche quando si dovrebbe rispondere al seme; il seme da
 * seguire lo decide la prima carta normale della presa. Il codice e' "*",
 * tipo e copia: "*J1", "*F2", "*M1".
 */
export const Special = { JOLLY: "J", FUGA: "F", MATTO: "M" };
const SPECIAL_ORDER = [Special.JOLLY, Special.MATTO, Special.FUGA];
export const MAX_SPECIAL_COPIES = 4;

export function isSpecial(code) {
  return typeof code === "string" && code.charAt(0) === "*";
}

export function specialOf(code) {
  return isSpecial(code) ? code.charAt(1) : null;
}

export function rankOf(code) {
  if (isSpecial(code)) return 0;
  const label = code.slice(0, -1);
  return LABEL_RANKS[label] !== undefined ? LABEL_RANKS[label] : parseInt(label, 10);
}

/** Il seme; null per le carte speciali, che un seme non ce l'hanno. */
export function suitOf(code) {
  return isSpecial(code) ? null : code.slice(-1);
}

export function makeCode(rank, suit) {
  return (RANK_LABELS[rank] || String(rank)) + suit;
}

export function fullDeck() {
  const deck = [];
  for (const suit of DISPLAY_ORDER) {
    for (const rank of RANKS) deck.push(makeCode(rank, suit));
  }
  return deck;
}

/**
 * Il mazzo di una partita: le 52 carte, piu' le speciali se ci sono.
 * @param {Object|null} specials  copie per tipo, per esempio { J: 2, F: 2 }
 */
export function buildDeck(specials = null) {
  const deck = fullDeck();
  if (!specials) return deck;
  for (const [kind, count] of Object.entries(specials)) {
    if (!SPECIAL_ORDER.includes(kind) || !Number.isInteger(count) || count < 0 || count > MAX_SPECIAL_COPIES) {
      throw new Error(`carte speciali non valide: ${kind}=${count}`);
    }
    for (let i = 1; i <= count; i++) deck.push(`*${kind}${i}`);
  }
  return deck;
}

/** Chiave d'ordinamento in una presa: Jolly > briscola > seme di uscita > scarto > Fuga. */
export function trickKey(code, leadSuit, trump) {
  const special = specialOf(code);
  if (special === Special.JOLLY) return 1000;
  if (special === Special.FUGA) return -1;
  const suit = suitOf(code);
  const tier = trump && suit === trump ? 2 : suit === leadSuit ? 1 : 0;
  return tier * 100 + rankOf(code);
}

export function beats(card, other, leadSuit, trump) {
  return trickKey(card, leadSuit, trump) > trickKey(other, leadSuit, trump);
}

/** La carta come conta nella presa: il Matto vale per quello che ha scelto chi l'ha giocato. */
export function playKey(play, leadSuit, trump) {
  return trickKey(play.as ? "*" + play.as : play.card, leadSuit, trump);
}

/** Il seme da seguire: quello della prima carta normale della presa. */
export function leadOf(plays) {
  const first = plays.find((p) => !isSpecial(p.card));
  return first ? suitOf(first.card) : null;
}

/** Obbligo di rispondere al seme; se non ce l'hai, giochi quello che vuoi. Le speciali sempre. */
export function legalFrom(hand, lead) {
  if (!lead || !hand.some((c) => suitOf(c) === lead)) return [...hand];
  return hand.filter((c) => suitOf(c) === lead || isSpecial(c));
}

/** Indice del giocatore che vince una presa completa. */
export function trickWinner(plays, trump) {
  if (!plays.length) throw new Error("presa vuota");
  const lead = leadOf(plays);
  let best = plays[0];
  for (const play of plays.slice(1)) {
    if (playKey(play, lead, trump) > playKey(best, lead, trump)) best = play;
  }
  return best.player;
}

export function sortHand(codes) {
  return [...codes].sort((a, b) => {
    const sa = specialOf(a);
    const sb = specialOf(b);
    if (sa || sb) {
      // Le speciali in testa, sempre nello stesso ordine.
      if (!sa) return 1;
      if (!sb) return -1;
      return SPECIAL_ORDER.indexOf(sa) - SPECIAL_ORDER.indexOf(sb) || (a < b ? -1 : a > b ? 1 : 0);
    }
    const bySuit = DISPLAY_ORDER.indexOf(suitOf(a)) - DISPLAY_ORDER.indexOf(suitOf(b));
    return bySuit !== 0 ? bySuit : rankOf(b) - rankOf(a);
  });
}

export function shuffle(items, random = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function deal(nPlayers, cardsEach, random = Math.random, source = fullDeck()) {
  if (nPlayers * cardsEach > source.length) {
    throw new Error(`servono ${nPlayers * cardsEach} carte ma il mazzo ne ha ${source.length}`);
  }
  const deck = shuffle(source, random);
  const hands = [];
  for (let i = 0; i < nPlayers; i++) {
    hands.push(sortHand(deck.slice(i * cardsEach, (i + 1) * cardsEach)));
  }
  return hands;
}

/* ------------------------------------------------------------------ regole */

export const RoundKind = {
  NORMAL: "normal",
  NO_TRUMP: "no_trump",
  BLIND: "blind",
  MISERE: "misere",
};

const KIND_LABELS = {
  normal: "Normale",
  no_trump: "NO BRISCOLA",
  blind: "BUIO",
  misere: "A PERDERE",
};

export const SPECIAL_ROUND_CARDS = 7;
export const MAX_NORMAL_CARDS = 7;
const SPECIAL_SEQUENCE = [RoundKind.NO_TRUMP, RoundKind.BLIND, RoundKind.MISERE];

export const HIT_BASE = 10;
export const HIT_PER_TRICK = 5;
export const MISS_PER_TRICK = 1;
export const MISERE_PER_TRICK = -5;
export const MISERE_SWEEP_BONUS = 35;

export const MIN_PLAYERS = 2;
// Il tetto lo decide il mazzo: la mano piu' lunga e' di 7 carte, e 7 giocatori
// ne consumano 49 delle 52. In otto non ci si sta.
export const MAX_PLAYERS = Math.floor(52 / MAX_NORMAL_CARDS);

function roundSpec(number, cards, kind) {
  return {
    number,
    cards,
    kind,
    kindLabel: KIND_LABELS[kind],
    trump: kind === RoundKind.NO_TRUMP ? null : TRUMP_SUIT,
    hasBidding: kind !== RoundKind.MISERE,
    blindBidding: kind === RoundKind.BLIND,
    title: kind === RoundKind.NORMAL ? `${cards} carte` : `${KIND_LABELS[kind]} · ${cards} carte`,
  };
}

/**
 * Veloce (10): 7,6,5,4,3,2,1 + NO BRISCOLA, BUIO, A PERDERE.
 * Lunga  (20): come sopra, poi la risalita 1..7 e di nuovo i tre speciali.
 */
export function buildSchedule(mode) {
  const plan = [];
  for (let n = MAX_NORMAL_CARDS; n >= 1; n--) plan.push([n, RoundKind.NORMAL]);
  for (const kind of SPECIAL_SEQUENCE) plan.push([SPECIAL_ROUND_CARDS, kind]);
  if (mode === "long") {
    for (let n = 1; n <= MAX_NORMAL_CARDS; n++) plan.push([n, RoundKind.NORMAL]);
    for (const kind of SPECIAL_SEQUENCE) plan.push([SPECIAL_ROUND_CARDS, kind]);
  }
  return plan.map(([cards, kind], i) => roundSpec(i + 1, cards, kind));
}

/**
 * Una sequenza di round scelta a mano, per le missioni della campagna: per
 * esempio tre round BUIO di fila. Solo il motore JS la conosce: le partite
 * normali usano buildSchedule, identica a quella di trans/engine.py.
 *
 * @param {Array} plan  coppie [carte, tipo], con tipo fra i valori di RoundKind
 */
export function customSchedule(plan) {
  if (!Array.isArray(plan) || plan.length === 0) throw new Error("schedule vuoto");
  const kinds = new Set(Object.values(RoundKind));
  return plan.map((entry, i) => {
    const [cards, kind] = Array.isArray(entry) ? entry : [];
    if (!Number.isInteger(cards) || cards < 1 || cards > MAX_NORMAL_CARDS || !kinds.has(kind)) {
      throw new Error(`round non valido nello schedule: ${JSON.stringify(entry)}`);
    }
    return roundSpec(i + 1, cards, kind);
  });
}

export const MODE_LABELS = {
  fast: "Partita veloce (10 round)",
  long: "Partita lunga (20 round)",
};

/* ------------------------------------------------------------ modificatori */

/**
 * I modificatori della "Partita speciale": al massimo uno per round, mai
 * sommati. Come le carte speciali, il motore Python non li conosce.
 *
 *   trump_S, trump_D, trump_C  la briscola del round e' picche, quadri o fiori
 *   double       doppia posta: chi centra la dichiarazione prende il doppio
 *   no_hook      senza l'impiccato: chi chiude il giro dichiara quello che vuole
 *   first_last   la prima e l'ultima presa del round valgono 5 punti in piu',
 *                ma solo a chi centra anche la dichiarazione: se no il premio
 *                andrebbe a chi ha le carte, non a chi gioca meglio
 *   hidden_bids  le dichiarazioni degli altri restano coperte fino a fine round;
 *                niente impiccato, che a chi chiude il giro svelerebbe la somma
 */
export const MODIFIERS = ["trump_S", "trump_D", "trump_C", "double", "no_hook", "first_last", "hidden_bids"];
export const FIRST_LAST_BONUS = 5;

/** Il modificatore ha senso in questo round? */
export function modifierFits(spec, id) {
  if (id === null) return true;
  if (typeof id !== "string" || !MODIFIERS.includes(id)) return false;
  if (id.startsWith("trump_")) return spec.trump !== null;
  // double, no_hook, hidden_bids e first_last: servono le dichiarazioni
  if (id === "first_last") return spec.hasBidding && spec.cards >= 2;
  return spec.hasBidding;
}

function applyModifiers(schedule, modifiers) {
  if (!Array.isArray(modifiers) || modifiers.length !== schedule.length) {
    throw new Error("serve un modificatore (o null) per ogni round");
  }
  return schedule.map((spec, i) => {
    const id = modifiers[i] === undefined ? null : modifiers[i];
    if (!modifierFits(spec, id)) throw new Error(`modificatore non valido nel round ${spec.number}: ${id}`);
    if (id === null) return spec;
    return { ...spec, modifier: id, trump: id.startsWith("trump_") ? id.slice(6) : spec.trump };
  });
}

/**
 * I modificatori di una partita: per ogni round, con probabilita' `chance`,
 * uno a caso fra quelli del mazzo scelto che hanno senso li'.
 */
export function drawModifiers(schedule, pool, chance, random = Math.random) {
  return schedule.map((spec) => {
    const fits = pool.filter((id) => modifierFits(spec, id));
    if (!fits.length || random() >= chance) return null;
    return fits[Math.floor(random() * fits.length)];
  });
}

/**
 * A PERDERE: -5 per presa, ma chi le prende tutte ribalta il round e incassa
 * +35. Dichiarazione centrata: 10 + 5 per presa dichiarata. Dichiarazione
 * sbagliata: 1 punto per presa fatta.
 *
 * `cards` e' il numero di prese in palio: serve a riconoscere l'en plein.
 */
export function scoreRound(kind, bid, tricks, cards) {
  if (kind === RoundKind.MISERE) {
    if (tricks === cards) return MISERE_SWEEP_BONUS;
    // Senza il caso a zero, -5 * 0 darebbe -0: legale ma brutto da leggere.
    return tricks === 0 ? 0 : MISERE_PER_TRICK * tricks;
  }
  if (bid !== null && bid !== undefined && bid === tricks) return HIT_BASE + HIT_PER_TRICK * bid;
  return MISS_PER_TRICK * tricks;
}

/* ------------------------------------------------------------------ partita */

export const Phase = {
  BIDDING: "bidding",
  PLAYING: "playing",
  ROUND_OVER: "round_over",
  GAME_OVER: "game_over",
};

export class IllegalMove extends Error {}

export class Game {
  /**
   * @param {Array} players  {id, name, isBot, botLevel}
   * @param {Object} options  mode, schedule, dealer, forbidExactTotal, random, dealFn;
   *   per la Partita speciale anche specials ({ J: 2, F: 2 }) e modifiers
   *   (un id di MODIFIERS o null per ogni round)
   */
  constructor(players, options = {}) {
    if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
      throw new Error(`servono da ${MIN_PLAYERS} a ${MAX_PLAYERS} giocatori`);
    }
    if (new Set(players.map((p) => p.id)).size !== players.length) {
      throw new Error("id giocatori duplicati");
    }

    this.players = players.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: !!p.isBot,
      botLevel: p.botLevel || "normale",
      score: 0,
      hand: [],
      bid: null,
      tricks: 0,
    }));
    this.mode = options.mode || "fast";
    // La campagna sceglie i suoi round; le partite normali sono le due di sempre.
    this.schedule = options.schedule ? customSchedule(options.schedule) : buildSchedule(this.mode);
    // Partita speciale: un modificatore (o nessuno) per round, e le carte in piu' nel mazzo.
    if (options.modifiers) this.schedule = applyModifiers(this.schedule, options.modifiers);
    this.specials = options.specials || null;
    this.deck = buildDeck(this.specials);
    this.random = options.random || Math.random;
    // dealFn esiste per i test: permette di rigiocare mani gia' distribuite.
    this.dealFn = options.dealFn || ((n, cards) => deal(n, cards, this.random, this.deck));
    // Regola dell'impiccato, attiva come nel motore Python.
    this.forbidExactTotal = options.forbidExactTotal !== false;

    this.roundIndex = 0;
    this.dealer = (options.dealer || 0) % this.players.length;
    this.turn = 0;
    this.phase = Phase.BIDDING;
    this.currentTrick = [];
    this.lastTrick = null;
    this.playedCards = [];
    this.results = [];
    this.log = [];
    // Ogni presa della partita, in ordine: { round, plays, winner }. Serve ai
    // compiti delle missioni (chi ha preso quale carta) e al premio della
    // prima e ultima presa.
    this.history = [];

    this._startRound();
  }

  get n() {
    return this.players.length;
  }

  get spec() {
    return this.schedule[this.roundIndex];
  }

  get trump() {
    return this.spec.trump;
  }

  get isOver() {
    return this.phase === Phase.GAME_OVER;
  }

  get leadSuit() {
    return leadOf(this.currentTrick);
  }

  /** Il modificatore del round in corso, o null. */
  get modifier() {
    return this.spec.modifier || null;
  }

  /** Le dichiarazioni degli altri sono coperte (fino a fine round)? */
  get bidsHidden() {
    return this.modifier === "hidden_bids" && (this.phase === Phase.BIDDING || this.phase === Phase.PLAYING);
  }

  indexOf(playerId) {
    const i = this.players.findIndex((p) => p.id === playerId);
    if (i < 0) throw new Error(`giocatore sconosciuto: ${playerId}`);
    return i;
  }

  currentActor() {
    return this.phase === Phase.BIDDING || this.phase === Phase.PLAYING ? this.turn : null;
  }

  handVisibleToOwner() {
    return !(this.spec.blindBidding && this.phase === Phase.BIDDING);
  }

  _log(message) {
    this.log.push(message);
    if (this.log.length > 200) this.log = this.log.slice(-200);
  }

  _startRound() {
    const spec = this.spec;
    const hands = this.dealFn(this.n, spec.cards);
    this.players.forEach((player, i) => {
      player.hand = [...hands[i]];
      player.bid = null;
      player.tricks = 0;
    });
    this.currentTrick = [];
    this.lastTrick = null;
    this.playedCards = [];
    this.turn = (this.dealer + 1) % this.n;
    this.phase = spec.hasBidding ? Phase.BIDDING : Phase.PLAYING;
    this._log(`Round ${spec.number}/${this.schedule.length} — ${spec.title}`);
    if (!spec.hasBidding) this._log("A PERDERE: nessuna dichiarazione, ogni presa vale -5.");
  }

  /* ---------------------------------------------------------- dichiarazioni */

  /** La dichiarazione vietata a chi chiude il giro: quella che pareggia il conto. */
  forbiddenBid(playerIndex) {
    if (!this.forbidExactTotal || playerIndex !== this.dealer) return null;
    // Senza impiccato per scelta, o perche' le dichiarazioni sono coperte.
    if (this.modifier === "no_hook" || this.modifier === "hidden_bids") return null;
    const declared = this.players.reduce((sum, p) => sum + (p.bid === null ? 0 : p.bid), 0);
    const forbidden = this.spec.cards - declared;
    return forbidden >= 0 && forbidden <= this.spec.cards ? forbidden : null;
  }

  legalBids(playerIndex) {
    if (this.phase !== Phase.BIDDING || playerIndex !== this.turn) return [];
    const forbidden = this.forbiddenBid(playerIndex);
    const options = [];
    for (let b = 0; b <= this.spec.cards; b++) if (b !== forbidden) options.push(b);
    return options;
  }

  placeBid(playerId, value) {
    const idx = this.indexOf(playerId);
    if (this.phase !== Phase.BIDDING) throw new IllegalMove("non e' il momento di dichiarare");
    if (idx !== this.turn) throw new IllegalMove("non e' il tuo turno di dichiarare");
    if (value === this.forbiddenBid(idx)) {
      throw new IllegalMove(
        `chiudi tu il giro: con ${value} la somma farebbe esattamente ${this.spec.cards}, e non e' permesso`
      );
    }
    if (!this.legalBids(idx).includes(value)) {
      throw new IllegalMove(`dichiarazione non valida: ${value}`);
    }

    const player = this.players[idx];
    player.bid = value;
    // Con le dichiarazioni coperte il diario non dice i numeri: li vede chiunque.
    if (this.modifier === "hidden_bids") this._log(`${player.name} ha dichiarato.`);
    else this._log(`${player.name} dichiara ${value}.`);

    if (this.players.every((p) => p.bid !== null)) {
      this.phase = Phase.PLAYING;
      this.turn = (this.dealer + 1) % this.n;
      const total = this.players.reduce((s, p) => s + p.bid, 0);
      if (this.modifier === "hidden_bids") this._log("Dichiarazioni chiuse: restano coperte fino a fine round.");
      else this._log(`Dichiarazioni chiuse: ${total} prese dichiarate su ${this.spec.cards}.`);
    } else {
      this.turn = (this.turn + 1) % this.n;
    }
  }

  /* ---------------------------------------------------------------- gioco */

  /** Obbligo di rispondere al seme; se non ce l'hai, giochi quello che vuoi. */
  legalCards(playerIndex) {
    if (this.phase !== Phase.PLAYING || playerIndex !== this.turn) return [];
    return legalFrom(this.players[playerIndex].hand, this.leadSuit);
  }

  /** @param {string|null} as  solo per il Matto: Special.JOLLY o Special.FUGA */
  playCard(playerId, card, as = null) {
    const idx = this.indexOf(playerId);
    if (this.phase !== Phase.PLAYING) throw new IllegalMove("non e' il momento di giocare una carta");
    if (idx !== this.turn) throw new IllegalMove("non e' il tuo turno");
    const player = this.players[idx];
    if (!player.hand.includes(card)) throw new IllegalMove(`non hai ${card} in mano`);
    if (!this.legalCards(idx).includes(card)) {
      const lead = this.leadSuit;
      throw new IllegalMove(lead ? `devi rispondere a ${SUIT_NAMES[lead]}` : "carta non giocabile");
    }
    const matto = specialOf(card) === Special.MATTO;
    if (matto && as !== Special.JOLLY && as !== Special.FUGA) {
      throw new IllegalMove("il Matto vale come Jolly o come Fuga: scegli tu");
    }

    player.hand.splice(player.hand.indexOf(card), 1);
    this.currentTrick.push(matto ? { player: idx, card, as } : { player: idx, card });
    this.playedCards.push(card);
    this._log(`${player.name} gioca ${card}.`);

    if (this.currentTrick.length === this.n) this._resolveTrick();
    else this.turn = (this.turn + 1) % this.n;
  }

  _resolveTrick() {
    const winner = trickWinner(this.currentTrick, this.trump);
    this.players[winner].tricks += 1;
    this.lastTrick = { plays: [...this.currentTrick], winner };
    this.history.push({ round: this.roundIndex, plays: this.lastTrick.plays, winner });
    this._log(`Presa a ${this.players[winner].name}.`);
    this.currentTrick = [];
    this.turn = winner;
    if (!this.players.some((p) => p.hand.length)) this._endRound();
  }

  /** Punti in piu' del round per giocatore: oggi solo la prima e l'ultima presa, a chi centra. */
  _roundBonus() {
    const bonus = new Array(this.n).fill(0);
    if (this.modifier !== "first_last") return bonus;
    const tricks = this.history.filter((t) => t.round === this.roundIndex);
    for (const trick of [tricks[0], tricks[tricks.length - 1]]) {
      const player = this.players[trick.winner];
      if (player.bid === player.tricks) bonus[trick.winner] += FIRST_LAST_BONUS;
    }
    return bonus;
  }

  _endRound() {
    const spec = this.spec;
    const bonus = this._roundBonus();
    const rows = this.players.map((player, i) => {
      let delta = scoreRound(spec.kind, player.bid, player.tricks, spec.cards);
      if (spec.modifier === "double" && player.bid === player.tricks) delta *= 2;
      delta += bonus[i];
      player.score += delta;
      const row = {
        player_id: player.id,
        name: player.name,
        bid: player.bid,
        tricks: player.tricks,
        delta,
        total: player.score,
      };
      // Solo con la prima e ultima presa: quanto del delta viene dal premio.
      if (spec.modifier === "first_last") row.bonus = bonus[i];
      return row;
    });
    this.results.push({ roundNumber: spec.number, kind: spec.kind, rows });
    this.phase = Phase.ROUND_OVER;
    const summary = rows.map((r) => `${r.name} ${r.delta >= 0 ? "+" : ""}${r.delta}`).join(", ");
    this._log(`Fine round ${spec.number}: ${summary}.`);
  }

  advanceRound() {
    if (this.phase !== Phase.ROUND_OVER) throw new IllegalMove("il round non e' finito");
    if (this.roundIndex + 1 >= this.schedule.length) {
      this.phase = Phase.GAME_OVER;
      this._log(`Partita finita. Vince ${this.winnerNames()}.`);
      return;
    }
    this.roundIndex += 1;
    this.dealer = (this.dealer + 1) % this.n;
    this._startRound();
  }

  standings() {
    return [...this.players].sort((a, b) => b.score - a.score);
  }

  winnerNames() {
    const best = Math.max(...this.players.map((p) => p.score));
    const names = this.players.filter((p) => p.score === best).map((p) => p.name);
    return `${names.join(" e ")} (${best} punti)`;
  }

  /* -------------------------------------------------------------- snapshot */

  /** Stesso formato del server Python: la UI non sa da dove arriva. */
  snapshot(viewerId) {
    let viewer = null;
    if (viewerId) {
      const i = this.players.findIndex((p) => p.id === viewerId);
      if (i >= 0) viewer = i;
    }
    const spec = this.spec;
    const actor = this.currentActor();

    let hand = [];
    let legalCards = [];
    let legalBids = [];
    let forbiddenBid = null;
    if (viewer !== null) {
      if (this.handVisibleToOwner()) hand = sortHand(this.players[viewer].hand);
      legalCards = this.legalCards(viewer);
      legalBids = this.legalBids(viewer);
      forbiddenBid = this.forbiddenBid(viewer);
    }

    const round = {
      number: spec.number,
      total: this.schedule.length,
      cards: spec.cards,
      kind: spec.kind,
      kind_label: spec.kindLabel,
      title: spec.title,
      trump: spec.trump,
      blind: spec.blindBidding,
      has_bidding: spec.hasBidding,
    };
    // Campo solo della Partita speciale: lo stato delle partite normali resta
    // identico a quello del server Python.
    if (spec.modifier) round.modifier = spec.modifier;
    const hidden = this.bidsHidden;

    return {
      phase: this.phase,
      mode: this.mode,
      round,
      players: this.players.map((p, i) => {
        const row = {
          id: p.id,
          name: p.name,
          is_bot: p.isBot,
          bot_level: p.isBot ? p.botLevel : null,
          score: p.score,
          bid: p.bid,
          tricks: p.tricks,
          cards_left: p.hand.length,
          is_dealer: i === this.dealer,
          is_turn: actor === i,
        };
        // Dichiarazioni coperte: degli altri si sa solo se hanno gia' dichiarato.
        if (hidden && i !== viewer) {
          row.bid_hidden = p.bid !== null;
          row.bid = null;
        }
        return row;
      }),
      you: viewer,
      hand,
      hand_hidden: viewer !== null && !this.handVisibleToOwner(),
      legal_cards: legalCards,
      legal_bids: legalBids,
      forbidden_bid: forbiddenBid,
      trick: this.currentTrick.map((p) => (p.as ? { player: p.player, card: p.card, as: p.as } : { player: p.player, card: p.card })),
      lead_suit: this.leadSuit,
      last_trick: this.lastTrick,
      last_result: this.results.length
        ? {
            round: this.results[this.results.length - 1].roundNumber,
            rows: this.results[this.results.length - 1].rows,
          }
        : null,
      standings: this.standings().map((p) => ({ id: p.id, name: p.name, score: p.score })),
      // Niente calendario e niente carte uscite: la UI non li usa, e
      // viaggiavano a ogni mossa. Via relay ogni byte si paga.
      round_index: this.roundIndex,
      log: this.log.slice(-40),
      winner: this.isOver ? this.winnerNames() : null,
    };
  }
}
