import { SUITS, CARD_TYPES } from './engine.js';

export const SUIT_META = Object.freeze({
  blue: Object.freeze({
    key: 'blue',
    label: 'Menschen',
    short: 'B',
    color: '#2563eb',
    accent: '#93c5fd',
    shape: 'shield',
  }),
  green: Object.freeze({
    key: 'green',
    label: 'Elfen',
    short: 'G',
    color: '#16a34a',
    accent: '#86efac',
    shape: 'leaf',
  }),
  red: Object.freeze({
    key: 'red',
    label: 'Zwerge',
    short: 'R',
    color: '#dc2626',
    accent: '#fca5a5',
    shape: 'axe',
  }),
  yellow: Object.freeze({
    key: 'yellow',
    label: 'Riesen',
    short: 'Y',
    color: '#d97706',
    accent: '#fde68a',
    shape: 'sun',
  }),
  WIZARD: Object.freeze({
    key: 'WIZARD',
    label: 'Zauberer',
    short: 'Z',
    color: '#7c3aed',
    accent: '#facc15',
    shape: 'wizard',
  }),
  JESTER: Object.freeze({
    key: 'JESTER',
    label: 'Narr',
    short: 'N',
    color: '#0d9488',
    accent: '#f472b6',
    shape: 'jester',
  }),
});

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgElement(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Pure DOM inline SVG icon for colorblind-safe suit/special recognition.
 */
export function createSuitSvg(kind, className = 'card-svg-icon') {
  const svg = createSvgElement('svg', {
    viewBox: '0 0 32 32',
    class: className,
    'aria-hidden': 'true',
    focusable: 'false',
  });

  if (kind === 'blue') {
    // Menschen: Triangle / Shield
    svg.appendChild(
      createSvgElement('path', {
        d: 'M16 3 L27 8 V16 C27 22.5 22 27.2 16 29 C10 27.2 5 22.5 5 16 V8 Z',
        fill: 'currentColor',
        opacity: '0.24',
      })
    );
    svg.appendChild(
      createSvgElement('path', {
        d: 'M16 4.5 L25.5 9 V16 C25.5 21.5 21 25.8 16 27.4 C11 25.8 6.5 21.5 6.5 16 V9 Z',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '2.2',
        'stroke-linejoin': 'round',
      })
    );
    svg.appendChild(
      createSvgElement('polygon', {
        points: '16,9 21.5,20 10.5,20',
        fill: 'currentColor',
      })
    );
  } else if (kind === 'green') {
    // Elfen: Diamond / Leaf
    svg.appendChild(
      createSvgElement('path', {
        d: 'M16 3 C23 9 25.5 16.5 16 29 C6.5 16.5 9 9 16 3 Z',
        fill: 'currentColor',
        opacity: '0.26',
        stroke: 'currentColor',
        'stroke-width': '2.2',
        'stroke-linejoin': 'round',
      })
    );
    svg.appendChild(
      createSvgElement('polygon', {
        points: '16,8 21.5,16 16,24 10.5,16',
        fill: 'currentColor',
      })
    );
  } else if (kind === 'red') {
    // Zwerge: Square / Double-Axe
    svg.appendChild(
      createSvgElement('rect', {
        x: '6',
        y: '6',
        width: '20',
        height: '20',
        rx: '3',
        fill: 'currentColor',
        opacity: '0.24',
        stroke: 'currentColor',
        'stroke-width': '2.2',
      })
    );
    svg.appendChild(
      createSvgElement('path', {
        d: 'M16 7 V25 M10 11 L22 11 L19 16 L22 21 L10 21 L13 16 Z',
        fill: 'currentColor',
        stroke: 'currentColor',
        'stroke-width': '1.6',
        'stroke-linejoin': 'round',
      })
    );
  } else if (kind === 'yellow') {
    // Riesen: Sun / Circle
    svg.appendChild(
      createSvgElement('circle', {
        cx: '16',
        cy: '16',
        r: '7',
        fill: 'currentColor',
      })
    );
    for (let a = 0; a < 8; a += 1) {
      const rad = (a * Math.PI) / 4;
      const x1 = (16 + Math.cos(rad) * 9.5).toFixed(2);
      const y1 = (16 + Math.sin(rad) * 9.5).toFixed(2);
      const x2 = (16 + Math.cos(rad) * 13).toFixed(2);
      const y2 = (16 + Math.sin(rad) * 13).toFixed(2);
      svg.appendChild(
        createSvgElement('line', {
          x1,
          y1,
          x2,
          y2,
          stroke: 'currentColor',
          'stroke-width': '2.3',
          'stroke-linecap': 'round',
        })
      );
    }
  } else if (kind === 'WIZARD') {
    // Zauberer: Star & Staff
    svg.appendChild(
      createSvgElement('polygon', {
        points: '16,3 19.2,11.2 28,12 21.2,17.8 23.4,26.5 16,21.8 8.6,26.5 10.8,17.8 4,12 12.8,11.2',
        fill: '#facc15',
        stroke: '#fef08a',
        'stroke-width': '1.4',
        'stroke-linejoin': 'round',
      })
    );
    svg.appendChild(
      createSvgElement('circle', {
        cx: '16',
        cy: '15.5',
        r: '3.2',
        fill: '#5b21b6',
      })
    );
  } else {
    // Narr: Jester Cap with 3 bells
    svg.appendChild(
      createSvgElement('path', {
        d: 'M7 22 C7 14 11 9 16 12 C21 9 25 14 25 22 Z',
        fill: '#2dd4bf',
        stroke: '#f8fafc',
        'stroke-width': '1.6',
        'stroke-linejoin': 'round',
      })
    );
    svg.appendChild(
      createSvgElement('path', {
        d: 'M6 19 C4 12 9 7 13 11 M16 12 C16 6 20 5 19 10 M26 19 C28 12 23 7 19 11',
        fill: 'none',
        stroke: '#f472b6',
        'stroke-width': '2.2',
        'stroke-linecap': 'round',
      })
    );
    svg.appendChild(
      createSvgElement('circle', { cx: '6', cy: '11', r: '2.2', fill: '#facc15' })
    );
    svg.appendChild(
      createSvgElement('circle', { cx: '18.5', cy: '6.5', r: '2.2', fill: '#f472b6' })
    );
    svg.appendChild(
      createSvgElement('circle', { cx: '26', cy: '11', r: '2.2', fill: '#facc15' })
    );
  }

  return svg;
}

export function getCardDisplayInfo(card) {
  if (!card) {
    return {
      shortText: '?',
      title: 'Unbekannt',
      suitKey: 'JESTER',
      meta: SUIT_META.JESTER,
    };
  }
  if (card.type === CARD_TYPES.WIZARD) {
    return {
      shortText: 'Z',
      title: 'Zauberer',
      suitKey: 'WIZARD',
      meta: SUIT_META.WIZARD,
    };
  }
  if (card.type === CARD_TYPES.JESTER) {
    return {
      shortText: 'N',
      title: 'Narr',
      suitKey: 'JESTER',
      meta: SUIT_META.JESTER,
    };
  }
  const meta = SUIT_META[card.suit] ?? SUIT_META.blue;
  return {
    shortText: String(card.value),
    title: `${meta.label} ${card.value}`,
    suitKey: card.suit,
    meta,
  };
}

export function sortHand(hand, trumpSuit = null) {
  if (!Array.isArray(hand)) {
    return [];
  }

  const orderedSuits = [];
  if (trumpSuit && SUITS.includes(trumpSuit)) {
    orderedSuits.push(trumpSuit);
  }
  for (const s of SUITS) {
    if (s !== trumpSuit) {
      orderedSuits.push(s);
    }
  }

  const suitRank = new Map(orderedSuits.map((s, idx) => [s, idx]));

  function getGroupOrder(card) {
    if (card.type === CARD_TYPES.NUMBER) {
      return suitRank.get(card.suit) ?? 4;
    }
    if (card.type === CARD_TYPES.WIZARD) {
      return 10;
    }
    return 11;
  }

  return hand.slice().sort((a, b) => {
    const ga = getGroupOrder(a);
    const gb = getGroupOrder(b);
    if (ga !== gb) {
      return ga - gb;
    }
    if (a.type === CARD_TYPES.NUMBER && b.type === CARD_TYPES.NUMBER) {
      return a.value - b.value;
    }
    return String(a.id).localeCompare(String(b.id));
  });
}

const CARD_ART_MAP = Object.freeze({
  blue: './assets/card-blue.jpg',
  green: './assets/card-green.jpg',
  red: './assets/card-red.jpg',
  yellow: './assets/card-yellow.jpg',
  WIZARD: './assets/card-wizard.jpg',
  JESTER: './assets/card-jester.jpg',
});

export function getCardArtUrl(suitKey) {
  return CARD_ART_MAP[suitKey] ?? null;
}

export function createCardElement(
  card,
  {
    trumpSuit = null,
    isLegal = true,
    isBlocked = false,
    isSelected = false,
    interactive = false,
    compact = false,
    isWinning = false,
    onSelect = null,
  } = {}
) {
  const info = getCardDisplayInfo(card);
  const isTrump =
    card?.type === CARD_TYPES.NUMBER && trumpSuit && card.suit === trumpSuit;

  const el = document.createElement(interactive ? 'button' : 'div');
  if (interactive) {
    el.type = 'button';
    el.disabled = !isLegal;
  }

  el.className = [
    'wizard-card',
    `card-kind-${info.suitKey}`,
    compact ? 'card-compact' : '',
    isTrump ? 'card-trump' : '',
    isBlocked ? 'card-blocked' : '',
    isSelected ? 'card-selected' : '',
    isWinning ? 'card-winning' : '',
  ]
    .filter(Boolean)
    .join(' ');

  el.dataset.cardId = card.id;
  el.dataset.cardType = card.type;
  el.dataset.suit = card.suit ?? '';
  el.dataset.legal = isLegal ? 'true' : 'false';
  el.dataset.selected = isSelected ? 'true' : 'false';
  el.dataset.trump = isTrump ? 'true' : 'false';
  el.setAttribute('aria-label', isTrump ? `${info.title} (Trumpf)` : info.title);
  if (interactive && !isLegal) {
    el.setAttribute('aria-disabled', 'true');
  }

  // Full-bleed painted fantasy illustration backdrop
  const artUrl = getCardArtUrl(info.suitKey);
  if (artUrl) {
    const artLayer = document.createElement('span');
    artLayer.className = 'card-art-layer';
    artLayer.style.backgroundImage = `url('${artUrl}')`;
    artLayer.setAttribute('aria-hidden', 'true');
    el.appendChild(artLayer);

    const scrimLayer = document.createElement('span');
    scrimLayer.className = 'card-art-scrim';
    scrimLayer.setAttribute('aria-hidden', 'true');
    el.appendChild(scrimLayer);
  }

  const frameLayer = document.createElement('span');
  frameLayer.className = 'card-inner-frame';
  frameLayer.setAttribute('aria-hidden', 'true');
  el.appendChild(frameLayer);

  // Top-left corner index + suit letter for colorblind clarity
  const topCorner = document.createElement('span');
  topCorner.className = 'card-corner card-corner-top';

  const valSpan = document.createElement('span');
  valSpan.className = 'card-corner-value';
  valSpan.textContent = info.shortText;

  const suitBadge = document.createElement('span');
  suitBadge.className = 'card-corner-suit';
  suitBadge.textContent =
    card.type === CARD_TYPES.NUMBER ? info.meta.short : '';

  topCorner.appendChild(valSpan);
  if (card.type === CARD_TYPES.NUMBER) {
    topCorner.appendChild(suitBadge);
  }

  // Center emblem (subtle icon badge over the painting for colorblind clarity)
  const center = document.createElement('span');
  center.className = 'card-center';
  if (card.type === CARD_TYPES.NUMBER) {
    center.appendChild(createSuitSvg(info.suitKey, 'card-svg-icon card-svg-subtle'));
  }

  const labelEl = document.createElement('span');
  labelEl.className = 'card-type-label';
  labelEl.textContent =
    card.type === CARD_TYPES.NUMBER ? info.meta.label : info.title;
  center.appendChild(labelEl);

  // Bottom-right corner mirror
  const bottomCorner = document.createElement('span');
  bottomCorner.className = 'card-corner card-corner-bottom';
  const bottomVal = document.createElement('span');
  bottomVal.className = 'card-corner-value';
  bottomVal.textContent = info.shortText;
  bottomCorner.appendChild(bottomVal);

  el.appendChild(topCorner);
  el.appendChild(center);
  el.appendChild(bottomCorner);

  if (isTrump) {
    const trumpPip = document.createElement('span');
    trumpPip.className = 'card-trump-pip';
    trumpPip.title = 'Trumpf';
    trumpPip.textContent = '★';
    el.appendChild(trumpPip);
  }

  if (interactive && typeof onSelect === 'function') {
    el.addEventListener('click', () => {
      if (!isLegal) return;
      onSelect(card.id);
    });
  }

  return el;
}

export function createSuitBadgeContent(suit) {
  const container = document.createElement('span');
  container.className = 'suit-badge-inner';

  if (!suit || !SUIT_META[suit]) {
    const txt = document.createElement('span');
    txt.textContent = 'Kein Trumpf';
    container.appendChild(txt);
    return container;
  }

  const meta = SUIT_META[suit];
  container.classList.add(`suit-pill-${suit}`);
  container.appendChild(createSuitSvg(suit, 'badge-svg-icon'));

  const txt = document.createElement('span');
  txt.textContent = meta.label;
  container.appendChild(txt);

  return container;
}
