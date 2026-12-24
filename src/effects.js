const CONFETTI_COLORS = [
  '#facc15',
  '#38bdf8',
  '#4ade80',
  '#f87171',
  '#a78bfa',
  '#fb923c',
  '#f472b6',
];

const SPARK_COLORS = ['#fde047', '#c4b5fd', '#f59e0b', '#e9d5ff'];

function prefersReducedMotion() {
  try {
    return Boolean(
      globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    );
  } catch {
    return false;
  }
}

function ensureLayer() {
  if (typeof document === 'undefined') return null;
  let layer = document.getElementById('fx-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'fx-layer';
    layer.className = 'fx-layer';
    layer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(layer);
  }
  return layer;
}

export function burstConfetti({ count = 28, durationMs = 1500, originY = 38 } = {}) {
  if (prefersReducedMotion()) return;
  const layer = ensureLayer();
  if (!layer) return;

  const frag = document.createDocumentFragment();
  const created = [];

  for (let i = 0; i < count; i += 1) {
    const piece = document.createElement('span');
    piece.className = 'fx-confetti';
    const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    const startX = 12 + Math.random() * 76;
    const driftX = (Math.random() - 0.5) * 160;
    const fallY = 220 + Math.random() * 280;
    const rot = (Math.random() - 0.5) * 720;
    const delay = Math.random() * 220;
    const w = 6 + Math.random() * 6;
    const h = 8 + Math.random() * 8;

    piece.style.left = `${startX}%`;
    piece.style.top = `${originY}%`;
    piece.style.width = `${w}px`;
    piece.style.height = `${h}px`;
    piece.style.backgroundColor = color;
    piece.style.setProperty('--fx-dx', `${driftX.toFixed(0)}px`);
    piece.style.setProperty('--fx-dy', `${fallY.toFixed(0)}px`);
    piece.style.setProperty('--fx-rot', `${rot.toFixed(0)}deg`);
    piece.style.animationDuration = `${durationMs + Math.random() * 400}ms`;
    piece.style.animationDelay = `${delay.toFixed(0)}ms`;

    frag.appendChild(piece);
    created.push(piece);
  }

  layer.appendChild(frag);
  setTimeout(() => {
    for (const p of created) p.remove();
  }, durationMs + 700);
}

export function burstMagicSparks({ count = 18 } = {}) {
  if (prefersReducedMotion()) return;
  const layer = ensureLayer();
  if (!layer) return;

  const frag = document.createDocumentFragment();
  const created = [];

  for (let i = 0; i < count; i += 1) {
    const spark = document.createElement('span');
    spark.className = 'fx-spark';
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
    const dist = 56 + Math.random() * 78;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    spark.style.left = '50%';
    spark.style.top = '44%';
    spark.style.backgroundColor = SPARK_COLORS[i % SPARK_COLORS.length];
    spark.style.setProperty('--fx-dx', `${dx.toFixed(1)}px`);
    spark.style.setProperty('--fx-dy', `${dy.toFixed(1)}px`);
    spark.style.animationDelay = `${(Math.random() * 80).toFixed(0)}ms`;
    frag.appendChild(spark);
    created.push(spark);
  }

  layer.appendChild(frag);
  setTimeout(() => {
    for (const s of created) s.remove();
  }, 900);
}

export function showFloatingEmote(name, emojiText) {
  const layer = ensureLayer();
  if (!layer) return;
  const bubble = document.createElement('div');
  bubble.className = 'fx-emote-bubble';
  const offset = (Math.random() - 0.5) * 28;
  bubble.style.left = `calc(50% + ${offset.toFixed(0)}px)`;
  const nameEl = document.createElement('span');
  nameEl.className = 'fx-emote-name';
  nameEl.textContent = name;
  const textEl = document.createElement('span');
  textEl.className = 'fx-emote-text';
  textEl.textContent = emojiText;
  bubble.appendChild(nameEl);
  bubble.appendChild(textEl);
  layer.appendChild(bubble);
  setTimeout(() => bubble.remove(), 2600);
}
