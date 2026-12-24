import {
  SUITS,
  CARD_TYPES,
  getLegalCards,
  determineTrickWinner,
} from './engine.js';

export function chooseBotTrump(hand) {
  const stats = {};
  for (const suit of SUITS) {
    stats[suit] = { count: 0, valueSum: 0 };
  }

  if (Array.isArray(hand)) {
    for (const card of hand) {
      if (card && card.type === CARD_TYPES.NUMBER && stats[card.suit]) {
        stats[card.suit].count += 1;
        stats[card.suit].valueSum += card.value;
      }
    }
  }

  let bestSuit = SUITS[0];
  for (const suit of SUITS) {
    const candidate = stats[suit];
    const current = stats[bestSuit];
    if (
      candidate.count > current.count ||
      (candidate.count === current.count && candidate.valueSum > current.valueSum)
    ) {
      bestSuit = suit;
    }
  }
  return bestSuit;
}

export function chooseBotBid(hand, round, trumpSuit, forbiddenBid = null) {
  let expected = 0;
  if (Array.isArray(hand)) {
    for (const card of hand) {
      if (!card) continue;
      if (card.type === CARD_TYPES.WIZARD) {
        expected += 0.95;
      } else if (card.type === CARD_TYPES.NUMBER) {
        if (trumpSuit && card.suit === trumpSuit) {
          if (card.value >= 11) expected += 0.85;
          else if (card.value >= 8) expected += 0.6;
          else if (card.value >= 5) expected += 0.35;
          else expected += 0.15;
        } else if (card.value === 13) {
          expected += 0.65;
        } else if (card.value >= 11) {
          expected += 0.45;
        } else if (card.value >= 9) {
          expected += 0.2;
        }
      }
    }
  }

  const maxBid = Math.max(0, round);
  let target = Math.max(0, Math.min(maxBid, Math.round(expected)));

  if (Number.isInteger(forbiddenBid) && target === forbiddenBid) {
    const lower = target - 1;
    const upper = target + 1;
    const lowerValid = lower >= 0;
    const upperValid = upper <= maxBid;

    if (lowerValid && upperValid) {
      target = expected >= target ? upper : lower;
    } else if (upperValid) {
      target = upper;
    } else if (lowerValid) {
      target = lower;
    }
  }

  return target;
}

function wouldCardWinNow(currentTrick, card, trumpSuit) {
  const simulated = [
    ...(Array.isArray(currentTrick) ? currentTrick : []),
    { playerIndex: -1, card },
  ];
  const winner = determineTrickWinner(simulated, trumpSuit);
  return winner.playerIndex === -1;
}

function cardStrengthScore(card, trumpSuit) {
  if (card.type === CARD_TYPES.WIZARD) return 1000;
  if (card.type === CARD_TYPES.JESTER) return 0;
  const isTrump = trumpSuit && card.suit === trumpSuit;
  return (isTrump ? 100 : 0) + card.value;
}

export function chooseBotCard(hand, currentTrick, trumpSuit, bid, tricksWon) {
  const legal = getLegalCards(hand, currentTrick);
  if (legal.length === 0) {
    throw new Error('No legal cards available for bot');
  }
  if (legal.length === 1) {
    return legal[0];
  }

  const wantToWin = tricksWon < bid;
  const trick = Array.isArray(currentTrick) ? currentTrick : [];

  if (trick.length === 0) {
    const sorted = legal
      .slice()
      .sort((a, b) => cardStrengthScore(a, trumpSuit) - cardStrengthScore(b, trumpSuit));

    if (wantToWin) {
      const highNumbers = sorted.filter(
        (c) =>
          c.type === CARD_TYPES.NUMBER &&
          ((trumpSuit && c.suit === trumpSuit && c.value >= 9) || c.value >= 11)
      );
      if (highNumbers.length > 0) {
        return highNumbers[highNumbers.length - 1];
      }
      const wizard = sorted.find((c) => c.type === CARD_TYPES.WIZARD);
      if (wizard) {
        return wizard;
      }
      return sorted[sorted.length - 1];
    }

    // Leading when wanting to lose: prefer Jester, then lowest Number, then Wizard
    return sorted[0];
  }

  const winningCards = [];
  const losingCards = [];
  for (const card of legal) {
    if (wouldCardWinNow(trick, card, trumpSuit)) {
      winningCards.push(card);
    } else {
      losingCards.push(card);
    }
  }

  if (wantToWin) {
    if (winningCards.length > 0) {
      winningCards.sort(
        (a, b) => cardStrengthScore(a, trumpSuit) - cardStrengthScore(b, trumpSuit)
      );
      return winningCards[0];
    }
    losingCards.sort(
      (a, b) => cardStrengthScore(a, trumpSuit) - cardStrengthScore(b, trumpSuit)
    );
    return losingCards[0];
  }

  // Want to lose / shed safely
  if (losingCards.length > 0) {
    // Shed highest dangerous Number card that safely loses now, or Jester if no high Number
    const losingNumbers = losingCards
      .filter((c) => c.type === CARD_TYPES.NUMBER)
      .sort((a, b) => cardStrengthScore(b, trumpSuit) - cardStrengthScore(a, trumpSuit));
    if (losingNumbers.length > 0) {
      return losingNumbers[0];
    }
    return losingCards[0];
  }

  // Forced to win: win with cheapest card (avoid spending Wizard if a Number wins)
  winningCards.sort(
    (a, b) => cardStrengthScore(a, trumpSuit) - cardStrengthScore(b, trumpSuit)
  );
  return winningCards[0];
}
