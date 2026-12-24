import {
  createInitialGameState,
  startGame,
  applyChooseTrump,
  applyBid,
  applyPlayCard,
  advanceAfterTrickPause,
  startNextRound,
  endGameEarly,
  resetForNewGame,
  getForbiddenBid,
} from './engine.js';
import {
  chooseBotTrump,
  chooseBotBid,
  chooseBotCard,
} from './bot.js';
import {
  createWizardNetwork,
  validateAndTrackAction,
  updateOfflineStatuses,
  projectPublicState,
  parseRoomParams,
  buildShareUrl,
  normalizeRoomCode,
  generateId,
  generateToken,
  CLIENT_IDENTITY_KEY,
  hostStateStorageKey,
} from './network.js';
import { createWizardUI } from './ui.js';
import {
  unlockSfx,
  playCardSnap,
  playBidSound,
  playTrumpChosen,
  playTrickWon,
  playRoundSummary,
  playGameOverFanfare,
  playEmotePop,
} from './sfx.js';
import {
  burstConfetti,
  burstMagicSparks,
  showFloatingEmote,
} from './effects.js';

export function initWizardApp() {
  const net = createWizardNetwork();

  let hostInternal = null;
  let publicState = null;
  let localHand = [];
  let localPlayerId = null;
  let isHost = false;
  let connectionStatus = 'offline';
  let errorMessage = '';
  let statusMessage = '';
  let busy = false;

  let trickPauseTimer = null;
  let botTurnTimer = null;
  let offlineCheckTimer = null;
  let statusClearTimer = null;
  let wakeLockSentinel = null;
  let lastFxKey = '';
  let lastTrickCount = 0;
  let lastPhase = null;
  let lastTrumpSuit = null;
  let lastBidSum = 0;

  const urlParams = parseRoomParams();

  function handleEmoteReceived(msg) {
    if (!msg || !msg.text) return;
    playEmotePop();
    showFloatingEmote(msg.playerName || 'Spieler', msg.text);
  }

  function triggerGameJuice(state) {
    if (!state || state.phase === 'LOBBY') {
      lastFxKey = '';
      lastTrickCount = 0;
      lastPhase = state?.phase ?? null;
      lastTrumpSuit = null;
      lastBidSum = 0;
      return;
    }

    const trick =
      state.phase === 'TRICK_COMPLETE' && state.lastTrickResult?.cards?.length
        ? state.lastTrickResult.cards
        : state.currentTrick ?? [];
    const bidSum = (state.players ?? []).filter((p) => Number.isInteger(p.bid)).length;

    // Newly played card in trick
    if (
      (state.phase === 'PLAYING' || state.phase === 'TRICK_COMPLETE') &&
      trick.length > lastTrickCount
    ) {
      const latestCard = trick[trick.length - 1]?.card;
      if (latestCard) {
        playCardSnap(latestCard.type);
        if (latestCard.type === 'WIZARD') {
          burstMagicSparks({ count: 20 });
        }
      }
    }

    // Trump chosen after Wizard revealed
    if (
      lastPhase === 'CHOOSE_TRUMP' &&
      state.phase === 'BIDDING' &&
      state.trumpSuit &&
      state.trumpSuit !== lastTrumpSuit
    ) {
      playTrumpChosen();
    }

    // New bid placed
    if (state.phase === 'BIDDING' && bidSum > lastBidSum && lastPhase === 'BIDDING') {
      playBidSound();
    }

    // Phase-transition celebrations (once per phase/round/trick key)
    const fxKey = `${state.gameId}|${state.round}|${state.trickNumber}|${state.phase}`;
    if (fxKey !== lastFxKey) {
      if (state.phase === 'TRICK_COMPLETE' && state.lastTrickResult) {
        const winnerIdx = state.lastTrickResult.winnerIndex;
        const winner = state.players?.[winnerIdx];
        const isMe = Boolean(winner && winner.id === localPlayerId);
        playTrickWon(isMe);
        if (isMe) {
          burstConfetti({ count: 22, durationMs: 1200, originY: 42 });
        }
      } else if (state.phase === 'ROUND_SUMMARY') {
        const latestTruth = state.truthBlock?.[state.truthBlock.length - 1];
        const myEntry = (latestTruth?.entries ?? []).find(
          (e) => e.playerId === localPlayerId
        );
        const hitTarget = myEntry ? myEntry.won === myEntry.bid : false;
        playRoundSummary(hitTarget);
        if (hitTarget) {
          burstConfetti({ count: 36, durationMs: 1600, originY: 36 });
        }
      } else if (state.phase === 'GAME_OVER') {
        playGameOverFanfare();
        burstConfetti({ count: 60, durationMs: 2200, originY: 28 });
      }
      lastFxKey = fxKey;
    }

    lastTrickCount = trick.length;
    lastPhase = state.phase;
    lastTrumpSuit = state.trumpSuit ?? null;
    lastBidSum = bidSum;
  }

  function clearTimers() {
    if (trickPauseTimer !== null) {
      clearTimeout(trickPauseTimer);
      trickPauseTimer = null;
    }
    if (botTurnTimer !== null) {
      clearTimeout(botTurnTimer);
      botTurnTimer = null;
    }
    if (offlineCheckTimer !== null) {
      clearInterval(offlineCheckTimer);
      offlineCheckTimer = null;
    }
  }

  function setTransientStatus(msg, durationMs = 2500) {
    statusMessage = msg;
    if (statusClearTimer !== null) {
      clearTimeout(statusClearTimer);
      statusClearTimer = null;
    }
    renderApp();
    if (msg && durationMs > 0) {
      statusClearTimer = setTimeout(() => {
        statusMessage = '';
        renderApp();
      }, durationMs);
    }
  }

  async function requestWakeLock() {
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.wakeLock &&
        typeof navigator.wakeLock.request === 'function' &&
        !wakeLockSentinel
      ) {
        wakeLockSentinel = await navigator.wakeLock.request('screen');
        wakeLockSentinel?.addEventListener?.('release', () => {
          wakeLockSentinel = null;
        });
      }
    } catch {
      // Silent fallback if Wake Lock is unsupported or blocked
    }
  }

  async function releaseWakeLock() {
    try {
      if (wakeLockSentinel) {
        const sentinel = wakeLockSentinel;
        wakeLockSentinel = null;
        await sentinel.release();
      }
    } catch {
      // Ignore release errors
    }
  }

  function syncWakeLockForPhase(phase) {
    const isActiveGame =
      Boolean(phase) && phase !== 'LOBBY' && phase !== 'GAME_OVER';
    if (isActiveGame) {
      requestWakeLock();
    } else {
      releaseWakeLock();
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (
        document.visibilityState === 'visible' &&
        publicState &&
        publicState.phase !== 'LOBBY' &&
        publicState.phase !== 'GAME_OVER'
      ) {
        requestWakeLock();
      }
    });
  }

  function getShareUrl() {
    if (!publicState?.roomCode || !Number.isInteger(publicState?.brokerIndex)) {
      return '';
    }
    return buildShareUrl(publicState.roomCode, publicState.brokerIndex);
  }

  function renderApp() {
    if (isHost && hostInternal?.state) {
      publicState = projectPublicState(hostInternal.state, {
        roomCode: hostInternal.roomCode,
        brokerIndex: hostInternal.brokerIndex,
        stateVersion: hostInternal.stateVersion,
        trickPauseUntil: hostInternal.state.trickPauseUntil ?? null,
      });
      if (hostInternal.state.round > 0 && localPlayerId) {
        localHand = Array.isArray(hostInternal.state.hands?.[localPlayerId])
          ? hostInternal.state.hands[localPlayerId].slice()
          : [];
      } else {
        localHand = [];
      }
    } else if (publicState && publicState.round === 0) {
      localHand = [];
    }

    syncWakeLockForPhase(publicState?.phase);
    triggerGameJuice(publicState);

    ui.render({
      publicState,
      localHand,
      localPlayerId,
      isHost,
      connectionStatus,
      shareUrl: getShareUrl(),
      errorMessage,
      statusMessage,
      busy,
    });
  }

  function publishHost(includeHands = false) {
    if (!isHost || !hostInternal) return;
    hostInternal.stateVersion = (hostInternal.stateVersion || 0) + 1;
    hostInternal.hands = hostInternal.state.hands;
    hostInternal.deck = hostInternal.state.deck;
    hostInternal.trickPauseUntil = hostInternal.state.trickPauseUntil ?? null;

    if (includeHands) {
      net.publishHostState(hostInternal);
    } else {
      net.publishPublicOnly(hostInternal);
    }
  }

  function startHostOfflineMonitor() {
    if (offlineCheckTimer !== null) {
      clearInterval(offlineCheckTimer);
    }
    offlineCheckTimer = setInterval(() => {
      if (!isHost || !hostInternal) {
        clearInterval(offlineCheckTimer);
        offlineCheckTimer = null;
        return;
      }
      const changed = updateOfflineStatuses(hostInternal);
      if (changed) {
        publishHost(false);
        renderApp();
      }
    }, 5000);
  }

  function executeBotTurn(expectedTurnIndex) {
    botTurnTimer = null;
    if (!isHost || !hostInternal?.state) return;

    const state = hostInternal.state;
    const turnIdx = state.currentTurnIndex;
    if (turnIdx !== expectedTurnIndex) return;

    const bot = state.players[turnIdx];
    if (!bot || !bot.isBot) return;

    const hand = state.hands?.[bot.id] ?? [];

    try {
      if (state.phase === 'CHOOSE_TRUMP') {
        const suit = chooseBotTrump(hand);
        applyChooseTrump(state, turnIdx, suit);
        publishHost(false);
        renderApp();
        schedulePostTransitionWork();
      } else if (state.phase === 'BIDDING') {
        const bids = state.players.map((p) => p.bid);
        const forbidden = getForbiddenBid(
          state.round,
          bids,
          turnIdx,
          state.dealerIndex,
          state.players.length,
          Boolean(state.settings?.plusMinusOne)
        );
        const bid = chooseBotBid(hand, state.round, state.trumpSuit, forbidden);
        applyBid(state, turnIdx, bid);
        publishHost(false);
        renderApp();
        schedulePostTransitionWork();
      } else if (state.phase === 'PLAYING') {
        const card = chooseBotCard(
          hand,
          state.currentTrick,
          state.trumpSuit,
          bot.bid ?? 0,
          bot.tricksWon ?? 0
        );
        applyPlayCard(state, turnIdx, card.id, Date.now());
        publishHost(false);
        renderApp();
        schedulePostTransitionWork();
      }
    } catch {
      // Safeguard against invalid bot state transition
    }
  }

  function schedulePostTransitionWork() {
    if (trickPauseTimer !== null) {
      clearTimeout(trickPauseTimer);
      trickPauseTimer = null;
    }
    if (botTurnTimer !== null) {
      clearTimeout(botTurnTimer);
      botTurnTimer = null;
    }
    if (!isHost || !hostInternal?.state) return;

    const state = hostInternal.state;
    if (state.phase === 'TRICK_COMPLETE') {
      const pauseUntil = state.trickPauseUntil ?? Date.now();
      const remainingMs = Math.max(0, pauseUntil - Date.now());
      trickPauseTimer = setTimeout(() => {
        trickPauseTimer = null;
        if (!isHost || !hostInternal?.state) return;
        if (hostInternal.state.phase !== 'TRICK_COMPLETE') return;
        advanceAfterTrickPause(hostInternal.state);
        publishHost(false);
        renderApp();
        schedulePostTransitionWork();
      }, remainingMs);
      return;
    }

    if (
      state.phase === 'CHOOSE_TRUMP' ||
      state.phase === 'BIDDING' ||
      state.phase === 'PLAYING'
    ) {
      const turnIdx = state.currentTurnIndex;
      const activePlayer = Number.isInteger(turnIdx) ? state.players[turnIdx] : null;
      if (activePlayer?.isBot) {
        botTurnTimer = setTimeout(() => {
          executeBotTurn(turnIdx);
        }, 350);
      }
    }
  }

  function handleHostAction(action) {
    if (!isHost || !hostInternal?.state) return;

    const validation = validateAndTrackAction(hostInternal, action);
    if (!validation.accepted) {
      return;
    }

    const state = hostInternal.state;

    if (validation.type === 'JOIN') {
      publishHost(true);
      renderApp();
      return;
    }

    if (validation.type === 'HEARTBEAT') {
      if (validation.statusChanged) {
        publishHost(false);
        renderApp();
      }
      return;
    }

    if (validation.type === 'SYNC_REQUEST') {
      publishHost(true);
      renderApp();
      return;
    }

    try {
      if (validation.type === 'CHOOSE_TRUMP') {
        applyChooseTrump(state, validation.playerIndex, action.suit);
        publishHost(false);
        renderApp();
        schedulePostTransitionWork();
      } else if (validation.type === 'BID') {
        applyBid(state, validation.playerIndex, action.bid);
        publishHost(false);
        renderApp();
        schedulePostTransitionWork();
      } else if (validation.type === 'PLAY_CARD') {
        applyPlayCard(state, validation.playerIndex, action.cardId, Date.now());
        publishHost(true);
        renderApp();
        schedulePostTransitionWork();
      }
    } catch {
      if (validation.statusChanged) {
        publishHost(false);
        renderApp();
      }
    }
  }

  function handleGuestPublicState(msg) {
    if (isHost) return;
    publicState = msg;
    if (msg.round === 0 || msg.phase === 'LOBBY') {
      localHand = [];
    }
    renderApp();
  }

  function handleGuestHandState(handMsg) {
    if (isHost) return;
    if (!publicState) return;
    // Client stale-hand guard
    if (
      handMsg.gameId !== publicState.gameId ||
      handMsg.round !== publicState.round
    ) {
      return;
    }
    localHand = Array.isArray(handMsg.hand) ? handMsg.hand.slice() : [];
    renderApp();
  }

  function handleNetworkStatus(status) {
    connectionStatus = status;
    if (status === 'connected' && errorMessage) {
      errorMessage = '';
    }
    renderApp();
  }

  function handleNetworkError(err) {
    errorMessage = err?.message || 'Verbindungsfehler';
    busy = false;
    if (!net.getSession()) {
      clearTimers();
      hostInternal = null;
      publicState = null;
      localHand = [];
      localPlayerId = null;
      isHost = false;
    }
    renderApp();
  }

  async function createRoomFlow(rawName) {
    if (busy) return;
    errorMessage = '';
    busy = true;
    renderApp();

    const cleanName = String(rawName ?? '').trim().slice(0, 18) || 'Host';
    const hostId = generateId('p');
    const hostToken = generateToken();

    const initialState = createInitialGameState({
      players: [
        {
          id: hostId,
          name: cleanName,
          seatIndex: 0,
          isHost: true,
          isBot: false,
          connected: true,
          lastSeen: Date.now(),
        },
      ],
      settings: { durationMode: 'original', plusMinusOne: false },
      gameId: 1,
    });

    const draftHostInternal = {
      roomCode: '',
      brokerIndex: 0,
      state: initialState,
      hands: initialState.hands,
      deck: initialState.deck,
      playerTokens: { [hostId]: hostToken },
      processedActionIds: [],
      trickPauseUntil: null,
      stateVersion: 1,
    };

    try {
      const created = await net.createRoom({
        hostId,
        hostToken,
        hostName: cleanName,
        initialHostState: draftHostInternal,
        onHostAction: handleHostAction,
        onEmote: handleEmoteReceived,
        onStatusChange: handleNetworkStatus,
        onError: handleNetworkError,
      });

      draftHostInternal.roomCode = created.roomCode;
      draftHostInternal.brokerIndex = created.brokerIndex;
      draftHostInternal.state.roomCode = created.roomCode;
      draftHostInternal.state.brokerIndex = created.brokerIndex;

      hostInternal = draftHostInternal;
      isHost = true;
      localPlayerId = created.playerId;
      localHand = [];
      net.saveHostState(hostInternal);
      startHostOfflineMonitor();
      busy = false;
      renderApp();
    } catch (err) {
      hostInternal = null;
      isHost = false;
      busy = false;
      errorMessage = err?.message || 'Raum konnte nicht erstellt werden';
      renderApp();
    }
  }

  async function joinRoomFlow(rawName, rawCode) {
    if (busy) return;
    errorMessage = '';
    const code = normalizeRoomCode(rawCode);
    if (code.length !== 5) {
      errorMessage = 'Bitte einen 5-stelligen Raumcode eingeben.';
      renderApp();
      return;
    }

    const cleanName = String(rawName ?? '').trim().slice(0, 18) || 'Spieler';
    busy = true;
    renderApp();

    try {
      const useLinkBroker =
        urlParams.roomCode &&
        normalizeRoomCode(urlParams.roomCode) === code &&
        Number.isInteger(urlParams.brokerIndex);

      const joinOpts = {
        roomCode: code,
        playerName: cleanName,
        onPublicState: handleGuestPublicState,
        onHandState: handleGuestHandState,
        onEmote: handleEmoteReceived,
        onStatusChange: handleNetworkStatus,
        onError: handleNetworkError,
      };

      const joined = useLinkBroker
        ? await net.joinByLink({
            ...joinOpts,
            brokerIndex: urlParams.brokerIndex,
          })
        : await net.joinByCode(joinOpts);

      isHost = false;
      hostInternal = null;
      localPlayerId = joined.playerId;
      if (joined.publicState) {
        publicState = joined.publicState;
      }
      busy = false;
      renderApp();
    } catch (err) {
      busy = false;
      publicState = null;
      localHand = [];
      localPlayerId = null;
      errorMessage = err?.message || 'Beitritt fehlgeschlagen';
      renderApp();
    }
  }

  function handleLocalChooseTrump(suit) {
    errorMessage = '';
    if (isHost && hostInternal?.state) {
      const idx = hostInternal.state.players.findIndex(
        (p) => p.id === localPlayerId
      );
      try {
        applyChooseTrump(hostInternal.state, idx, suit);
        publishHost(false);
        renderApp();
        schedulePostTransitionWork();
      } catch (err) {
        errorMessage = err?.message || 'Ungültige Trumpfwahl';
        renderApp();
      }
      return;
    }

    if (publicState) {
      net.sendAction('CHOOSE_TRUMP', {
        gameId: publicState.gameId,
        round: publicState.round,
        suit,
      });
    }
  }

  function handleLocalBid(bid) {
    errorMessage = '';
    if (isHost && hostInternal?.state) {
      const idx = hostInternal.state.players.findIndex(
        (p) => p.id === localPlayerId
      );
      try {
        applyBid(hostInternal.state, idx, bid);
        publishHost(false);
        renderApp();
        schedulePostTransitionWork();
      } catch (err) {
        errorMessage = err?.message || 'Ungültige Ansage';
        renderApp();
      }
      return;
    }

    if (publicState) {
      net.sendAction('BID', {
        gameId: publicState.gameId,
        round: publicState.round,
        bid,
      });
    }
  }

  function handleLocalPlayCard(cardId) {
    errorMessage = '';
    if (isHost && hostInternal?.state) {
      const idx = hostInternal.state.players.findIndex(
        (p) => p.id === localPlayerId
      );
      try {
        applyPlayCard(hostInternal.state, idx, cardId, Date.now());
        publishHost(true);
        renderApp();
        schedulePostTransitionWork();
      } catch (err) {
        errorMessage = err?.message || 'Karte kann nicht gespielt werden';
        renderApp();
      }
      return;
    }

    if (publicState) {
      net.sendAction('PLAY_CARD', {
        gameId: publicState.gameId,
        round: publicState.round,
        trickNumber: publicState.trickNumber,
        cardId,
      });
    }
  }

  const ui = createWizardUI({
    onCreateRoom: createRoomFlow,
    onJoinByCode: joinRoomFlow,
    onCopyLink: async () => {
      const url = getShareUrl();
      if (!url) return;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url);
          setTransientStatus('Einladungs-Link kopiert!');
          return;
        }
      } catch {
        // Fallback to share modal
      }
      ui.openShareModal();
    },
    onShare: async () => {
      const url = getShareUrl();
      const code = publicState?.roomCode ?? '';
      if (!url) return;
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          await navigator.share({
            title: 'Wizard spielen',
            text: `Tritt meinem Wizard-Raum bei (Code: ${code})`,
            url,
          });
          return;
        } catch (err) {
          if (err?.name === 'AbortError') return;
        }
      }
      ui.openShareModal();
    },
    onAddBot: () => {
      if (!isHost || !hostInternal?.state) return;
      const state = hostInternal.state;
      if (state.phase !== 'LOBBY' || state.players.length >= 6) return;
      const botNumber =
        state.players.filter((p) => p.isBot).length + 1;
      const botId = generateId('bot');
      state.players.push({
        id: botId,
        name: `KI-Bot ${botNumber}`,
        seatIndex: state.players.length,
        isHost: false,
        isBot: true,
        connected: true,
        lastSeen: null,
        bid: null,
        tricksWon: 0,
        totalScore: 0,
      });
      state.hands[botId] = [];
      publishHost(false);
      renderApp();
    },
    onRemoveBot: (botId) => {
      if (!isHost || !hostInternal?.state) return;
      const state = hostInternal.state;
      if (state.phase !== 'LOBBY') return;
      const idx = state.players.findIndex((p) => p.id === botId && p.isBot);
      if (idx === -1) return;
      state.players.splice(idx, 1);
      state.players.forEach((p, i) => {
        p.seatIndex = i;
      });
      if (state.hands && typeof state.hands === 'object') {
        delete state.hands[botId];
      }
      publishHost(false);
      renderApp();
    },
    onSettingsChange: (nextSettings) => {
      if (!isHost || !hostInternal?.state) return;
      if (hostInternal.state.phase !== 'LOBBY') return;
      hostInternal.state.settings = {
        durationMode: nextSettings.durationMode ?? 'original',
        plusMinusOne: Boolean(nextSettings.plusMinusOne),
      };
      publishHost(false);
      renderApp();
    },
    onStartGame: () => {
      if (!isHost || !hostInternal?.state) return;
      const state = hostInternal.state;
      if (state.phase !== 'LOBBY') return;
      if (state.players.length < 3 || state.players.length > 6) {
        errorMessage = 'Mindestens 3 und maximal 6 Spieler erforderlich.';
        renderApp();
        return;
      }
      errorMessage = '';
      startGame(state);
      publishHost(true);
      renderApp();
      schedulePostTransitionWork();
    },
    onChooseTrump: (suit) => {
      unlockSfx();
      handleLocalChooseTrump(suit);
    },
    onBid: (bid) => {
      unlockSfx();
      handleLocalBid(bid);
    },
    onPlayCard: (cardId) => {
      unlockSfx();
      handleLocalPlayCard(cardId);
    },
    onSendEmote: (phrase) => {
      unlockSfx();
      const sent = net.sendEmote(phrase);
      if (!sent && publicState) {
        const me = publicState.players?.find((p) => p.id === localPlayerId);
        handleEmoteReceived({ playerName: me?.name || 'Du', text: phrase });
      }
    },
    onNextRound: () => {
      if (!isHost || !hostInternal?.state) return;
      if (hostInternal.state.phase !== 'ROUND_SUMMARY') return;
      startNextRound(hostInternal.state);
      publishHost(true);
      renderApp();
      schedulePostTransitionWork();
    },
    onEndGameEarly: () => {
      if (!isHost || !hostInternal?.state) return;
      const state = hostInternal.state;
      if (state.phase === 'LOBBY' || state.phase === 'GAME_OVER') return;
      if (trickPauseTimer !== null) {
        clearTimeout(trickPauseTimer);
        trickPauseTimer = null;
      }
      if (botTurnTimer !== null) {
        clearTimeout(botTurnTimer);
        botTurnTimer = null;
      }
      try {
        endGameEarly(state);
        publishHost(true);
        renderApp();
      } catch (err) {
        errorMessage = err?.message || 'Partie konnte nicht beendet werden';
        renderApp();
      }
    },
    onNewGame: () => {
      if (!isHost || !hostInternal?.state) return;
      clearTimers();
      resetForNewGame(hostInternal.state);
      publishHost(true);
      startHostOfflineMonitor();
      renderApp();
    },
    onLeaveRoom: () => {
      const roomToClear = isHost
        ? (hostInternal?.roomCode ?? publicState?.roomCode)
        : null;
      clearTimers();
      net.disconnect({ clearIdentity: true });
      if (roomToClear && typeof globalThis.localStorage !== 'undefined') {
        try {
          globalThis.localStorage.removeItem(hostStateStorageKey(roomToClear));
        } catch {
          // Ignore storage removal errors
        }
      }
      hostInternal = null;
      publicState = null;
      localHand = [];
      localPlayerId = null;
      isHost = false;
      connectionStatus = 'offline';
      errorMessage = '';
      statusMessage = '';
      releaseWakeLock();
      renderApp();
    },
  });

  // Startup: auto-reconnect saved identity unless URL specifies a DIFFERENT room
  async function bootstrap() {
    if (urlParams.roomCode) {
      ui.setJoinCodeInput(urlParams.roomCode);
    }

    const saved = net.loadClientIdentity();
    const shouldResumeSaved =
      saved &&
      saved.roomCode &&
      (!urlParams.roomCode ||
        normalizeRoomCode(urlParams.roomCode) ===
          normalizeRoomCode(saved.roomCode));

    if (saved?.playerName) {
      ui.setNameInput(saved.playerName);
    }

    if (shouldResumeSaved) {
      try {
        const resumed = await net.resumeSession({
          onHostAction: handleHostAction,
          onPublicState: handleGuestPublicState,
          onHandState: handleGuestHandState,
          onEmote: handleEmoteReceived,
          onStatusChange: handleNetworkStatus,
          onError: handleNetworkError,
        });

        if (resumed?.resumed) {
          localPlayerId = resumed.playerId;
          if (resumed.role === 'host' && resumed.hostSnapshot) {
            hostInternal = resumed.hostSnapshot;
            hostInternal.state.hands = hostInternal.hands ?? hostInternal.state.hands ?? {};
            hostInternal.state.deck = hostInternal.deck ?? hostInternal.state.deck ?? [];
            hostInternal.state.trickPauseUntil =
              hostInternal.trickPauseUntil ?? hostInternal.state.trickPauseUntil ?? null;
            hostInternal.state.roomCode = hostInternal.roomCode;
            hostInternal.state.brokerIndex = hostInternal.brokerIndex;
            isHost = true;
            startHostOfflineMonitor();
            renderApp();
            schedulePostTransitionWork();
            return;
          }
          if (resumed.role === 'guest') {
            isHost = false;
            if (resumed.publicState) {
              publicState = resumed.publicState;
            }
            renderApp();
            return;
          }
        }
      } catch (err) {
        errorMessage = err?.message || 'Wiederherstellung fehlgeschlagen';
      }
    }

    renderApp();
  }

  bootstrap();

  return {
    getState: () => ({
      isHost,
      localPlayerId,
      publicState,
      localHand,
      connectionStatus,
      clientIdentityKey: CLIENT_IDENTITY_KEY,
    }),
  };
}

if (typeof document !== 'undefined') {
  initWizardApp();
}
