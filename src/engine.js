export const SUITS = Object.freeze(['blue', 'green', 'red', 'yellow']);

export const CARD_TYPES = Object.freeze({
  NUMBER: 'NUMBER',
  WIZARD: 'WIZARD',
  JESTER: 'JESTER',
});

export const TRICK_PAUSE_MS = 2200;

export function defaultRng() {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    return arr[0] / 4294967296;
  }
  return Math.random();
}

export function createDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (let value = 1; value <= 13; value += 1) {
      deck.push({
        id: `${suit}-${value}`,
        type: CARD_TYPES.NUMBER,
        suit,
        value,
      });
    }
  }
  for (let i = 1; i <= 4; i += 1) {
    deck.push({
      id: `W${i}`,
      type: CARD_TYPES.WIZARD,
      suit: null,
      value: null,
    });
  }
  for (let i = 1; i <= 4; i += 1) {
    deck.push({
      id: `J${i}`,
      type: CARD_TYPES.JESTER,
      suit: null,
      value: null,
    });
  }
  return deck;
}

export function shuffleDeck(deck, rng = defaultRng) {
  if (!Array.isArray(deck)) {
    throw new Error('deck must be an array');
  }
  if (typeof rng !== 'function') {
    throw new Error('rng must be a function');
  }
  const copy = deck.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const raw = rng();
    const j = Math.min(i, Math.max(0, Math.floor(raw * (i + 1))));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function computeMaxRounds(playerCount, durationMode = 'original') {
  if (!Number.isInteger(playerCount) || playerCount < 3 || playerCount > 6) {
    throw new Error(`Invalid playerCount: ${playerCount}. Must be an integer between 3 and 6.`);
  }
  const fullRounds = 60 / playerCount;
  if (durationMode === 'original') {
    return fullRounds;
  }
  if (durationMode === 'short5') {
    return Math.min(5, fullRounds);
  }
  if (durationMode === 'short10') {
    return Math.min(10, fullRounds);
  }
  throw new Error(`Invalid durationMode: ${durationMode}`);
}

export function createInitialGameState({ players = [], settings = {}, gameId = 1 } = {}) {
  return {
    gameId,
    phase: 'LOBBY',
    settings: {
      durationMode: settings.durationMode ?? 'original',
      plusMinusOne: Boolean(settings.plusMinusOne),
    },
    players: players.map((p) => ({
      ...p,
      totalScore: 0,
      bid: null,
      tricksWon: 0,
    })),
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
    hands: {},
    deck: [],
  };
}

export function determineTrumpFromRemaining(remainingDeck) {
  if (!Array.isArray(remainingDeck) || remainingDeck.length === 0) {
    return {
      trumpCard: null,
      trumpSuit: null,
      nextPhase: 'BIDDING',
    };
  }
  const trumpCard = remainingDeck[0];
  if (trumpCard.type === CARD_TYPES.NUMBER) {
    return {
      trumpCard,
      trumpSuit: trumpCard.suit,
      nextPhase: 'BIDDING',
    };
  }
  if (trumpCard.type === CARD_TYPES.JESTER) {
    return {
      trumpCard,
      trumpSuit: null,
      nextPhase: 'BIDDING',
    };
  }
  if (trumpCard.type === CARD_TYPES.WIZARD) {
    return {
      trumpCard,
      trumpSuit: null,
      nextPhase: 'CHOOSE_TRUMP',
    };
  }
  throw new Error(`Unknown trump card type: ${trumpCard.type}`);
}

function getPlayerKey(player, playerIndex) {
  return player && player.id !== undefined && player.id !== null
    ? String(player.id)
    : String(playerIndex);
}

function getPlayerHand(state, playerIndex) {
  const player = state.players[playerIndex];
  if (Array.isArray(state.hands)) {
    return state.hands[playerIndex];
  }
  if (state.hands && typeof state.hands === 'object') {
    const key = getPlayerKey(player, playerIndex);
    if (Array.isArray(state.hands[key])) {
      return state.hands[key];
    }
    if (Array.isArray(state.hands[String(playerIndex)])) {
      return state.hands[String(playerIndex)];
    }
  }
  if (player && Array.isArray(player.hand)) {
    return player.hand;
  }
  return null;
}

function dealRoundCards(state, round, rng) {
  const playerCount = state.players.length;
  const shuffled = shuffleDeck(createDeck(), rng);
  const handsByIndex = Array.from({ length: playerCount }, () => []);

  let deckCursor = 0;
  for (let c = 0; c < round; c += 1) {
    for (let offset = 1; offset <= playerCount; offset += 1) {
      const seatIndex = (state.dealerIndex + offset) % playerCount;
      handsByIndex[seatIndex].push(shuffled[deckCursor]);
      deckCursor += 1;
    }
  }

  const remainingDeck = shuffled.slice(deckCursor);
  const handsMap = {};
  for (let i = 0; i < playerCount; i += 1) {
    const key = getPlayerKey(state.players[i], i);
    handsMap[key] = handsByIndex[i];
  }

  state.hands = handsMap;
  state.deck = remainingDeck;

  const { trumpCard, trumpSuit, nextPhase } = determineTrumpFromRemaining(remainingDeck);
  state.trumpCard = trumpCard;
  state.trumpSuit = trumpSuit;
  state.phase = nextPhase;
  state.currentTurnIndex =
    nextPhase === 'CHOOSE_TRUMP'
      ? state.dealerIndex
      : (state.dealerIndex + 1) % playerCount;
}

export function startGame(state, rng = defaultRng) {
  if (!state || state.phase !== 'LOBBY') {
    throw new Error('startGame is only valid in LOBBY phase');
  }
  if (!Array.isArray(state.players) || state.players.length < 3 || state.players.length > 6) {
    throw new Error('startGame requires 3 to 6 players');
  }
  if (typeof rng !== 'function') {
    throw new Error('rng must be a function');
  }

  const playerCount = state.players.length;
  const durationMode = state.settings?.durationMode ?? 'original';
  const plusMinusOne = Boolean(state.settings?.plusMinusOne);
  const maxRounds = computeMaxRounds(playerCount, durationMode);
  const dealerIndex = Math.min(playerCount - 1, Math.max(0, Math.floor(rng() * playerCount)));

  state.settings = {
    ...(state.settings || {}),
    durationMode,
    plusMinusOne,
  };
  state.maxRounds = maxRounds;
  state.round = 1;
  state.dealerIndex = dealerIndex;
  state.truthBlock = [];
  state.winners = [];
  state.endedEarly = false;
  state.currentTrick = [];
  state.lastTrickResult = null;
  state.trickPauseUntil = null;
  state.trickNumber = 0;
  state.trickLeaderIndex = null;
  state.lastEvent = null;

  for (const player of state.players) {
    player.totalScore = 0;
    player.bid = null;
    player.tricksWon = 0;
  }

  dealRoundCards(state, 1, rng);
  return state;
}

export function applyChooseTrump(state, playerIndex, suit) {
  if (!state || state.phase !== 'CHOOSE_TRUMP') {
    throw new Error('applyChooseTrump is only valid in CHOOSE_TRUMP phase');
  }
  if (!Number.isInteger(playerIndex) || playerIndex !== state.dealerIndex) {
    throw new Error('Only the current dealer may choose trump');
  }
  if (!SUITS.includes(suit)) {
    throw new Error(`Invalid trump suit: ${suit}. Must be one of ${SUITS.join(', ')}`);
  }

  state.trumpSuit = suit;
  state.phase = 'BIDDING';
  state.currentTurnIndex = (state.dealerIndex + 1) % state.players.length;
  return state;
}

export function getForbiddenBid(round, bids, playerIndex, dealerIndex, playerCount, plusMinusOne) {
  if (!plusMinusOne) {
    return null;
  }
  if (playerIndex !== dealerIndex) {
    return null;
  }
  if (!Array.isArray(bids) || bids.length < playerCount) {
    return null;
  }

  let sumOfOtherBids = 0;
  for (let i = 0; i < playerCount; i += 1) {
    if (i === dealerIndex) {
      continue;
    }
    const otherBid = bids[i];
    if (!Number.isInteger(otherBid) || otherBid < 0 || otherBid > round) {
      return null;
    }
    sumOfOtherBids += otherBid;
  }

  const forbidden = round - sumOfOtherBids;
  if (forbidden >= 0 && forbidden <= round) {
    return forbidden;
  }
  return null;
}

export function applyBid(state, playerIndex, bid) {
  if (!state || state.phase !== 'BIDDING') {
    throw new Error('applyBid is only valid in BIDDING phase');
  }
  if (!Number.isInteger(playerIndex) || playerIndex < 0 || playerIndex >= state.players.length) {
    throw new Error(`Invalid playerIndex: ${playerIndex}`);
  }
  if (playerIndex !== state.currentTurnIndex) {
    throw new Error(`Not player ${playerIndex}'s turn to bid`);
  }
  if (!Number.isInteger(bid) || bid < 0 || bid > state.round) {
    throw new Error(`Invalid bid: ${bid}. Must be an integer between 0 and ${state.round}`);
  }

  const player = state.players[playerIndex];
  if (player.bid !== null && player.bid !== undefined) {
    throw new Error(`Player ${playerIndex} has already bid`);
  }

  const bids = state.players.map((p) => p.bid);
  const forbidden = getForbiddenBid(
    state.round,
    bids,
    playerIndex,
    state.dealerIndex,
    state.players.length,
    Boolean(state.settings?.plusMinusOne)
  );
  if (forbidden !== null && bid === forbidden) {
    throw new Error(`Bid ${bid} is forbidden by Plus/Minus Eins rule`);
  }

  player.bid = bid;

  const allBid = state.players.every((p) => Number.isInteger(p.bid));
  if (allBid) {
    const firstLeader = (state.dealerIndex + 1) % state.players.length;
    state.phase = 'PLAYING';
    state.trickNumber = 1;
    state.trickLeaderIndex = firstLeader;
    state.currentTurnIndex = firstLeader;
    state.currentTrick = [];
  } else {
    state.currentTurnIndex = (playerIndex + 1) % state.players.length;
  }

  return state;
}

export function determineLeadSuit(trickCards) {
  if (!Array.isArray(trickCards) || trickCards.length === 0) {
    return null;
  }
  for (const entry of trickCards) {
    const card = entry?.card ?? entry;
    if (!card) {
      continue;
    }
    if (card.type === CARD_TYPES.JESTER) {
      continue;
    }
    if (card.type === CARD_TYPES.WIZARD) {
      return null;
    }
    if (card.type === CARD_TYPES.NUMBER) {
      return card.suit;
    }
  }
  return null;
}

export function getLegalCards(hand, trickCards) {
  if (!Array.isArray(hand)) {
    return [];
  }
  const leadSuit = determineLeadSuit(trickCards);
  if (leadSuit === null) {
    return hand.slice();
  }
  const hasLeadSuit = hand.some(
    (card) => card.type === CARD_TYPES.NUMBER && card.suit === leadSuit
  );
  if (!hasLeadSuit) {
    return hand.slice();
  }
  return hand.filter(
    (card) =>
      (card.type === CARD_TYPES.NUMBER && card.suit === leadSuit) ||
      card.type === CARD_TYPES.WIZARD ||
      card.type === CARD_TYPES.JESTER
  );
}

export function determineTrickWinner(trickCards, trumpSuit) {
  if (!Array.isArray(trickCards) || trickCards.length === 0) {
    throw new Error('trickCards must be a non-empty array');
  }

  for (let i = 0; i < trickCards.length; i += 1) {
    const entry = trickCards[i];
    const card = entry.card ?? entry;
    if (card.type === CARD_TYPES.WIZARD) {
      return {
        playerIndex: entry.playerIndex,
        card,
        index: i,
      };
    }
  }

  if (trumpSuit !== null && trumpSuit !== undefined) {
    let bestTrumpIndex = -1;
    let bestTrumpValue = -1;
    for (let i = 0; i < trickCards.length; i += 1) {
      const entry = trickCards[i];
      const card = entry.card ?? entry;
      if (card.type === CARD_TYPES.NUMBER && card.suit === trumpSuit) {
        if (card.value > bestTrumpValue) {
          bestTrumpValue = card.value;
          bestTrumpIndex = i;
        }
      }
    }
    if (bestTrumpIndex !== -1) {
      const winnerEntry = trickCards[bestTrumpIndex];
      return {
        playerIndex: winnerEntry.playerIndex,
        card: winnerEntry.card ?? winnerEntry,
        index: bestTrumpIndex,
      };
    }
  }

  const leadSuit = determineLeadSuit(trickCards);
  if (leadSuit !== null) {
    let bestLeadIndex = -1;
    let bestLeadValue = -1;
    for (let i = 0; i < trickCards.length; i += 1) {
      const entry = trickCards[i];
      const card = entry.card ?? entry;
      if (card.type === CARD_TYPES.NUMBER && card.suit === leadSuit) {
        if (card.value > bestLeadValue) {
          bestLeadValue = card.value;
          bestLeadIndex = i;
        }
      }
    }
    if (bestLeadIndex !== -1) {
      const winnerEntry = trickCards[bestLeadIndex];
      return {
        playerIndex: winnerEntry.playerIndex,
        card: winnerEntry.card ?? winnerEntry,
        index: bestLeadIndex,
      };
    }
  }

  const firstEntry = trickCards[0];
  return {
    playerIndex: firstEntry.playerIndex,
    card: firstEntry.card ?? firstEntry,
    index: 0,
  };
}

export function applyPlayCard(state, playerIndex, cardId, nowMs = Date.now()) {
  if (!state || state.phase !== 'PLAYING') {
    throw new Error('applyPlayCard is only valid in PLAYING phase');
  }
  if (!Number.isInteger(playerIndex) || playerIndex < 0 || playerIndex >= state.players.length) {
    throw new Error(`Invalid playerIndex: ${playerIndex}`);
  }
  if (playerIndex !== state.currentTurnIndex) {
    throw new Error(`Not player ${playerIndex}'s turn to play`);
  }
  if (typeof cardId !== 'string' || cardId.length === 0) {
    throw new Error('cardId must be a non-empty string');
  }

  const hand = getPlayerHand(state, playerIndex);
  if (!Array.isArray(hand)) {
    throw new Error(`No hand found for player ${playerIndex}`);
  }

  const handIndex = hand.findIndex((c) => c.id === cardId);
  if (handIndex === -1) {
    throw new Error(`Card ${cardId} is not in player ${playerIndex}'s hand`);
  }

  const legalCards = getLegalCards(hand, state.currentTrick);
  if (!legalCards.some((c) => c.id === cardId)) {
    throw new Error(`Card ${cardId} is not legal to play (must follow lead suit)`);
  }

  const [playedCard] = hand.splice(handIndex, 1);
  const player = state.players[playerIndex];

  state.currentTrick.push({
    playerIndex,
    playerId: player.id,
    card: playedCard,
  });

  if (state.currentTrick.length < state.players.length) {
    state.currentTurnIndex = (playerIndex + 1) % state.players.length;
  } else {
    const winner = determineTrickWinner(state.currentTrick, state.trumpSuit);
    state.players[winner.playerIndex].tricksWon += 1;
    state.lastTrickResult = {
      trickNumber: state.trickNumber,
      cards: state.currentTrick.map((entry) => ({ ...entry })),
      winnerIndex: winner.playerIndex,
      winningCard: winner.card,
    };
    state.phase = 'TRICK_COMPLETE';
    state.trickPauseUntil = nowMs + TRICK_PAUSE_MS;
    state.currentTurnIndex = null;
  }

  return state;
}

export function calculateRoundPoints(bid, won) {
  if (!Number.isInteger(bid) || bid < 0) {
    throw new Error(`Invalid bid: ${bid}`);
  }
  if (!Number.isInteger(won) || won < 0) {
    throw new Error(`Invalid won: ${won}`);
  }
  if (won === bid) {
    return 20 + 10 * won;
  }
  return -10 * Math.abs(bid - won);
}

function computeWinners(players) {
  if (!Array.isArray(players) || players.length === 0) return [];
  const maxScore = Math.max(...players.map((p) => p.totalScore ?? 0));
  return players
    .map((p, seatIndex) => ({ p, seatIndex }))
    .filter(({ p }) => (p.totalScore ?? 0) === maxScore)
    .map(({ p, seatIndex }) => ({
      id: p.id,
      playerId: p.id,
      name: p.name,
      seatIndex,
      totalScore: p.totalScore ?? 0,
    }));
}

export function endGameEarly(state) {
  if (!state || !Array.isArray(state.players) || state.players.length === 0) {
    throw new Error('Invalid state passed to endGameEarly');
  }
  const allowedPhases = new Set([
    'CHOOSE_TRUMP',
    'BIDDING',
    'PLAYING',
    'TRICK_COMPLETE',
    'ROUND_SUMMARY',
  ]);
  if (!allowedPhases.has(state.phase)) {
    throw new Error(`endGameEarly is not valid in phase ${state.phase}`);
  }

  state.phase = 'GAME_OVER';
  state.endedEarly = true;
  state.trickPauseUntil = null;
  state.currentTurnIndex = null;
  state.currentTrick = [];
  state.lastTrickResult = null;
  state.hands = {};
  state.deck = [];
  state.winners = computeWinners(state.players);
  return state;
}

export function advanceAfterTrickPause(state) {
  if (!state || state.phase !== 'TRICK_COMPLETE') {
    throw new Error('advanceAfterTrickPause is only valid in TRICK_COMPLETE phase');
  }
  if (!state.lastTrickResult || !Number.isInteger(state.lastTrickResult.winnerIndex)) {
    throw new Error('Missing lastTrickResult');
  }

  state.trickPauseUntil = null;

  if (state.trickNumber < state.round) {
    const nextLeader = state.lastTrickResult.winnerIndex;
    state.trickNumber += 1;
    state.currentTrick = [];
    state.trickLeaderIndex = nextLeader;
    state.currentTurnIndex = nextLeader;
    state.phase = 'PLAYING';
    return state;
  }

  const entries = [];
  for (const player of state.players) {
    const roundPoints = calculateRoundPoints(player.bid, player.tricksWon);
    player.totalScore += roundPoints;
    entries.push({
      playerId: player.id,
      bid: player.bid,
      won: player.tricksWon,
      roundPoints,
      totalScore: player.totalScore,
    });
  }

  state.truthBlock.push({
    round: state.round,
    trumpSuit: state.trumpSuit,
    entries,
  });

  state.currentTurnIndex = null;

  if (state.round < state.maxRounds) {
    state.phase = 'ROUND_SUMMARY';
  } else {
    state.phase = 'GAME_OVER';
    state.endedEarly = false;
    state.winners = computeWinners(state.players);
  }

  return state;
}

export function startNextRound(state, rng = defaultRng) {
  if (!state || state.phase !== 'ROUND_SUMMARY') {
    throw new Error('startNextRound is only valid in ROUND_SUMMARY phase');
  }
  if (state.round >= state.maxRounds) {
    throw new Error('Cannot start next round after maxRounds');
  }
  if (typeof rng !== 'function') {
    throw new Error('rng must be a function');
  }

  const playerCount = state.players.length;
  state.round += 1;
  state.dealerIndex = (state.dealerIndex + 1) % playerCount;
  state.trickNumber = 0;
  state.trickLeaderIndex = null;
  state.currentTrick = [];
  state.lastTrickResult = null;
  state.trickPauseUntil = null;

  for (const player of state.players) {
    player.bid = null;
    player.tricksWon = 0;
  }

  dealRoundCards(state, state.round, rng);
  return state;
}

export function resetForNewGame(state) {
  if (!state || !Array.isArray(state.players)) {
    throw new Error('Invalid state passed to resetForNewGame');
  }

  state.round = 0;
  state.maxRounds = 0;
  state.phase = 'LOBBY';
  state.dealerIndex = null;
  state.currentTurnIndex = null;
  state.trickNumber = 0;
  state.trickLeaderIndex = null;
  state.truthBlock = [];
  state.winners = [];
  state.endedEarly = false;
  state.currentTrick = [];
  state.lastTrickResult = null;
  state.trumpCard = null;
  state.trumpSuit = null;
  state.trickPauseUntil = null;
  state.lastEvent = null;
  state.hands = {};
  state.deck = [];

  for (const player of state.players) {
    player.totalScore = 0;
    player.bid = null;
    player.tricksWon = 0;
  }

  state.gameId = (Number.isInteger(state.gameId) ? state.gameId : 0) + 1;
  return state;
}
