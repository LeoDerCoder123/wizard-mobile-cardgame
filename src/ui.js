import {
  SUITS,
  CARD_TYPES,
  determineLeadSuit,
  getLegalCards,
  determineTrickWinner,
  getForbiddenBid,
} from './engine.js';
import {
  SUIT_META,
  sortHand,
  getCardDisplayInfo,
  createCardElement,
  createSuitBadgeContent,
  createSuitSvg,
} from './cards.js';
import {
  isSfxMuted,
  toggleSfxMuted,
  playSelectCard,
  unlockSfx,
} from './sfx.js';

const EMOTE_CHOICES = Object.freeze([
  '👏 Stark!',
  '😱 Autsch!',
  '🤞 Bitte nicht!',
  '🧙 Magie!',
  '🤡 Oh nein!',
  '🔥 Läuft!',
]);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) {
    node.textContent = String(text);
  }
  return node;
}

function formatDurationLabel(mode) {
  if (mode === 'short5') return 'Kurzpartie (5 Runden)';
  if (mode === 'short10') return 'Kurzpartie (10 Runden)';
  return 'Original (alle Runden)';
}

function formatSignedPoints(pts) {
  if (pts > 0) return `+${pts}`;
  return String(pts);
}

export function createWizardUI(callbacks = {}) {
  const dom = {
    lobbyScreen: document.getElementById('lobby-screen'),
    tableScreen: document.getElementById('table-screen'),
    lobbyConnLed: document.getElementById('lobby-connection-led'),
    tableConnLed: document.getElementById('connection-led'),
    lobbyError: document.getElementById('lobby-error'),
    lobbyStatus: document.getElementById('lobby-status'),
    lobbyConnectPanel: document.getElementById('lobby-connect-panel'),
    lobbyRoomPanel: document.getElementById('lobby-room-panel'),
    nameInput: document.getElementById('name-input'),
    createRoomBtn: document.getElementById('create-room-btn'),
    joinCodeInput: document.getElementById('join-code-input'),
    joinCodeBtn: document.getElementById('join-code-btn'),
    roomCodeDisplay: document.getElementById('room-code-display'),
    copyLinkBtn: document.getElementById('copy-link-btn'),
    lobbyShareBtn: document.getElementById('lobby-share-btn'),
    lobbyPlayerCount: document.getElementById('lobby-player-count'),
    lobbyPlayerList: document.getElementById('lobby-player-list'),
    addBotBtn: document.getElementById('add-bot-btn'),
    hostSettingsCard: document.getElementById('host-settings-card'),
    durationSelect: document.getElementById('duration-select'),
    plusMinusToggle: document.getElementById('plus-minus-toggle'),
    guestWaitCard: document.getElementById('guest-wait-card'),
    guestSettingsSummary: document.getElementById('guest-settings-summary'),
    startGameBtn: document.getElementById('start-game-btn'),
    leaveRoomBtn: document.getElementById('leave-room-btn'),
    lobbyRulesBtn: document.getElementById('lobby-rules-btn'),
    lobbySfxBtn: document.getElementById('lobby-sfx-btn'),

    roundIndicator: document.getElementById('round-indicator'),
    trumpBadge: document.getElementById('trump-badge'),
    trumpBadgeContent: document.getElementById('trump-badge-content'),
    sfxToggleBtn: document.getElementById('sfx-toggle-btn'),
    truthBlockBtn: document.getElementById('truth-block-btn'),
    rulesBtn: document.getElementById('rules-btn'),
    shareBtn: document.getElementById('share-btn'),
    menuBtn: document.getElementById('menu-btn'),
    playersBar: document.getElementById('players-bar'),
    tableError: document.getElementById('table-error'),
    trickBanner: document.getElementById('trick-banner'),
    centerStatus: document.getElementById('center-status'),
    trickCards: document.getElementById('trick-cards'),
    chooseTrumpPanel: document.getElementById('choose-trump-panel'),
    biddingPanel: document.getElementById('bidding-panel'),
    roundSummaryPanel: document.getElementById('round-summary-panel'),
    gameOverPanel: document.getElementById('game-over-panel'),
    emoteBar: document.getElementById('emote-bar'),
    emoteToggleBtn: document.getElementById('emote-toggle-btn'),
    suitHint: document.getElementById('suit-hint'),
    playCardBtn: document.getElementById('play-card-btn'),
    handCards: document.getElementById('hand-cards'),

    modalBackdrop: document.getElementById('modal-backdrop'),
    modalTitle: document.getElementById('modal-title'),
    modalBody: document.getElementById('modal-body'),
    modalCloseBtn: document.getElementById('modal-close-btn'),
  };

  let selectedCardId = null;
  let activeModal = null; // 'truth' | 'rules' | 'share' | 'menu' | null
  let pendingMenuConfirm = null; // 'endEarly' | 'newGame' | 'leave' | null
  let latestView = {
    publicState: null,
    localHand: [],
    localPlayerId: null,
    isHost: false,
    connectionStatus: 'offline',
    shareUrl: '',
    errorMessage: '',
    statusMessage: '',
    busy: false,
  };

  function getHandSignature(hand, trumpSuit) {
    if (!Array.isArray(hand)) return '';
    return `${trumpSuit ?? 'none'}|${hand.map((c) => c.id).join(',')}`;
  }

  let lastHandRenderKey = '';

  function openModal(type) {
    activeModal = type;
    pendingMenuConfirm = null;
    renderModal();
  }

  function closeModal() {
    activeModal = null;
    pendingMenuConfirm = null;
    dom.modalBackdrop.hidden = true;
    dom.modalBody.replaceChildren();
  }

  function renderModal() {
    if (!activeModal) {
      dom.modalBackdrop.hidden = true;
      return;
    }

    dom.modalBody.replaceChildren();
    dom.modalBackdrop.hidden = false;

    if (activeModal === 'truth') {
      dom.modalTitle.textContent = 'Block der Wahrheit';
      const state = latestView.publicState;
      const players = state?.players ?? [];
      const truthBlock = state?.truthBlock ?? [];

      if (truthBlock.length === 0) {
        dom.modalBody.appendChild(
          el('p', 'muted-text', 'Noch keine abgeschlossene Runde vorhanden.')
        );
        return;
      }

      const wrap = el('div', 'summary-table-wrap');
      const table = buildTruthTable(players, truthBlock);
      wrap.appendChild(table);
      dom.modalBody.appendChild(wrap);
    } else if (activeModal === 'rules') {
      dom.modalTitle.textContent = 'Wizard — Kurzregeln';
      const list = el('ul', 'rules-list');
      const items = [
        '60 Karten: 4 Farben (Menschen/Blau, Elfen/Grün, Zwerge/Rot, Riesen/Gelb) mit Werten 1–13, plus 4 Zauberer (Z) und 4 Narren (N).',
        'In Runde r erhält jeder r Karten. Die oberste Restkarte bestimmt Trumpf (Zahl = Farbe, Narr = kein Trumpf, Zauberer = Geber wählt Farbe).',
        'Ansage: Beginnend links vom Geber sagt jeder 0..r Stiche an. Bei aktivem „Plus/Minus Eins“ darf der Geber nicht die Zahl ansagen, mit der die Summe genau r ergibt.',
        'Bedienpflicht: Die erste Nicht-Narr-Karte bestimmt die Bedienfarbe (bei Zauberer zuerst keine Bedienpflicht). Hast du diese Farbe, musst du bedienen — außer du spielst einen Zauberer (Z) oder Narren (N).',
        'Stichgewinn: 1. Erster Zauberer, sonst 2. höchster Trumpf, sonst 3. höchste Bedienfarbe, sonst 4. erster Narr.',
        'Punkte: Exakte Ansage = +20 plus 10 pro Stich. Abweichung = -10 pro Stich Differenz.',
      ];
      for (const text of items) {
        list.appendChild(el('li', '', text));
      }
      dom.modalBody.appendChild(list);
    } else if (activeModal === 'share') {
      dom.modalTitle.textContent = 'Freunde einladen';
      const code = latestView.publicState?.roomCode ?? '';
      const url = latestView.shareUrl ?? '';

      const codeBox = el('div', 'lobby-card');
      codeBox.appendChild(el('span', 'field-label', 'Raumcode'));
      codeBox.appendChild(el('div', 'room-code-value', code));
      dom.modalBody.appendChild(codeBox);

      const urlGroup = el('div', 'field-group');
      urlGroup.appendChild(el('label', 'field-label', 'Direkt-Link'));
      const urlInput = document.createElement('input');
      urlInput.type = 'text';
      urlInput.readOnly = true;
      urlInput.className = 'text-input';
      urlInput.value = url;
      urlInput.addEventListener('focus', () => urlInput.select());
      urlGroup.appendChild(urlInput);
      dom.modalBody.appendChild(urlGroup);

      const copyBtn = el('button', 'btn btn-primary btn-block', 'Link kopieren');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', () => {
        callbacks.onCopyLink?.();
      });
      dom.modalBody.appendChild(copyBtn);
    } else if (activeModal === 'menu') {
      dom.modalTitle.textContent = 'Spielmenü';
      const state = latestView.publicState;
      const isHostView = Boolean(latestView.isHost);
      const completedRounds = state?.truthBlock?.length ?? 0;

      const buildMenuCard = ({ key, title, desc, btnLabel, btnClass, testId, onConfirm }) => {
        const card = el('div', 'menu-action-card');
        const info = el('div', 'menu-action-info');
        info.appendChild(el('strong', 'menu-action-title', title));
        info.appendChild(el('p', 'menu-action-desc', desc));
        card.appendChild(info);

        if (pendingMenuConfirm === key) {
          const confirmRow = el('div', 'menu-confirm-row');
          const yesBtn = el('button', `btn ${btnClass}`, 'Ja, bestätigen');
          yesBtn.type = 'button';
          yesBtn.dataset.testid = `${testId}-confirm`;
          yesBtn.addEventListener('click', () => {
            closeModal();
            onConfirm?.();
          });
          const cancelBtn = el('button', 'btn btn-ghost', 'Abbrechen');
          cancelBtn.type = 'button';
          cancelBtn.addEventListener('click', () => {
            pendingMenuConfirm = null;
            renderModal();
          });
          confirmRow.appendChild(cancelBtn);
          confirmRow.appendChild(yesBtn);
          card.appendChild(confirmRow);
        } else {
          const actionBtn = el('button', `btn ${btnClass} btn-block`, btnLabel);
          actionBtn.type = 'button';
          actionBtn.dataset.testid = testId;
          actionBtn.addEventListener('click', () => {
            pendingMenuConfirm = key;
            renderModal();
          });
          card.appendChild(actionBtn);
        }
        return card;
      };

      if (isHostView && state && state.phase !== 'LOBBY' && state.phase !== 'GAME_OVER') {
        dom.modalBody.appendChild(
          buildMenuCard({
            key: 'endEarly',
            title: 'Spiel vorzeitig auswerten',
            desc:
              completedRounds > 0
                ? `Beendet die Partie sofort und kürt die Sieger aus den ${completedRounds} abgeschlossenen Runden. Die laufende Runde zählt nicht.`
                : 'Beendet die Partie sofort (bisher 0 abgeschlossene Runden — alle stehen bei 0 Punkten).',
            btnLabel: 'Beenden & auswerten',
            btnClass: 'btn-primary',
            testId: 'menu-end-early-btn',
            onConfirm: () => callbacks.onEndGameEarly?.(),
          })
        );
      }

      if (isHostView && state && state.phase !== 'LOBBY') {
        dom.modalBody.appendChild(
          buildMenuCard({
            key: 'newGame',
            title: 'Neues Spiel (selber Raum)',
            desc: 'Bricht die aktuelle Partie ab, setzt Punkte zurück und kehrt mit allen Spielern in die Lobby zurück.',
            btnLabel: 'Neues Spiel starten',
            btnClass: 'btn-secondary',
            testId: 'menu-new-game-btn',
            onConfirm: () => callbacks.onNewGame?.(),
          })
        );
      }

      dom.modalBody.appendChild(
        buildMenuCard({
          key: 'leave',
          title: 'Raum verlassen',
          desc: isHostView
            ? 'Trennt dich vom Raum. Dein lokaler Spielstand für diesen Raum wird gelöscht.'
            : 'Kehrt zurück zum Startbildschirm.',
          btnLabel: 'Raum verlassen',
          btnClass: 'btn-danger',
          testId: 'menu-leave-room-btn',
          onConfirm: () => callbacks.onLeaveRoom?.(),
        })
      );
    }
  }

  function buildTruthTable(players, truthBlock) {
    const table = el('table', 'truth-table');
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    headRow.appendChild(el('th', '', 'Rd'));
    for (const p of players) {
      headRow.appendChild(el('th', '', p.name));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const row of truthBlock) {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', '', String(row.round)));
      for (const p of players) {
        const entry = (row.entries ?? []).find((e) => e.playerId === p.id);
        const td = document.createElement('td');
        if (!entry) {
          td.textContent = '–';
        } else {
          const top = el('div', '', `${entry.won}/${entry.bid}`);
          const bottom = el(
            'div',
            entry.roundPoints >= 0 ? 'points-pos' : 'points-neg',
            `${entry.totalScore} (${formatSignedPoints(entry.roundPoints)})`
          );
          td.appendChild(top);
          td.appendChild(bottom);
        }
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    return table;
  }

  function updateConnectionLed(status) {
    const normalized =
      status === 'connected'
        ? 'connected'
        : status === 'reconnecting' || status === 'connecting'
          ? 'reconnecting'
          : 'offline';
    const labelMap = {
      connected: 'Verbunden',
      reconnecting: status === 'connecting' ? 'Verbinde…' : 'Verbinde neu…',
      offline: 'Offline',
    };
    for (const led of [dom.lobbyConnLed, dom.tableConnLed]) {
      if (!led) continue;
      led.dataset.status = normalized;
      led.setAttribute('aria-label', `Verbindungsstatus: ${labelMap[normalized]}`);
      led.title = labelMap[normalized];
    }
  }

  function renderLobby(view) {
    const { publicState, localPlayerId, isHost, errorMessage, statusMessage, busy } =
      view;

    dom.lobbyScreen.hidden = false;
    dom.tableScreen.hidden = true;

    if (errorMessage) {
      dom.lobbyError.textContent = errorMessage;
      dom.lobbyError.hidden = false;
    } else {
      dom.lobbyError.hidden = true;
    }

    if (statusMessage) {
      dom.lobbyStatus.textContent = statusMessage;
      dom.lobbyStatus.hidden = false;
    } else {
      dom.lobbyStatus.hidden = true;
    }

    const inRoom = Boolean(publicState && publicState.roomCode);
    dom.lobbyConnectPanel.hidden = inRoom;
    dom.lobbyRoomPanel.hidden = !inRoom;

    dom.createRoomBtn.disabled = busy;
    dom.joinCodeBtn.disabled = busy;

    if (!inRoom) {
      return;
    }

    dom.roomCodeDisplay.textContent = publicState.roomCode;
    const players = publicState.players ?? [];
    dom.lobbyPlayerCount.textContent = String(players.length);

    dom.lobbyPlayerList.replaceChildren();
    for (const p of players) {
      const li = el('li', 'lobby-player-item');
      const info = el('div', 'lobby-player-info');
      const dot = el(
        'span',
        `mini-conn-dot ${p.connected === false ? 'is-offline' : ''}`
      );
      info.appendChild(dot);
      info.appendChild(el('span', 'lobby-player-name', p.name));

      if (p.isHost) {
        info.appendChild(el('span', 'tag-pill tag-host', 'Host'));
      }
      if (p.isBot) {
        info.appendChild(el('span', 'tag-pill tag-bot', 'KI-Bot'));
      }
      if (p.id === localPlayerId) {
        info.appendChild(el('span', 'tag-pill', 'Du'));
      }

      li.appendChild(info);

      if (isHost && p.isBot) {
        const rmBtn = el('button', 'btn btn-danger btn-sm', 'Entfernen');
        rmBtn.type = 'button';
        rmBtn.dataset.testid = `remove-bot-btn-${p.id}`;
        rmBtn.addEventListener('click', () => callbacks.onRemoveBot?.(p.id));
        li.appendChild(rmBtn);
      }

      dom.lobbyPlayerList.appendChild(li);
    }

    dom.addBotBtn.hidden = !isHost;
    dom.addBotBtn.disabled = players.length >= 6;

    dom.hostSettingsCard.hidden = !isHost;
    dom.guestWaitCard.hidden = isHost;

    if (isHost) {
      dom.durationSelect.value = publicState.settings?.durationMode ?? 'original';
      dom.plusMinusToggle.checked = Boolean(publicState.settings?.plusMinusOne);
    } else {
      const dur = formatDurationLabel(publicState.settings?.durationMode);
      const pm = publicState.settings?.plusMinusOne ? 'AN' : 'AUS';
      dom.guestSettingsSummary.textContent = `Dauer: ${dur} · Plus/Minus Eins: ${pm}`;
    }

    dom.startGameBtn.hidden = !isHost;
    dom.startGameBtn.disabled = players.length < 3 || players.length > 6;
  }

  function renderTopBar(publicState) {
    dom.roundIndicator.textContent = `Rd ${publicState.round}/${publicState.maxRounds}`;
    dom.trumpBadgeContent.replaceChildren(
      createSuitBadgeContent(publicState.trumpSuit)
    );
    const suitClass =
      publicState.trumpSuit && SUIT_META[publicState.trumpSuit]
        ? `is-${publicState.trumpSuit}`
        : 'is-none';
    dom.trumpBadge.className = `trump-badge ${suitClass}`;
  }

  function renderPlayersBar(publicState, localPlayerId) {
    dom.playersBar.replaceChildren();
    const players = publicState.players ?? [];

    for (let i = 0; i < players.length; i += 1) {
      const p = players[i];
      const isActive =
        publicState.currentTurnIndex === i &&
        (publicState.phase === 'CHOOSE_TRUMP' ||
          publicState.phase === 'BIDDING' ||
          publicState.phase === 'PLAYING');
      const isMe = p.id === localPlayerId;

      const chip = el(
        'div',
        `player-chip ${isActive ? 'is-active' : ''} ${isMe ? 'is-me' : ''}`
      );
      chip.dataset.testid = `player-seat-${i}`;

      const top = el('div', 'player-chip-top');
      top.appendChild(
        el('span', 'player-chip-name', isMe ? `${p.name} (Du)` : p.name)
      );

      const badges = el('span', 'player-chip-badges');
      if (i === publicState.dealerIndex) {
        const dBadge = el('span', 'dealer-badge', 'D');
        dBadge.title = 'Geber';
        badges.appendChild(dBadge);
      }
      const connDot = el(
        'span',
        `mini-conn-dot ${p.connected === false ? 'is-offline' : ''}`
      );
      badges.appendChild(connDot);
      top.appendChild(badges);

      const stats = el('div', 'player-chip-stats');
      const hasBid = p.bid !== null && p.bid !== undefined;
      const bidText = hasBid ? String(p.bid) : '–';
      const won = p.tricksWon ?? 0;
      const isHit = hasBid && won === p.bid;
      const isBust = hasBid && won > p.bid;
      const tricksBadge = el(
        'span',
        `player-stat-tricks ${isHit ? 'is-hit' : ''} ${isBust ? 'is-bust' : ''}`,
        `${won}/${bidText}${isHit && publicState.phase !== 'BIDDING' ? ' ✓' : ''}`
      );
      tricksBadge.title = 'Gewonnene Stiche / Ansage';
      const scoreBadge = el(
        'span',
        'player-stat-score',
        `${p.totalScore ?? 0} P.`
      );
      stats.appendChild(tricksBadge);
      stats.appendChild(scoreBadge);

      chip.appendChild(top);
      chip.appendChild(stats);
      dom.playersBar.appendChild(chip);
    }
  }

  function renderCenterTable(view) {
    const { publicState, localPlayerId, isHost, errorMessage } = view;
    const players = publicState.players ?? [];
    const localPlayerIndex = players.findIndex((p) => p.id === localPlayerId);

    if (errorMessage) {
      dom.tableError.textContent = errorMessage;
      dom.tableError.hidden = false;
    } else {
      dom.tableError.hidden = true;
    }

    // 1. TRICK_COMPLETE banner strictly from publicState.phase === 'TRICK_COMPLETE'
    if (publicState.phase === 'TRICK_COMPLETE' && publicState.lastTrickResult) {
      const winnerIdx = publicState.lastTrickResult.winnerIndex;
      const winnerName = players[winnerIdx]?.name ?? 'Spieler';
      dom.trickBanner.textContent = `${winnerName} gewinnt den Stich!`;
      dom.trickBanner.hidden = false;
    } else {
      dom.trickBanner.hidden = true;
      dom.trickBanner.textContent = '';
    }

    // 2. Center header: real visual Trump card top-left + status/pills on the right
    dom.centerStatus.replaceChildren();

    const activePlayer =
      Number.isInteger(publicState.currentTurnIndex) &&
      players[publicState.currentTurnIndex];

    let promptText = '';
    if (publicState.phase === 'CHOOSE_TRUMP') {
      const dealerName = players[publicState.dealerIndex]?.name ?? 'Geber';
      promptText =
        localPlayerIndex === publicState.dealerIndex
          ? 'Du bist Geber — wähle die Trumpffarbe!'
          : `${dealerName} wählt die Trumpffarbe …`;
    } else if (publicState.phase === 'BIDDING') {
      promptText = activePlayer
        ? activePlayer.id === localPlayerId
          ? 'Du bist dran: Sage deine Stiche an!'
          : `${activePlayer.name} sagt an …`
        : 'Ansagephase';
    } else if (publicState.phase === 'PLAYING') {
      const trickText = `Stich ${publicState.trickNumber}/${publicState.round}`;
      promptText = activePlayer
        ? activePlayer.id === localPlayerId
          ? `${trickText} · Du bist am Zug`
          : `${trickText} · ${activePlayer.name} spielt …`
        : trickText;
    } else if (publicState.phase === 'TRICK_COMPLETE') {
      promptText = `Stich ${publicState.trickNumber}/${publicState.round} beendet`;
    } else if (publicState.phase === 'ROUND_SUMMARY') {
      promptText = `Runde ${publicState.round} beendet`;
    } else if (publicState.phase === 'GAME_OVER') {
      promptText = 'Spiel beendet!';
    }

    const trickToRender =
      publicState.phase === 'TRICK_COMPLETE' &&
      publicState.lastTrickResult?.cards?.length
        ? publicState.lastTrickResult.cards
        : publicState.currentTrick ?? [];

    const tableHeader = el('div', 'table-top-strip');

    // Top-left full visual Trump card slot
    if (publicState.phase !== 'LOBBY' && publicState.round > 0) {
      const trumpSlot = el('div', 'trump-card-corner');
      trumpSlot.dataset.testid = 'trump-card-corner';
      if (publicState.trumpCard) {
        const trumpCardEl = createCardElement(publicState.trumpCard, {
          trumpSuit: publicState.trumpSuit,
          interactive: false,
          compact: true,
        });
        trumpCardEl.classList.add('card-trump-corner');
        trumpSlot.appendChild(trumpCardEl);
        if (publicState.trumpCard.type === CARD_TYPES.WIZARD) {
          const cap = el('div', 'trump-card-caption');
          if (publicState.trumpSuit && SUIT_META[publicState.trumpSuit]) {
            cap.appendChild(createSuitBadgeContent(publicState.trumpSuit));
          } else {
            cap.textContent = 'Farbwahl';
          }
          trumpSlot.appendChild(cap);
        } else if (publicState.trumpCard.type === CARD_TYPES.JESTER) {
          trumpSlot.appendChild(el('span', 'trump-card-caption', 'Kein Trumpf'));
        } else {
          trumpSlot.appendChild(el('span', 'trump-card-caption', 'Trumpf'));
        }
      } else {
        const emptyCard = el('div', 'trump-card-placeholder');
        emptyCard.appendChild(el('span', '', 'Kein\nTrumpf'));
        trumpSlot.appendChild(emptyCard);
        trumpSlot.appendChild(el('span', 'trump-card-caption', 'Letzte Rd.'));
      }
      tableHeader.appendChild(trumpSlot);
    }

    // Right side: status prompt + compact badges
    const headerRight = el('div', 'table-top-meta');

    if (promptText) {
      headerRight.appendChild(
        el(
          'div',
          `status-prompt-line ${activePlayer?.id === localPlayerId && (publicState.phase === 'CHOOSE_TRUMP' || publicState.phase === 'BIDDING' || publicState.phase === 'PLAYING') ? 'is-my-turn' : ''}`,
          promptText
        )
      );
    }

    const infoRow = el('div', 'table-info-row');

    if (
      trickToRender.length > 0 &&
      (publicState.phase === 'PLAYING' || publicState.phase === 'TRICK_COMPLETE')
    ) {
      const leadSuit = determineLeadSuit(trickToRender);
      const leadPill = el(
        'div',
        `lead-suit-pill ${leadSuit ? `is-${leadSuit}` : 'is-free'}`
      );
      if (leadSuit && SUIT_META[leadSuit]) {
        leadPill.appendChild(el('span', 'field-label', 'Bedienen'));
        leadPill.appendChild(createSuitBadgeContent(leadSuit));
      } else {
        leadPill.appendChild(el('span', 'field-label', 'Bedienen'));
        leadPill.appendChild(el('span', 'trump-preview-text', 'Freie Wahl'));
      }
      infoRow.appendChild(leadPill);
    }

    // Ansagen-Spannungsbarometer during BIDDING / PLAYING / TRICK_COMPLETE
    if (
      (publicState.phase === 'PLAYING' ||
        publicState.phase === 'TRICK_COMPLETE' ||
        publicState.phase === 'BIDDING') &&
      players.some((p) => p.bid !== null && p.bid !== undefined)
    ) {
      const totalBids = players.reduce((acc, p) => acc + (Number.isInteger(p.bid) ? p.bid : 0), 0);
      const allBid = players.every((p) => Number.isInteger(p.bid));
      const diff = totalBids - publicState.round;
      const moodClass = allBid
        ? diff === 0
          ? 'is-exact'
          : diff > 0
            ? 'is-over'
            : 'is-under'
        : '';
      const moodLabel = allBid
        ? diff === 0
          ? 'Genau'
          : diff > 0
            ? `+${diff} zu hoch`
            : `${diff} frei`
        : 'bisher';
      const bidSumPill = el('div', `bid-sum-pill ${moodClass}`);
      bidSumPill.appendChild(el('span', 'field-label', 'Ansagen'));
      bidSumPill.appendChild(
        el('span', 'trump-preview-text', `${totalBids}/${publicState.round} · ${moodLabel}`)
      );
      infoRow.appendChild(bidSumPill);
    }

    if (infoRow.childNodes.length > 0) {
      headerRight.appendChild(infoRow);
    }

    tableHeader.appendChild(headerRight);
    dom.centerStatus.appendChild(tableHeader);

    // 3. Trick Cards (adaptive layout: 1-3 row, 4-6 clean 3-col grid)
    dom.trickCards.replaceChildren();
    const showTrickStage =
      trickToRender.length > 0 || publicState.phase === 'PLAYING';
    dom.trickCards.hidden = !showTrickStage;
    dom.trickCards.classList.toggle('is-empty', trickToRender.length === 0);
    dom.trickCards.classList.toggle('is-dense', trickToRender.length >= 4);

    let leadingTrickPosition = -1;
    if (trickToRender.length > 0) {
      try {
        const currentLead = determineTrickWinner(
          trickToRender,
          publicState.trumpSuit
        );
        leadingTrickPosition = currentLead.index;
      } catch {
        leadingTrickPosition = -1;
      }
    }

    if (
      trickToRender.length === 0 &&
      publicState.phase === 'PLAYING'
    ) {
      const starterName = activePlayer?.name ?? 'Startspieler';
      const placeholder = el(
        'div',
        'trick-empty-hint',
        activePlayer?.id === localPlayerId
          ? 'Du spielst die 1. Karte dieses Stichs'
          : `Warte auf 1. Karte von ${starterName} …`
      );
      dom.trickCards.appendChild(placeholder);
    } else {
      trickToRender.forEach((entry, idx) => {
        const isFirst = idx === 0;
        const isWinner = idx === leadingTrickPosition;
        const slot = el(
          'div',
          `trick-slot ${isFirst ? 'is-first' : ''} ${isWinner ? 'is-winner-slot' : ''}`
        );

        const orderBadge = el(
          'span',
          `trick-order-badge ${isFirst ? 'is-first' : ''}`,
          isFirst ? '1. Start' : `${idx + 1}.`
        );
        orderBadge.title = isFirst
          ? 'Zuerst gelegte Karte'
          : `${idx + 1}. gelegte Karte`;

        const cardEl = createCardElement(entry.card, {
          trumpSuit: publicState.trumpSuit,
          interactive: false,
          compact: true,
          isWinning: isWinner,
        });
        const pName = players[entry.playerIndex]?.name ?? 'Spieler';
        const nameLabel = el(
          'span',
          `trick-slot-player ${isWinner ? 'is-winner' : ''}`,
          isWinner ? `★ ${pName}` : pName
        );
        slot.appendChild(orderBadge);
        slot.appendChild(cardEl);
        slot.appendChild(nameLabel);
        dom.trickCards.appendChild(slot);
      });
    }

    // 4. Phase Mid-Panels inside Row 3
    dom.chooseTrumpPanel.hidden = true;
    dom.biddingPanel.hidden = true;
    dom.roundSummaryPanel.hidden = true;
    dom.gameOverPanel.hidden = true;

    if (publicState.phase === 'CHOOSE_TRUMP') {
      dom.chooseTrumpPanel.hidden = false;
      dom.chooseTrumpPanel.replaceChildren();
      if (localPlayerIndex === publicState.dealerIndex) {
        dom.chooseTrumpPanel.appendChild(
          el('h3', 'mid-panel-title', 'Trumpffarbe wählen')
        );
        dom.chooseTrumpPanel.appendChild(
          el(
            'p',
            'mid-panel-subtitle',
            'Ein Zauberer wurde aufgedeckt. Wähle genau eine Farbe:'
          )
        );
        const grid = el('div', 'trump-choice-grid');
        for (const suit of SUITS) {
          const meta = SUIT_META[suit];
          const btn = el(
            'button',
            `btn trump-choice-btn trump-choice-${suit}`
          );
          btn.type = 'button';
          btn.dataset.testid = `choose-trump-${suit}`;
          btn.appendChild(createSuitSvg(suit, 'badge-svg-icon'));
          btn.appendChild(el('span', '', meta.label));
          btn.addEventListener('click', () => callbacks.onChooseTrump?.(suit));
          grid.appendChild(btn);
        }
        dom.chooseTrumpPanel.appendChild(grid);
      } else {
        const dealerName = players[publicState.dealerIndex]?.name ?? 'Geber';
        dom.chooseTrumpPanel.appendChild(
          el('p', 'mid-panel-subtitle', `${dealerName} wählt eine Trumpffarbe …`)
        );
      }
    } else if (publicState.phase === 'BIDDING') {
      dom.biddingPanel.hidden = false;
      dom.biddingPanel.replaceChildren();
      const isMyBid = localPlayerIndex === publicState.currentTurnIndex;
      if (isMyBid) {
        dom.biddingPanel.appendChild(
          el('h3', 'mid-panel-title', 'Wie viele Stiche machst du?')
        );

        const bids = players.map((p) => p.bid);
        const forbidden = getForbiddenBid(
          publicState.round,
          bids,
          localPlayerIndex,
          publicState.dealerIndex,
          players.length,
          Boolean(publicState.settings?.plusMinusOne)
        );

        if (forbidden !== null) {
          dom.biddingPanel.appendChild(
            el(
              'p',
              'mid-panel-subtitle',
              `Plus/Minus Eins aktiv: ${forbidden} ist für dich als Geber gesperrt.`
            )
          );
        }

        const grid = el('div', 'bid-grid');
        for (let n = 0; n <= publicState.round; n += 1) {
          const isForbidden = forbidden !== null && n === forbidden;
          const btn = el('button', 'bid-pill', String(n));
          btn.type = 'button';
          btn.dataset.testid = `bid-btn-${n}`;
          btn.dataset.forbidden = isForbidden ? 'true' : 'false';
          btn.disabled = isForbidden;
          if (isForbidden) {
            btn.setAttribute('aria-disabled', 'true');
            btn.title = 'Verboten durch Plus/Minus Eins';
          } else {
            btn.addEventListener('click', () => callbacks.onBid?.(n));
          }
          grid.appendChild(btn);
        }
        dom.biddingPanel.appendChild(grid);
      } else {
        const bidderName = activePlayer?.name ?? 'Mitspieler';
        dom.biddingPanel.appendChild(
          el('p', 'mid-panel-subtitle', `Warte auf Ansage von ${bidderName} …`)
        );
      }
    } else if (publicState.phase === 'ROUND_SUMMARY') {
      dom.roundSummaryPanel.hidden = false;
      dom.roundSummaryPanel.replaceChildren();
      dom.roundSummaryPanel.appendChild(
        el(
          'h3',
          'mid-panel-title',
          `Auswertung Runde ${publicState.round}/${publicState.maxRounds}`
        )
      );

      const latestTruth =
        publicState.truthBlock?.[publicState.truthBlock.length - 1];
      const wrap = el('div', 'summary-table-wrap');
      const table = el('table', 'summary-table');
      const thead = document.createElement('thead');
      const htr = document.createElement('tr');
      for (const h of ['Spieler', 'Ans.', 'Stiche', 'Runde', 'Gesamt']) {
        htr.appendChild(el('th', '', h));
      }
      thead.appendChild(htr);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      for (const p of players) {
        const entry = (latestTruth?.entries ?? []).find((e) => e.playerId === p.id);
        const tr = document.createElement('tr');
        tr.appendChild(el('td', '', p.name));
        tr.appendChild(el('td', '', String(entry?.bid ?? p.bid ?? 0)));
        tr.appendChild(el('td', '', String(entry?.won ?? p.tricksWon ?? 0)));
        const pts = entry?.roundPoints ?? 0;
        tr.appendChild(
          el(
            'td',
            pts >= 0 ? 'points-pos' : 'points-neg',
            formatSignedPoints(pts)
          )
        );
        tr.appendChild(
          el('td', '', String(entry?.totalScore ?? p.totalScore ?? 0))
        );
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      dom.roundSummaryPanel.appendChild(wrap);

      if (isHost) {
        const nextBtn = el(
          'button',
          'btn btn-primary btn-block',
          'Nächste Runde'
        );
        nextBtn.type = 'button';
        nextBtn.dataset.testid = 'next-round-btn';
        nextBtn.addEventListener('click', () => callbacks.onNextRound?.());
        dom.roundSummaryPanel.appendChild(nextBtn);
      } else {
        dom.roundSummaryPanel.appendChild(
          el('p', 'mid-panel-subtitle', 'Warte darauf, dass der Host fortfährt …')
        );
      }
    } else if (publicState.phase === 'GAME_OVER') {
      dom.gameOverPanel.hidden = false;
      dom.gameOverPanel.replaceChildren();
      dom.gameOverPanel.appendChild(el('h3', 'mid-panel-title', 'Endergebnis'));

      const winners = publicState.winners ?? [];
      const winnerNames = winners.map((w) => w.name).join(' & ');
      const topScore = winners[0]?.totalScore ?? 0;
      dom.gameOverPanel.appendChild(
        el(
          'div',
          'podium-banner',
          winners.length > 1
            ? `Unentschieden! Sieger: ${winnerNames} (${topScore} Pkt)`
            : `Sieger: ${winnerNames} (${topScore} Pkt)`
        )
      );

      if (publicState.endedEarly) {
        const doneCount = publicState.truthBlock?.length ?? 0;
        dom.gameOverPanel.appendChild(
          el(
            'p',
            'mid-panel-subtitle',
            `Vorzeitig ausgewertet · ${doneCount} abgeschlossene ${doneCount === 1 ? 'Runde' : 'Runden'} gewertet.`
          )
        );
      }

      // Ranked list with medals
      const ranking = players
        .slice()
        .sort((a, b) => (b.totalScore ?? 0) - (a.totalScore ?? 0));
      const rankWrap = el('div', 'summary-table-wrap');
      const rankTable = el('table', 'summary-table podium-table');
      const rtBody = document.createElement('tbody');
      const medals = ['🥇', '🥈', '🥉'];
      let prevScore = null;
      let displayRank = 0;
      ranking.forEach((p, idx) => {
        const sc = p.totalScore ?? 0;
        if (sc !== prevScore) {
          displayRank = idx;
          prevScore = sc;
        }
        const medal = medals[displayRank] ?? `${displayRank + 1}.`;
        const tr = document.createElement('tr');
        if (displayRank === 0) tr.className = 'podium-row-gold';
        tr.appendChild(el('td', '', `${medal} ${p.name}`));
        tr.appendChild(el('td', 'podium-score-cell', `${sc} Pkt`));
        rtBody.appendChild(tr);
      });
      rankTable.appendChild(rtBody);
      rankWrap.appendChild(rankTable);
      dom.gameOverPanel.appendChild(rankWrap);

      // Full Truth Block directly on Endscreen
      if (publicState.truthBlock?.length) {
        dom.gameOverPanel.appendChild(
          el('h4', 'mid-panel-subtitle', 'Block der Wahrheit')
        );
        const tbWrap = el('div', 'summary-table-wrap');
        tbWrap.appendChild(buildTruthTable(players, publicState.truthBlock));
        dom.gameOverPanel.appendChild(tbWrap);
      }

      if (isHost) {
        const newBtn = el(
          'button',
          'btn btn-primary btn-block',
          'Neue Partie (selber Raum)'
        );
        newBtn.type = 'button';
        newBtn.dataset.testid = 'new-game-btn';
        newBtn.addEventListener('click', () => callbacks.onNewGame?.());
        dom.gameOverPanel.appendChild(newBtn);
      } else {
        dom.gameOverPanel.appendChild(
          el(
            'p',
            'mid-panel-subtitle',
            'Der Host kann eine neue Partie im selben Raum starten.'
          )
        );
      }
    }
  }

  function renderHand(view) {
    const { publicState, localHand, localPlayerId } = view;
    const players = publicState.players ?? [];
    const localPlayerIndex = players.findIndex((p) => p.id === localPlayerId);
    const isMyPlayTurn =
      publicState.phase === 'PLAYING' &&
      localPlayerIndex !== -1 &&
      localPlayerIndex === publicState.currentTurnIndex;

    const hand = Array.isArray(localHand) ? localHand : [];
    const sorted = sortHand(hand, publicState.trumpSuit);
    const trick = publicState.currentTrick ?? [];

    const legalCards = isMyPlayTurn ? getLegalCards(sorted, trick) : [];
    const legalIdSet = new Set(legalCards.map((c) => c.id));
    const leadSuit = isMyPlayTurn ? determineLeadSuit(trick) : null;
    const isSuitRestricted =
      isMyPlayTurn &&
      leadSuit !== null &&
      sorted.some((c) => c.type === CARD_TYPES.NUMBER && c.suit === leadSuit);

    if (isSuitRestricted && SUIT_META[leadSuit]) {
      dom.suitHint.textContent = `Farbzwang: ${SUIT_META[leadSuit].label} bedienen`;
      dom.suitHint.hidden = false;
    } else {
      dom.suitHint.hidden = true;
      dom.suitHint.textContent = '';
    }

    // Preserve selectedCardId across non-hand-changing updates while card stays legal
    if (
      !isMyPlayTurn ||
      !selectedCardId ||
      !sorted.some((c) => c.id === selectedCardId) ||
      !legalIdSet.has(selectedCardId)
    ) {
      selectedCardId = null;
    }

    dom.playCardBtn.disabled = !isMyPlayTurn || !selectedCardId;
    if (isMyPlayTurn && selectedCardId) {
      const selCard = sorted.find((c) => c.id === selectedCardId);
      const selInfo = selCard ? getCardDisplayInfo(selCard) : null;
      dom.playCardBtn.textContent = selInfo
        ? `${selInfo.title} spielen`
        : 'Ausspielen';
    } else {
      dom.playCardBtn.textContent = 'Ausspielen';
    }

    const prevScrollLeft = dom.handCards.scrollLeft;
    const handRenderKey = `${getHandSignature(sorted, publicState.trumpSuit)}|turn:${isMyPlayTurn}|sel:${selectedCardId ?? ''}|legal:${[...legalIdSet].join(',')}`;

    if (handRenderKey !== lastHandRenderKey) {
      lastHandRenderKey = handRenderKey;
      dom.handCards.replaceChildren();

      const count = sorted.length;
      const isTwoRow = count >= 10;
      const isMedium = count >= 6 && count < 10;
      dom.handCards.classList.toggle('is-two-row', isTwoRow);
      dom.handCards.classList.toggle('is-medium', isMedium);
      dom.handCards.dataset.cardCount = String(count);

      const makeHandCardEl = (card) => {
        const isLegal = isMyPlayTurn ? legalIdSet.has(card.id) : false;
        const isBlocked = isMyPlayTurn && !isLegal;
        const isSelected = isLegal && selectedCardId === card.id;

        return createCardElement(card, {
          trumpSuit: publicState.trumpSuit,
          isLegal,
          isBlocked,
          isSelected,
          compact: isTwoRow,
          interactive: true,
          onSelect: (cardId) => {
            if (!isMyPlayTurn || !legalIdSet.has(cardId)) return;
            if (selectedCardId === cardId) {
              // Second tap plays card immediately
              selectedCardId = null;
              callbacks.onPlayCard?.(cardId);
            } else {
              selectedCardId = cardId;
              playSelectCard();
              renderHand(latestView);
            }
          },
        });
      };

      if (isTwoRow) {
        dom.handCards.classList.remove('is-five');
        const splitIdx = Math.ceil(count / 2);
        const topRow = el('div', 'hand-row hand-row-top');
        const bottomRow = el('div', 'hand-row hand-row-bottom');
        const maxPerRow = Math.max(splitIdx, count - splitIdx);
        // Exact overlap so 10..20 cards fit cleanly inside ~370px mobile width with readable corners
        const overlapPx =
          maxPerRow <= 6
            ? 2
            : maxPerRow <= 7
              ? -7
              : maxPerRow <= 8
                ? -14
                : maxPerRow <= 9
                  ? -19
                  : -24;
        topRow.style.setProperty('--hand-overlap', `${overlapPx}px`);
        bottomRow.style.setProperty('--hand-overlap', `${overlapPx}px`);

        sorted.slice(0, splitIdx).forEach((card) => topRow.appendChild(makeHandCardEl(card)));
        sorted.slice(splitIdx).forEach((card) => bottomRow.appendChild(makeHandCardEl(card)));
        dom.handCards.appendChild(topRow);
        dom.handCards.appendChild(bottomRow);
      } else {
        if (isMedium) {
          const overlapPx =
            count <= 6 ? -3 : count <= 7 ? -13 : count <= 8 ? -20 : -26;
          dom.handCards.style.setProperty('--hand-overlap', `${overlapPx}px`);
        } else {
          dom.handCards.style.removeProperty('--hand-overlap');
        }
        dom.handCards.classList.toggle('is-five', count === 5);
        for (const card of sorted) {
          dom.handCards.appendChild(makeHandCardEl(card));
        }
      }

      dom.handCards.scrollLeft = prevScrollLeft;
    }
  }

  function render(view) {
    latestView = { ...latestView, ...view };
    updateConnectionLed(latestView.connectionStatus);

    const { publicState } = latestView;
    if (!publicState || publicState.phase === 'LOBBY') {
      selectedCardId = null;
      lastHandRenderKey = '';
      if (activeModal === 'truth' || (!publicState && activeModal === 'share')) {
        closeModal();
      }
      renderLobby(latestView);
    } else {
      dom.lobbyScreen.hidden = true;
      dom.tableScreen.hidden = false;
      renderTopBar(publicState);
      renderPlayersBar(publicState, latestView.localPlayerId);
      renderCenterTable(latestView);
      renderHand(latestView);
    }

    if (activeModal) {
      renderModal();
    }
  }

  // Bind static DOM event listeners once
  dom.joinCodeInput.addEventListener('input', () => {
    dom.joinCodeInput.value = dom.joinCodeInput.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 5);
  });

  dom.createRoomBtn.addEventListener('click', () => {
    callbacks.onCreateRoom?.(dom.nameInput.value.trim());
  });

  dom.joinCodeBtn.addEventListener('click', () => {
    callbacks.onJoinByCode?.(
      dom.nameInput.value.trim(),
      dom.joinCodeInput.value.trim().toUpperCase()
    );
  });

  dom.copyLinkBtn.addEventListener('click', () => callbacks.onCopyLink?.());
  dom.lobbyShareBtn.addEventListener('click', () => callbacks.onShare?.());
  dom.shareBtn.addEventListener('click', () => callbacks.onShare?.());

  dom.addBotBtn.addEventListener('click', () => callbacks.onAddBot?.());
  dom.durationSelect.addEventListener('change', () => {
    callbacks.onSettingsChange?.({
      durationMode: dom.durationSelect.value,
      plusMinusOne: dom.plusMinusToggle.checked,
    });
  });
  dom.plusMinusToggle.addEventListener('change', () => {
    callbacks.onSettingsChange?.({
      durationMode: dom.durationSelect.value,
      plusMinusOne: dom.plusMinusToggle.checked,
    });
  });

  dom.startGameBtn.addEventListener('click', () => callbacks.onStartGame?.());
  dom.leaveRoomBtn.addEventListener('click', () => callbacks.onLeaveRoom?.());

  dom.playCardBtn.addEventListener('click', () => {
    if (!selectedCardId) return;
    const cardId = selectedCardId;
    selectedCardId = null;
    callbacks.onPlayCard?.(cardId);
  });

  function syncSfxButtons() {
    const icon = isSfxMuted() ? '🔇' : '🔊';
    const label = isSfxMuted() ? 'Ton einschalten' : 'Ton ausschalten';
    for (const btn of [dom.sfxToggleBtn, dom.lobbySfxBtn]) {
      if (!btn) continue;
      btn.textContent = icon;
      btn.setAttribute('aria-label', label);
      btn.title = label;
    }
  }

  function handleSfxToggle() {
    unlockSfx();
    toggleSfxMuted();
    syncSfxButtons();
  }

  syncSfxButtons();
  dom.sfxToggleBtn?.addEventListener('click', handleSfxToggle);
  dom.lobbySfxBtn?.addEventListener('click', handleSfxToggle);

  if (dom.emoteBar) {
    for (const phrase of EMOTE_CHOICES) {
      const chip = el('button', 'emote-chip', phrase);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        unlockSfx();
        dom.emoteBar.hidden = true;
        callbacks.onSendEmote?.(phrase);
      });
      dom.emoteBar.appendChild(chip);
    }
  }

  dom.emoteToggleBtn?.addEventListener('click', () => {
    if (!dom.emoteBar) return;
    dom.emoteBar.hidden = !dom.emoteBar.hidden;
  });

  dom.truthBlockBtn.addEventListener('click', () => openModal('truth'));
  dom.rulesBtn.addEventListener('click', () => openModal('rules'));
  dom.lobbyRulesBtn.addEventListener('click', () => openModal('rules'));
  dom.menuBtn?.addEventListener('click', () => openModal('menu'));
  dom.modalCloseBtn.addEventListener('click', closeModal);
  dom.modalBackdrop.addEventListener('click', (evt) => {
    if (evt.target === dom.modalBackdrop) {
      closeModal();
    }
  });

  return {
    render,
    openShareModal: () => openModal('share'),
    closeModal,
    setNameInput: (name) => {
      if (typeof name === 'string' && !dom.nameInput.value) {
        dom.nameInput.value = name;
      }
    },
    setJoinCodeInput: (code) => {
      if (typeof code === 'string') {
        dom.joinCodeInput.value = code.toUpperCase();
      }
    },
    getSelectedCardId: () => selectedCardId,
  };
}
