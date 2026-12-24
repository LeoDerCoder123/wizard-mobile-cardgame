import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUITS,
  CARD_TYPES,
  createDeck,
  shuffleDeck,
  computeMaxRounds,
  determineTrumpFromRemaining,
  startGame,
  applyChooseTrump,
  getForbiddenBid,
  applyBid,
  determineLeadSuit,
  getLegalCards,
  determineTrickWinner,
  calculateRoundPoints,
  applyPlayCard,
  advanceAfterTrickPause,
  startNextRound,
  endGameEarly,
  resetForNewGame,
} from '../src/engine.js';

function createPrng(seed = 123456789) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeLobbyState(playerCount = 4, settings = {}) {
  const players = Array.from({ length: playerCount }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Spieler ${i + 1}`,
    seatIndex: i,
    isHost: i === 0,
    isBot: false,
    connected: true,
    lastSeen: 0,
    bid: null,
    tricksWon: 0,
    totalScore: 0,
  }));
  const hands = {};
  for (const p of players) {
    hands[p.id] = [];
  }
  return {
    gameId: 1,
    phase: 'LOBBY',
    settings: {
      durationMode: 'original',
      plusMinusOne: false,
      ...settings,
    },
    round: 0,
    maxRounds: 0,
    dealerIndex: null,
    currentTurnIndex: null,
    trickNumber: 0,
    trickLeaderIndex: null,
    trumpCard: null,
    trumpSuit: null,
    currentTrick: [],
    lastTrickResult: null,
    trickPauseUntil: null,
    truthBlock: [],
    winners: [],
    lastEvent: null,
    players,
    hands,
    deck: [],
  };
}

function applyAction(fn, state, ...args) {
  const res = fn(state, ...args);
  if (res && typeof res === 'object' && 'state' in res) {
    if (res.error || res.ok === false) {
      throw new Error(res.error || 'Action rejected');
    }
    return res.state;
  }
  if (res && typeof res === 'object' && res.error) {
    throw new Error(res.error);
  }
  return res ?? state;
}

function assertRejected(fn, msg) {
  let threw = false;
  let res;
  try {
    res = fn();
  } catch {
    threw = true;
  }
  if (threw) return;
  if (res && typeof res === 'object' && (res.ok === false || Boolean(res.error))) {
    return;
  }
  assert.fail(msg || 'Expected action to be rejected');
}

function findSeedForStartPhase(playerCount, targetPhase, targetTrumpType = null) {
  for (let seed = 1; seed <= 500; seed += 1) {
    const candidate = applyAction(startGame, makeLobbyState(playerCount), createPrng(seed));
    if (
      candidate.phase === targetPhase &&
      (targetTrumpType === null || candidate.trumpCard?.type === targetTrumpType)
    ) {
      return seed;
    }
  }
  assert.fail(`Could not find deterministic seed for phase=${targetPhase}, trumpType=${targetTrumpType}`);
}

const card = {
  num: (suit, value) => ({ id: `${suit}-${value}`, type: CARD_TYPES.NUMBER, suit, value }),
  wiz: (n = 1) => ({ id: `W${n}`, type: CARD_TYPES.WIZARD, suit: null, value: null }),
  jes: (n = 1) => ({ id: `J${n}`, type: CARD_TYPES.JESTER, suit: null, value: null }),
};

// 1. Deck & Fisher-Yates Shuffle
test('createDeck produces exactly 60 unique cards (52 NUMBER, 4 WIZARD, 4 JESTER)', () => {
  assert.deepEqual(SUITS, ['blue', 'green', 'red', 'yellow']);
  assert.deepEqual(CARD_TYPES, { NUMBER: 'NUMBER', WIZARD: 'WIZARD', JESTER: 'JESTER' });

  const deck = createDeck();
  assert.equal(deck.length, 60);

  const ids = new Set(deck.map((c) => c.id));
  assert.equal(ids.size, 60);

  const numbers = deck.filter((c) => c.type === 'NUMBER');
  const wizards = deck.filter((c) => c.type === 'WIZARD');
  const jesters = deck.filter((c) => c.type === 'JESTER');

  assert.equal(numbers.length, 52);
  assert.equal(wizards.length, 4);
  assert.equal(jesters.length, 4);

  for (const suit of SUITS) {
    const suitCards = numbers.filter((c) => c.suit === suit).map((c) => c.value).sort((a, b) => a - b);
    assert.deepEqual(suitCards, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    for (const v of suitCards) {
      assert.ok(ids.has(`${suit}-${v}`));
    }
  }

  assert.deepEqual(wizards.map((c) => c.id).sort(), ['W1', 'W2', 'W3', 'W4']);
  for (const w of wizards) {
    assert.equal(w.suit, null);
    assert.equal(w.value, null);
  }

  assert.deepEqual(jesters.map((c) => c.id).sort(), ['J1', 'J2', 'J3', 'J4']);
  for (const j of jesters) {
    assert.equal(j.suit, null);
    assert.equal(j.value, null);
  }

  assert.deepEqual(createDeck(), deck);
});

test('shuffleDeck implements deterministic, non-mutating, unbiased Fisher-Yates shuffle', () => {
  const base = createDeck();
  const snapshot = base.map((c) => ({ ...c }));

  // rng returning ~1 keeps every element in place (j === i)
  const identityShuffle = shuffleDeck(base, () => 0.999999999);
  assert.notEqual(identityShuffle, base);
  assert.deepEqual(base, snapshot, 'input deck must not be mutated');
  assert.deepEqual(identityShuffle, base);

  // rng returning 0 swaps index i with 0 at each step -> rotates deck[0] to index 59
  const zeroShuffle = shuffleDeck(base, () => 0);
  assert.equal(zeroShuffle.length, 60);
  assert.deepEqual(
    zeroShuffle.map((c) => c.id),
    [...base.slice(1).map((c) => c.id), base[0].id],
  );

  // Deterministic PRNG repeatability
  const s1 = shuffleDeck(base, createPrng(42));
  const s2 = shuffleDeck(base, createPrng(42));
  const s3 = shuffleDeck(base, createPrng(99));
  assert.deepEqual(s1, s2);
  assert.notDeepEqual(s1, s3);
  assert.equal(new Set(s1.map((c) => c.id)).size, 60);

  // Statistical uniformity check on 6-card mini-deck (6000 trials -> expected 1000 per slot)
  const mini = base.slice(0, 6);
  const counts = Array.from({ length: 6 }, () => new Array(6).fill(0));
  const rng = createPrng(777);
  for (let t = 0; t < 6000; t += 1) {
    const shuffled = shuffleDeck(mini, rng);
    shuffled.forEach((c, pos) => {
      const origIdx = mini.findIndex((m) => m.id === c.id);
      counts[origIdx][pos] += 1;
    });
  }
  for (let r = 0; r < 6; r += 1) {
    for (let c = 0; c < 6; c += 1) {
      assert.ok(
        counts[r][c] > 850 && counts[r][c] < 1150,
        `expected unbiased count near 1000 at [${r}][${c}], got ${counts[r][c]}`,
      );
    }
  }
});

// 2. Player Counts, computeMaxRounds, startGame & Dealer Rotation
test('computeMaxRounds validates player count 3..6 and duration modes', () => {
  assert.equal(computeMaxRounds(3, 'original'), 20);
  assert.equal(computeMaxRounds(4, 'original'), 15);
  assert.equal(computeMaxRounds(5, 'original'), 12);
  assert.equal(computeMaxRounds(6, 'original'), 10);

  for (const n of [3, 4, 5, 6]) {
    assert.equal(computeMaxRounds(n, 'short5'), 5);
    assert.equal(computeMaxRounds(n, 'short10'), 10);
  }

  for (const bad of [0, 1, 2, 7, 3.5, -4]) {
    assert.throws(() => computeMaxRounds(bad, 'original'));
  }
});

test('startGame validates LOBBY and 3..6 players, picks random dealer, deals 1 card, determines trump', () => {
  assertRejected(() => startGame(makeLobbyState(2), createPrng(1)), 'rejects <3 players');
  assertRejected(() => startGame(makeLobbyState(7), createPrng(1)), 'rejects >6 players');

  const alreadyPlaying = { ...makeLobbyState(4), phase: 'BIDDING' };
  assertRejected(() => startGame(alreadyPlaying, createPrng(1)), 'rejects non-LOBBY');

  for (const n of [3, 4, 5, 6]) {
    const lowDealerState = applyAction(startGame, makeLobbyState(n), () => 0);
    assert.equal(lowDealerState.dealerIndex, 0);
    assert.equal(lowDealerState.round, 1);
    assert.equal(lowDealerState.maxRounds, 60 / n);

    const highDealerState = applyAction(startGame, makeLobbyState(n), () => 0.999999);
    assert.equal(highDealerState.dealerIndex, n - 1);
    assert.equal(highDealerState.phase, 'BIDDING');
    assert.equal(highDealerState.trumpCard.type, 'NUMBER');
    assert.equal(highDealerState.trumpSuit, highDealerState.trumpCard.suit);
    assert.equal(highDealerState.currentTurnIndex, 0); // (n - 1 + 1) % n

    const seenIds = new Set();
    for (const p of highDealerState.players) {
      assert.equal(highDealerState.hands[p.id].length, 1);
      assert.equal(p.bid, null);
      assert.equal(p.tricksWon, 0);
      assert.equal(p.totalScore, 0);
      seenIds.add(highDealerState.hands[p.id][0].id);
    }
    assert.equal(seenIds.size, n);
    assert.ok(!seenIds.has(highDealerState.trumpCard.id));
  }
});

// 3. Trump Determination & CHOOSE_TRUMP
test('determineTrumpFromRemaining handles NUMBER, JESTER, WIZARD, and empty deck', () => {
  const numRes = determineTrumpFromRemaining([card.num('green', 8), card.wiz(1)]);
  assert.equal(numRes.trumpCard.id, 'green-8');
  assert.equal(numRes.trumpSuit, 'green');
  assert.equal(numRes.nextPhase, 'BIDDING');

  const jesRes = determineTrumpFromRemaining([card.jes(2), card.num('blue', 1)]);
  assert.equal(jesRes.trumpCard.id, 'J2');
  assert.equal(jesRes.trumpSuit, null);
  assert.equal(jesRes.nextPhase, 'BIDDING');

  const wizRes = determineTrumpFromRemaining([card.wiz(3), card.num('red', 12)]);
  assert.equal(wizRes.trumpCard.id, 'W3');
  assert.equal(wizRes.trumpSuit, null);
  assert.equal(wizRes.nextPhase, 'CHOOSE_TRUMP');

  const emptyRes = determineTrumpFromRemaining([]);
  assert.equal(emptyRes.trumpCard, null);
  assert.equal(emptyRes.trumpSuit, null);
  assert.equal(emptyRes.nextPhase, 'BIDDING');
});

test('CHOOSE_TRUMP forces dealer to pick one of 4 suits and rejects invalid choices or non-dealer', () => {
  const seed = findSeedForStartPhase(4, 'CHOOSE_TRUMP', 'WIZARD');
  let state = applyAction(startGame, makeLobbyState(4), createPrng(seed));
  assert.equal(state.phase, 'CHOOSE_TRUMP');
  assert.equal(state.trumpSuit, null);
  assert.equal(state.currentTurnIndex, state.dealerIndex);

  const nonDealer = (state.dealerIndex + 1) % 4;
  assertRejected(() => applyChooseTrump(state, nonDealer, 'blue'), 'non-dealer rejected');
  assertRejected(() => applyChooseTrump(state, state.dealerIndex, null), 'null suit rejected');
  assertRejected(() => applyChooseTrump(state, state.dealerIndex, 'purple'), 'invalid suit rejected');

  state = applyAction(applyChooseTrump, state, state.dealerIndex, 'red');
  assert.equal(state.phase, 'BIDDING');
  assert.equal(state.trumpSuit, 'red');
  assert.equal(state.currentTurnIndex, (state.dealerIndex + 1) % 4);

  // Choosing trump again in BIDDING must fail
  assertRejected(() => applyChooseTrump(state, state.dealerIndex, 'blue'));
});

test('startGame handles JESTER trump (no trump, enters BIDDING)', () => {
  const seed = findSeedForStartPhase(4, 'BIDDING', 'JESTER');
  const state = applyAction(startGame, makeLobbyState(4), createPrng(seed));
  assert.equal(state.phase, 'BIDDING');
  assert.equal(state.trumpCard.type, 'JESTER');
  assert.equal(state.trumpSuit, null);
  assert.equal(state.currentTurnIndex, (state.dealerIndex + 1) % 4);
});

// 4. determineLeadSuit & getLegalCards
test('determineLeadSuit covers all edge cases', () => {
  assert.equal(determineLeadSuit([]), null);
  assert.equal(determineLeadSuit([{ playerIndex: 0, card: card.jes(1) }]), null);
  assert.equal(
    determineLeadSuit([
      { playerIndex: 0, card: card.jes(1) },
      { playerIndex: 1, card: card.jes(2) },
    ]),
    null,
  );
  assert.equal(determineLeadSuit([{ playerIndex: 0, card: card.wiz(1) }]), null);
  assert.equal(
    determineLeadSuit([
      { playerIndex: 0, card: card.wiz(1) },
      { playerIndex: 1, card: card.num('blue', 9) },
    ]),
    null,
  );
  assert.equal(
    determineLeadSuit([
      { playerIndex: 0, card: card.jes(1) },
      { playerIndex: 1, card: card.wiz(2) },
      { playerIndex: 2, card: card.num('red', 10) },
    ]),
    null,
  );
  assert.equal(
    determineLeadSuit([
      { playerIndex: 0, card: card.num('green', 4) },
      { playerIndex: 1, card: card.wiz(1) },
      { playerIndex: 2, card: card.num('red', 12) },
    ]),
    'green',
  );
  assert.equal(
    determineLeadSuit([
      { playerIndex: 0, card: card.jes(1) },
      { playerIndex: 1, card: card.jes(2) },
      { playerIndex: 2, card: card.num('yellow', 7) },
    ]),
    'yellow',
  );
});

test('getLegalCards enforces suit following and special cards', () => {
  const handWithBlue = [
    card.num('blue', 3),
    card.num('blue', 11),
    card.num('red', 13), // e.g. trump suit, must NOT be playable when blue is led & present
    card.num('green', 7),
    card.wiz(1),
    card.jes(2),
  ];

  // Empty trick -> all playable
  assert.equal(getLegalCards(handWithBlue, []).length, handWithBlue.length);

  // Wizard first -> all playable
  assert.equal(
    getLegalCards(handWithBlue, [{ playerIndex: 0, card: card.wiz(2) }]).length,
    handWithBlue.length,
  );

  // Jester + Wizard -> all playable
  assert.equal(
    getLegalCards(handWithBlue, [
      { playerIndex: 0, card: card.jes(1) },
      { playerIndex: 1, card: card.wiz(2) },
    ]).length,
    handWithBlue.length,
  );

  // Only Jesters -> all playable
  assert.equal(
    getLegalCards(handWithBlue, [
      { playerIndex: 0, card: card.jes(1) },
      { playerIndex: 1, card: card.jes(3) },
    ]).length,
    handWithBlue.length,
  );

  // Number + Wizard -> lead suit locked to blue; red trump blocked, Wizards & Jesters allowed
  const legalAfterNumWiz = getLegalCards(handWithBlue, [
    { playerIndex: 0, card: card.num('blue', 9) },
    { playerIndex: 1, card: card.wiz(2) },
  ]);
  assert.deepEqual(
    legalAfterNumWiz.map((c) => c.id).sort(),
    ['J2', 'W1', 'blue-11', 'blue-3'],
  );

  // Jester + Jester + Number -> lead suit is blue
  const legalAfterJesJesNum = getLegalCards(handWithBlue, [
    { playerIndex: 0, card: card.jes(1) },
    { playerIndex: 1, card: card.jes(3) },
    { playerIndex: 2, card: card.num('blue', 1) },
  ]);
  assert.deepEqual(
    legalAfterJesJesNum.map((c) => c.id).sort(),
    ['J2', 'W1', 'blue-11', 'blue-3'],
  );

  // Missing lead suit (yellow led, hand has no yellow) -> all cards playable including red trump
  const legalWhenVoid = getLegalCards(handWithBlue, [{ playerIndex: 0, card: card.num('yellow', 5) }]);
  assert.equal(legalWhenVoid.length, handWithBlue.length);
});

// 5. determineTrickWinner
test('determineTrickWinner resolves all priority edge cases accurately', () => {
  assert.throws(() => determineTrickWinner([], 'red'));

  // Two Wizards -> first played wins (even if trump is blue)
  const twoWizards = determineTrickWinner(
    [
      { playerIndex: 2, card: card.num('blue', 13) },
      { playerIndex: 3, card: card.wiz(4) },
      { playerIndex: 0, card: card.wiz(1) },
      { playerIndex: 1, card: card.jes(1) },
    ],
    'blue',
  );
  assert.equal(twoWizards.playerIndex, 3);
  assert.equal(twoWizards.card.id, 'W4');
  assert.equal(twoWizards.index, 1);

  // Trump beats higher lead suit
  const trumpWins = determineTrickWinner(
    [
      { playerIndex: 0, card: card.num('blue', 13) },
      { playerIndex: 1, card: card.num('red', 2) },
      { playerIndex: 2, card: card.num('blue', 10) },
    ],
    'red',
  );
  assert.equal(trumpWins.playerIndex, 1);
  assert.equal(trumpWins.card.id, 'red-2');
  assert.equal(trumpWins.index, 1);

  // Higher trump beats lower trump
  const higherTrumpWins = determineTrickWinner(
    [
      { playerIndex: 0, card: card.num('red', 5) },
      { playerIndex: 1, card: card.num('red', 11) },
      { playerIndex: 2, card: card.num('blue', 13) },
    ],
    'red',
  );
  assert.equal(higherTrumpWins.playerIndex, 1);
  assert.equal(higherTrumpWins.card.id, 'red-11');

  // Discarded off-suit non-trump never wins
  const offSuitIgnored = determineTrickWinner(
    [
      { playerIndex: 0, card: card.num('blue', 4) },
      { playerIndex: 1, card: card.num('green', 13) },
      { playerIndex: 2, card: card.num('blue', 7) },
    ],
    'red',
  );
  assert.equal(offSuitIgnored.playerIndex, 2);
  assert.equal(offSuitIgnored.card.id, 'blue-7');

  // Jester + Number (+ off-suit)
  const jesterPlusNumber = determineTrickWinner(
    [
      { playerIndex: 1, card: card.jes(2) },
      { playerIndex: 2, card: card.num('yellow', 2) },
      { playerIndex: 3, card: card.num('green', 13) },
    ],
    'red',
  );
  assert.equal(jesterPlusNumber.playerIndex, 2);
  assert.equal(jesterPlusNumber.card.id, 'yellow-2');

  // Only Jesters -> first played Jester (index 0) wins
  const onlyJesters = determineTrickWinner(
    [
      { playerIndex: 3, card: card.jes(4) },
      { playerIndex: 0, card: card.jes(1) },
      { playerIndex: 1, card: card.jes(2) },
    ],
    'red',
  );
  assert.equal(onlyJesters.playerIndex, 3);
  assert.equal(onlyJesters.card.id, 'J4');
  assert.equal(onlyJesters.index, 0);

  // No trump (trumpSuit === null) -> highest lead-suit card beats higher off-suit
  const noTrump = determineTrickWinner(
    [
      { playerIndex: 0, card: card.num('blue', 3) },
      { playerIndex: 1, card: card.num('red', 13) },
      { playerIndex: 2, card: card.num('blue', 6) },
    ],
    null,
  );
  assert.equal(noTrump.playerIndex, 2);
  assert.equal(noTrump.card.id, 'blue-6');
});

// 6. Scoring & Plus/Minus Eins
test('calculateRoundPoints computes exact Wizard scores', () => {
  assert.equal(calculateRoundPoints(0, 0), 20);
  assert.equal(calculateRoundPoints(3, 3), 50);
  assert.equal(calculateRoundPoints(2, 0), -20);
  assert.equal(calculateRoundPoints(0, 2), -20);
  assert.equal(calculateRoundPoints(1, 4), -30);
  assert.equal(calculateRoundPoints(4, 1), -30);
});

test('getForbiddenBid and applyBid enforce Plus/Minus Eins boundaries and null-bid guard', () => {
  // Inactive toggle -> always null
  assert.equal(getForbiddenBid(3, [1, 1, null], 2, 2, 3, false), null);
  // Non-dealer -> always null
  assert.equal(getForbiddenBid(3, [1, 1, null], 0, 2, 3, true), null);
  // Incomplete non-dealer bids -> null (must NOT coerce null to 0!)
  assert.equal(getForbiddenBid(3, [1, null, null], 2, 2, 3, true), null);
  // Valid forbidden inside [0, r]
  assert.equal(getForbiddenBid(3, [1, 1, null], 2, 2, 3, true), 1);
  assert.equal(getForbiddenBid(3, [0, 0, null], 2, 2, 3, true), 3); // upper boundary forbidden === r
  assert.equal(getForbiddenBid(3, [2, 1, null], 2, 2, 3, true), 0); // lower boundary forbidden === 0
  // Out of bounds (< 0 or > r) -> null (all bids 0..r allowed)
  assert.equal(getForbiddenBid(3, [2, 2, null], 2, 2, 3, true), null);
  assert.equal(getForbiddenBid(3, [-1, 0, null], 2, 2, 3, true), null);

  // Full BIDDING check with Plus/Minus Eins ON
  const seed = findSeedForStartPhase(3, 'BIDDING');
  let state = applyAction(startGame, makeLobbyState(3, { plusMinusOne: true }), createPrng(seed));
  const d = state.dealerIndex;
  const p1 = (d + 1) % 3;
  const p2 = (d + 2) % 3;

  // Out-of-turn / invalid bid rejections
  assertRejected(() => applyBid(state, d, 0), 'dealer cannot bid out of turn');
  assertRejected(() => applyBid(state, p1, -1), 'negative bid rejected');
  assertRejected(() => applyBid(state, p1, 2), 'bid > round rejected');
  assertRejected(() => applyBid(state, p1, 0.5), 'non-integer bid rejected');

  // Case A: p1 bids 0, p2 bids 0 -> dealer forbidden from 1 (1 - 0 = 1)
  state = applyAction(applyBid, state, p1, 0);
  state = applyAction(applyBid, state, p2, 0);
  assertRejected(() => applyBid(state, d, 1), 'forbidden bid 1 must be rejected');
  state = applyAction(applyBid, state, d, 0);
  assert.equal(state.phase, 'PLAYING');
  assert.equal(state.trickNumber, 1);
  assert.equal(state.trickLeaderIndex, (d + 1) % 3);
  assert.equal(state.currentTurnIndex, (d + 1) % 3);

  // Case B: forbidden < 0 (p1=1, p2=1 in round 1 -> forbidden = -1 -> dealer can bid 0 or 1)
  let stateNeg = applyAction(startGame, makeLobbyState(3, { plusMinusOne: true }), createPrng(seed));
  const dNeg = stateNeg.dealerIndex;
  stateNeg = applyAction(applyBid, stateNeg, (dNeg + 1) % 3, 1);
  stateNeg = applyAction(applyBid, stateNeg, (dNeg + 2) % 3, 1);
  stateNeg = applyAction(applyBid, stateNeg, dNeg, 0);
  assert.equal(stateNeg.phase, 'PLAYING');

  // Case C: Plus/Minus Eins OFF allows equal sum
  let stateOff = applyAction(startGame, makeLobbyState(3, { plusMinusOne: false }), createPrng(seed));
  const dOff = stateOff.dealerIndex;
  stateOff = applyAction(applyBid, stateOff, (dOff + 1) % 3, 0);
  stateOff = applyAction(applyBid, stateOff, (dOff + 2) % 3, 0);
  stateOff = applyAction(applyBid, stateOff, dOff, 1);
  assert.equal(stateOff.phase, 'PLAYING');
});

// 7. Full Round Flow, Negative Scores, Last-Round Null Trump, Ties & resetForNewGame
test('full multi-round flow through GAME_OVER, tie-handling, and resetForNewGame', () => {
  const rng = createPrng(101);
  let state = applyAction(
    startGame,
    makeLobbyState(3, { durationMode: 'short5', plusMinusOne: false }),
    rng,
  );
  assert.equal(state.maxRounds, 5);
  const initialGameId = state.gameId;
  let prevDealer = state.dealerIndex;

  for (let r = 1; r <= 5; r += 1) {
    assert.equal(state.round, r);
    if (r > 1) {
      assert.equal(state.dealerIndex, (prevDealer + 1) % 3);
      prevDealer = state.dealerIndex;
    }

    if (state.phase === 'CHOOSE_TRUMP') {
      state = applyAction(applyChooseTrump, state, state.dealerIndex, 'blue');
    }
    assert.equal(state.phase, 'BIDDING');

    // Every player bids 1 in round 1 (guarantees negative scores for 2 losers in round 1!)
    // and 0 in rounds 2..5
    for (let k = 0; k < 3; k += 1) {
      const idx = state.currentTurnIndex;
      state = applyAction(applyBid, state, idx, r === 1 ? 1 : 0);
    }
    assert.equal(state.phase, 'PLAYING');

    for (let t = 1; t <= r; t += 1) {
      assert.equal(state.trickNumber, t);
      for (let k = 0; k < 3; k += 1) {
        const idx = state.currentTurnIndex;
        const player = state.players[idx];
        const hand = state.hands[player.id];
        const legal = getLegalCards(hand, state.currentTrick);

        // If there is an illegal card in hand, verify engine rejects playing it
        const illegal = hand.find((c) => !legal.some((l) => l.id === c.id));
        if (illegal) {
          assertRejected(() => applyPlayCard(state, idx, illegal.id, 10000), 'illegal card rejected');
        }

        // Reject playing wrong turn
        const wrongIdx = (idx + 1) % 3;
        const wrongHand = state.hands[state.players[wrongIdx].id];
        if (wrongHand.length > 0) {
          assertRejected(() => applyPlayCard(state, wrongIdx, wrongHand[0].id, 10000));
        }

        const nowMs = 1000 * (r * 100 + t * 10 + k);
        state = applyAction(applyPlayCard, state, idx, legal[0].id, nowMs);

        if (k < 2) {
          assert.equal(state.phase, 'PLAYING');
        } else {
          assert.equal(state.phase, 'TRICK_COMPLETE');
          assert.equal(state.trickPauseUntil, nowMs + 2200);
          assert.equal(state.lastTrickResult.trickNumber, t);
        }
      }

      // Cannot play during TRICK_COMPLETE
      assertRejected(() => applyPlayCard(state, state.currentTurnIndex, 'nonexistent', 99999));

      state = applyAction(advanceAfterTrickPause, state);
      assert.equal(state.trickPauseUntil, null);

      if (t < r) {
        assert.equal(state.phase, 'PLAYING');
        assert.equal(state.currentTurnIndex, state.lastTrickResult.winnerIndex);
        assert.equal(state.trickLeaderIndex, state.lastTrickResult.winnerIndex);
      }
    }

    assert.equal(state.truthBlock.length, r);
    const roundRecord = state.truthBlock[r - 1];
    assert.equal(roundRecord.round, r);
    assert.equal(roundRecord.trumpSuit, state.trumpSuit);
    assert.equal(roundRecord.entries.length, 3);

    if (r === 1) {
      // One winner (bid 1, won 1 -> +30), two losers (bid 1, won 0 -> -10)
      const scores = state.players.map((p) => p.totalScore).sort((a, b) => a - b);
      assert.deepEqual(scores, [-10, -10, 30]);
    }

    if (r < 5) {
      assert.equal(state.phase, 'ROUND_SUMMARY');
      assertRejected(() => startNextRound(makeLobbyState(3), rng));
      state = applyAction(startNextRound, state, rng);
    } else {
      assert.equal(state.phase, 'GAME_OVER');
      const maxScore = Math.max(...state.players.map((p) => p.totalScore));
      const expectedWinners = state.players
        .filter((p) => p.totalScore === maxScore)
        .map((p) => p.id)
        .sort();
      const actualWinnerIds = state.winners.map((w) => (typeof w === 'string' ? w : w.id)).sort();
      assert.deepEqual(actualWinnerIds, expectedWinners);
    }
  }

  // Test resetForNewGame from GAME_OVER
  const resetState = applyAction(resetForNewGame, state);
  assert.equal(resetState.gameId, initialGameId + 1);
  assert.equal(resetState.phase, 'LOBBY');
  assert.equal(resetState.round, 0);
  assert.equal(resetState.maxRounds, 0);
  assert.equal(resetState.dealerIndex, null);
  assert.equal(resetState.currentTurnIndex, null);
  assert.equal(resetState.trickNumber, 0);
  assert.equal(resetState.trickLeaderIndex, null);
  assert.deepEqual(resetState.truthBlock, []);
  assert.deepEqual(resetState.winners, []);
  assert.deepEqual(resetState.currentTrick, []);
  assert.equal(resetState.lastTrickResult, null);
  assert.equal(resetState.trumpCard, null);
  assert.equal(resetState.trumpSuit, null);
  assert.equal(resetState.trickPauseUntil, null);
  assert.equal(resetState.lastEvent, null);
  for (const p of resetState.players) {
    assert.equal(p.totalScore, 0);
    assert.equal(p.bid, null);
    assert.equal(p.tricksWon, 0);
    assert.equal((resetState.hands?.[p.id] ?? []).length, 0);
  }
});

test('GAME_OVER records all tied players in winners and final round (60/3 = 20) has null trump', () => {
  // 1) Tie-winner check at end of a 1-round game (maxRounds overridden to 1 in TRICK_COMPLETE -> GAME_OVER)
  let tieState = applyAction(startGame, makeLobbyState(3), createPrng(findSeedForStartPhase(3, 'BIDDING')));
  tieState.maxRounds = 1;
  // Give all 3 players exact same score setup: p1 bids 1 (wins 1 -> +30), p2 & p3 already at 40?
  // Better: set initial totalScore of p1 = 0, p2 = 40, p3 = 40? Wait: startGame resets totalScore to 0.
  // So let's have p1 bid 0 (wins 1 -> -10), p2 bid 1 (wins 0 -> -10), p3 bid 1 (wins 0 -> -10) -> all tie at -10!
  const lead = (tieState.dealerIndex + 1) % 3;
  const pSecond = (lead + 1) % 3;
  const pDealer = tieState.dealerIndex;
  // Determine which card wins trick 1 so we force that player to bid 0 and others to bid 1
  const c0 = tieState.hands[tieState.players[lead].id][0];
  const c1 = tieState.hands[tieState.players[pSecond].id][0];
  const c2 = tieState.hands[tieState.players[pDealer].id][0];
  const trickWinner = determineTrickWinner(
    [
      { playerIndex: lead, card: c0 },
      { playerIndex: pSecond, card: c1 },
      { playerIndex: pDealer, card: c2 },
    ],
    tieState.trumpSuit,
  ).playerIndex;

  for (let k = 0; k < 3; k += 1) {
    const idx = tieState.currentTurnIndex;
    tieState = applyAction(applyBid, tieState, idx, idx === trickWinner ? 0 : 1);
  }
  for (let k = 0; k < 3; k += 1) {
    const idx = tieState.currentTurnIndex;
    const cid = tieState.hands[tieState.players[idx].id][0].id;
    tieState = applyAction(applyPlayCard, tieState, idx, cid, 5000 + k);
  }
  tieState = applyAction(advanceAfterTrickPause, tieState);
  assert.equal(tieState.phase, 'GAME_OVER');
  assert.deepEqual(
    tieState.players.map((p) => p.totalScore),
    [-10, -10, -10],
  );
  assert.equal(tieState.winners.length, 3);

  // 2) Last round of 3-player original (round 20 -> 60 cards dealt, 0 remaining -> null trump)
  let lastRoundState = applyAction(startGame, makeLobbyState(3), createPrng(222));
  lastRoundState.round = 19;
  lastRoundState.phase = 'ROUND_SUMMARY';
  lastRoundState = applyAction(startNextRound, lastRoundState, createPrng(222));
  assert.equal(lastRoundState.round, 20);
  assert.equal(lastRoundState.trumpCard, null);
  assert.equal(lastRoundState.trumpSuit, null);
  assert.equal(lastRoundState.phase, 'BIDDING');
  for (const p of lastRoundState.players) {
    assert.equal(lastRoundState.hands[p.id].length, 20);
  }
});

test('endGameEarly scores winners from completed rounds only, supports ties, and resets cleanly', () => {
  // Reject in LOBBY
  assertRejected(() => endGameEarly(makeLobbyState(3)), 'endGameEarly rejected in LOBBY');

  // Play Round 1 to ROUND_SUMMARY, then start Round 2 and abort mid-round
  let state = applyAction(startGame, makeLobbyState(3, { durationMode: 'short5' }), createPrng(333));
  if (state.phase === 'CHOOSE_TRUMP') {
    state = applyAction(applyChooseTrump, state, state.dealerIndex, 'blue');
  }
  for (let k = 0; k < 3; k += 1) {
    state = applyAction(applyBid, state, state.currentTurnIndex, 0);
  }
  for (let k = 0; k < 3; k += 1) {
    const idx = state.currentTurnIndex;
    const cid = state.hands[state.players[idx].id][0].id;
    state = applyAction(applyPlayCard, state, idx, cid, 9000 + k);
  }
  state = applyAction(advanceAfterTrickPause, state);
  assert.equal(state.phase, 'ROUND_SUMMARY');
  const round1Scores = state.players.map((p) => p.totalScore);
  const round1TruthCount = state.truthBlock.length;

  // Enter Round 2 mid-play and end game early
  state = applyAction(startNextRound, state, createPrng(444));
  if (state.phase === 'CHOOSE_TRUMP') {
    state = applyAction(applyChooseTrump, state, state.dealerIndex, 'red');
  }
  state = applyAction(applyBid, state, state.currentTurnIndex, 1);

  state = applyAction(endGameEarly, state);
  assert.equal(state.phase, 'GAME_OVER');
  assert.equal(state.endedEarly, true);
  assert.equal(state.currentTurnIndex, null);
  assert.deepEqual(state.currentTrick, []);
  assert.equal(state.truthBlock.length, round1TruthCount);
  assert.deepEqual(
    state.players.map((p) => p.totalScore),
    round1Scores,
  );
  const expectedMax = Math.max(...round1Scores);
  assert.ok(state.winners.length >= 1);
  for (const w of state.winners) {
    assert.equal(w.totalScore, expectedMax);
  }

  // Reject calling again in GAME_OVER
  assertRejected(() => endGameEarly(state), 'endGameEarly rejected in GAME_OVER');

  // Reset cleanly back to LOBBY for a brand-new game
  const prevGameId = state.gameId;
  state = applyAction(resetForNewGame, state);
  assert.equal(state.phase, 'LOBBY');
  assert.equal(state.endedEarly, false);
  assert.equal(state.gameId, prevGameId + 1);
  assert.equal(state.truthBlock.length, 0);
  assert.deepEqual(state.winners, []);
});
