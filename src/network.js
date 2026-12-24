import * as mqttModule from 'mqtt';

export const MQTT_BROKERS = Object.freeze([
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
]);

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const TOPIC_PREFIX = 'wizard-app-v1';
export const CLIENT_IDENTITY_KEY = 'wizard_client_identity_v1';
export const MAX_PROCESSED_ACTION_IDS = 250;

const DEFAULT_PROBE_TIMEOUT_MS = 10000;
const DEFAULT_CODE_PROBE_TIMEOUT_MS = 8000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 5000;
const DEFAULT_OFFLINE_THRESHOLD_MS = 15000;

export function defaultRng() {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    return arr[0] / 4294967296;
  }
  return Math.random();
}

export function defaultMqttConnect(url, opts) {
  const connectFn =
    mqttModule.connect ??
    mqttModule.default?.connect ??
    (typeof mqttModule.default === 'function' ? mqttModule.default : null);
  if (typeof connectFn !== 'function') {
    throw new Error('MQTT connect function is unavailable');
  }
  return connectFn(url, opts);
}

export function hostStateStorageKey(roomCode) {
  return 'wizard_host_state_v1_' + String(roomCode ?? '');
}

export function normalizeRoomCode(roomCode) {
  return String(roomCode ?? '').trim().toUpperCase();
}

export function topicsForRoom(roomCode) {
  const base = `${TOPIC_PREFIX}/${roomCode}`;
  return {
    publicTopic: `${base}/public`,
    actionTopic: `${base}/action`,
    emoteTopic: `${base}/emote`,
    handTopic: (token) => `${base}/hand/${token}`,
  };
}

export function generateRoomCode(rng = defaultRng) {
  let code = '';
  for (let i = 0; i < 5; i += 1) {
    const idx = Math.min(
      ROOM_CODE_ALPHABET.length - 1,
      Math.max(0, Math.floor(rng() * ROOM_CODE_ALPHABET.length))
    );
    code += ROOM_CODE_ALPHABET[idx];
  }
  return code;
}

function randomAlphaNum(length, rng = defaultRng) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const idx = Math.min(chars.length - 1, Math.max(0, Math.floor(rng() * chars.length)));
    out += chars[idx];
  }
  return out;
}

export function generateId(prefix = 'id', rng = defaultRng) {
  if (
    rng === defaultRng &&
    typeof globalThis.crypto?.randomUUID === 'function'
  ) {
    return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `${prefix}_${randomAlphaNum(12, rng)}`;
}

export function generateToken(rng = defaultRng) {
  if (
    rng === defaultRng &&
    typeof globalThis.crypto?.getRandomValues === 'function'
  ) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return randomAlphaNum(32, rng);
}

export function buildShareUrl(roomCode, brokerIndex, baseUrl) {
  const fallbackBase =
    typeof globalThis.window !== 'undefined' && globalThis.window?.location?.href
      ? globalThis.window.location.href
      : 'http://localhost/';
  const url = new URL(baseUrl ?? fallbackBase);
  url.searchParams.set('room', normalizeRoomCode(roomCode));
  url.searchParams.set('b', String(brokerIndex));
  return url.toString();
}

export function parseRoomParams(search) {
  const rawSearch =
    search !== undefined
      ? search
      : typeof globalThis.window !== 'undefined' && globalThis.window?.location?.search
        ? globalThis.window.location.search
        : '';
  const params = new URLSearchParams(String(rawSearch ?? ''));
  const rawRoom = params.get('room');
  const roomCode = rawRoom && rawRoom.trim().length > 0 ? normalizeRoomCode(rawRoom) : null;

  const rawBroker = params.get('b');
  let brokerIndex = null;
  if (rawBroker !== null && /^[0-2]$/.test(rawBroker.trim())) {
    const parsed = Number.parseInt(rawBroker.trim(), 10);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed < MQTT_BROKERS.length) {
      brokerIndex = parsed;
    }
  }

  return { roomCode, brokerIndex };
}

function getHandLengthForPlayer(state, player, seatIndex) {
  const hands = state?.hands;
  if (hands && !Array.isArray(hands) && typeof hands === 'object') {
    if (Array.isArray(hands[player.id])) {
      return hands[player.id].length;
    }
    if (Array.isArray(hands[String(seatIndex)])) {
      return hands[String(seatIndex)].length;
    }
  }
  if (Array.isArray(hands) && Array.isArray(hands[seatIndex])) {
    return hands[seatIndex].length;
  }
  if (Array.isArray(player?.hand)) {
    return player.hand.length;
  }
  if (Number.isInteger(player?.handCount)) {
    return player.handCount;
  }
  return 0;
}

export function projectPublicState(state, meta = {}) {
  if (!state || typeof state !== 'object') {
    throw new Error('state must be an object');
  }

  const players = Array.isArray(state.players)
    ? state.players.map((p, idx) => {
        const seatIndex = Number.isInteger(p.seatIndex) ? p.seatIndex : idx;
        return {
          id: p.id,
          name: p.name,
          seatIndex,
          isHost: Boolean(p.isHost),
          isBot: Boolean(p.isBot),
          connected: Boolean(p.connected),
          lastSeen: p.lastSeen ?? null,
          bid: p.bid ?? null,
          tricksWon: Number.isInteger(p.tricksWon) ? p.tricksWon : 0,
          totalScore: Number.isInteger(p.totalScore) ? p.totalScore : 0,
          handCount: getHandLengthForPlayer(state, p, seatIndex),
        };
      })
    : [];

  return {
    protocolVersion: 1,
    roomCode: meta.roomCode ?? state.roomCode ?? null,
    brokerIndex: meta.brokerIndex ?? state.brokerIndex ?? null,
    gameId: state.gameId ?? 1,
    stateVersion: meta.stateVersion ?? state.stateVersion ?? 1,
    phase: state.phase ?? 'LOBBY',
    settings: state.settings
      ? {
          durationMode: state.settings.durationMode ?? 'original',
          plusMinusOne: Boolean(state.settings.plusMinusOne),
        }
      : { durationMode: 'original', plusMinusOne: false },
    round: state.round ?? 0,
    maxRounds: state.maxRounds ?? 0,
    dealerIndex: state.dealerIndex ?? null,
    currentTurnIndex: state.currentTurnIndex ?? null,
    trickNumber: state.trickNumber ?? 0,
    trickLeaderIndex: state.trickLeaderIndex ?? null,
    trumpCard: state.trumpCard ?? null,
    trumpSuit: state.trumpSuit ?? null,
    trickPauseUntil:
      meta.trickPauseUntil !== undefined
        ? meta.trickPauseUntil
        : (state.trickPauseUntil ?? null),
    lastTrickResult: state.lastTrickResult ?? null,
    currentTrick: Array.isArray(state.currentTrick) ? state.currentTrick : [],
    players,
    truthBlock: Array.isArray(state.truthBlock) ? state.truthBlock : [],
    winners: Array.isArray(state.winners) ? state.winners : [],
    endedEarly: Boolean(state.endedEarly),
    lastEvent: state.lastEvent ?? null,
  };
}

function recordProcessedActionId(hostInternal, actionId) {
  if (!Array.isArray(hostInternal.processedActionIds)) {
    hostInternal.processedActionIds = [];
  }
  hostInternal.processedActionIds.push(actionId);
  if (hostInternal.processedActionIds.length > MAX_PROCESSED_ACTION_IDS) {
    hostInternal.processedActionIds.splice(
      0,
      hostInternal.processedActionIds.length - MAX_PROCESSED_ACTION_IDS
    );
  }
}

export function validateAndTrackAction(hostInternal, action, options = {}) {
  if (!hostInternal || typeof hostInternal !== 'object' || !hostInternal.state) {
    return { accepted: false, reason: 'INVALID_HOST_STATE' };
  }
  if (!action || typeof action !== 'object') {
    return { accepted: false, reason: 'INVALID_ACTION' };
  }

  const currentTime =
    typeof options?.now === 'function'
      ? options.now()
      : typeof options?.now === 'number'
        ? options.now
        : Date.now();

  const { actionId, type, playerId, playerSecretToken } = action;
  if (typeof type !== 'string' || type.length === 0) {
    return { accepted: false, reason: 'INVALID_TYPE' };
  }
  if (typeof actionId !== 'string' || actionId.length === 0) {
    return { accepted: false, reason: 'MISSING_ACTION_ID' };
  }
  if (typeof playerId !== 'string' || playerId.length === 0) {
    return { accepted: false, reason: 'MISSING_PLAYER_ID' };
  }
  if (typeof playerSecretToken !== 'string' || playerSecretToken.length === 0) {
    return { accepted: false, reason: 'MISSING_TOKEN' };
  }

  if (!hostInternal.playerTokens || typeof hostInternal.playerTokens !== 'object') {
    hostInternal.playerTokens = {};
  }
  if (!Array.isArray(hostInternal.processedActionIds)) {
    hostInternal.processedActionIds = [];
  }

  const isStateMutating =
    type === 'JOIN' || type === 'CHOOSE_TRUMP' || type === 'BID' || type === 'PLAY_CARD';
  if (isStateMutating && hostInternal.processedActionIds.includes(actionId)) {
    return { accepted: false, duplicate: true, reason: 'DUPLICATE_ACTION' };
  }

  const state = hostInternal.state;
  const players = Array.isArray(state.players) ? state.players : (state.players = []);
  const playerIndex = players.findIndex((p) => p.id === playerId);
  const registeredToken = hostInternal.playerTokens[playerId];

  if (type === 'JOIN') {
    if (playerIndex !== -1 || registeredToken !== undefined) {
      if (!registeredToken || playerSecretToken !== registeredToken || playerIndex === -1) {
        return { accepted: false, reason: 'INVALID_TOKEN' };
      }
      const player = players[playerIndex];
      const wasConnected = Boolean(player.connected);
      player.connected = true;
      player.lastSeen = currentTime;
      recordProcessedActionId(hostInternal, actionId);
      return {
        accepted: true,
        type: 'JOIN',
        isNewPlayer: false,
        isReconnect: true,
        playerIndex,
        player,
        statusChanged: !wasConnected,
        needsSync: true,
      };
    }

    if (state.phase !== 'LOBBY') {
      return { accepted: false, reason: 'GAME_ALREADY_STARTED' };
    }
    if (players.length >= 6) {
      return { accepted: false, reason: 'ROOM_FULL' };
    }

    const cleanName =
      String(action.playerName ?? '').trim().slice(0, 24) || `Spieler ${players.length + 1}`;
    const newPlayer = {
      id: playerId,
      name: cleanName,
      seatIndex: players.length,
      isHost: false,
      isBot: false,
      connected: true,
      lastSeen: currentTime,
      bid: null,
      tricksWon: 0,
      totalScore: 0,
    };

    hostInternal.playerTokens[playerId] = playerSecretToken;
    players.push(newPlayer);
    if (state.hands && typeof state.hands === 'object' && !Array.isArray(state.hands)) {
      state.hands[playerId] = [];
    }
    if (hostInternal.hands && typeof hostInternal.hands === 'object' && !Array.isArray(hostInternal.hands)) {
      hostInternal.hands[playerId] = [];
    }

    recordProcessedActionId(hostInternal, actionId);
    return {
      accepted: true,
      type: 'JOIN',
      isNewPlayer: true,
      isReconnect: false,
      playerIndex: players.length - 1,
      player: newPlayer,
      statusChanged: true,
      needsSync: true,
    };
  }

  if (playerIndex === -1) {
    return { accepted: false, reason: 'UNKNOWN_PLAYER' };
  }
  if (!registeredToken || playerSecretToken !== registeredToken) {
    return { accepted: false, reason: 'INVALID_TOKEN' };
  }

  const player = players[playerIndex];

  if (type === 'HEARTBEAT') {
    const wasConnected = Boolean(player.connected);
    player.lastSeen = currentTime;
    player.connected = true;
    return {
      accepted: true,
      type: 'HEARTBEAT',
      playerIndex,
      statusChanged: !wasConnected,
      needsSync: false,
    };
  }

  if (type === 'SYNC_REQUEST') {
    const wasConnected = Boolean(player.connected);
    player.lastSeen = currentTime;
    player.connected = true;
    return {
      accepted: true,
      type: 'SYNC_REQUEST',
      playerIndex,
      statusChanged: !wasConnected,
      needsSync: true,
    };
  }

  if (type === 'CHOOSE_TRUMP' || type === 'BID' || type === 'PLAY_CARD') {
    if (action.gameId !== state.gameId) {
      return { accepted: false, stale: true, reason: 'STALE_GAME_ID' };
    }
    if (action.round !== state.round) {
      return { accepted: false, stale: true, reason: 'STALE_ROUND' };
    }
    if (type === 'PLAY_CARD' && action.trickNumber !== state.trickNumber) {
      return { accepted: false, stale: true, reason: 'STALE_TRICK' };
    }

    const expectedPhase =
      type === 'CHOOSE_TRUMP' ? 'CHOOSE_TRUMP' : type === 'BID' ? 'BIDDING' : 'PLAYING';
    if (state.phase !== expectedPhase) {
      return { accepted: false, stale: true, reason: 'STALE_PHASE' };
    }

    const wasConnected = Boolean(player.connected);
    player.lastSeen = currentTime;
    player.connected = true;
    recordProcessedActionId(hostInternal, actionId);
    return {
      accepted: true,
      type,
      playerIndex,
      statusChanged: !wasConnected,
      needsSync: false,
    };
  }

  return { accepted: false, reason: 'UNKNOWN_ACTION_TYPE' };
}

export function updateOfflineStatuses(hostInternal, options = {}) {
  if (!hostInternal?.state || !Array.isArray(hostInternal.state.players)) {
    return false;
  }
  const currentTime =
    typeof options?.now === 'function'
      ? options.now()
      : typeof options?.now === 'number'
        ? options.now
        : Date.now();
  const threshold = options?.offlineThresholdMs ?? DEFAULT_OFFLINE_THRESHOLD_MS;

  let changed = false;
  for (const player of hostInternal.state.players) {
    if (!player || player.isHost || player.isBot) continue;
    if (
      player.connected &&
      typeof player.lastSeen === 'number' &&
      currentTime - player.lastSeen > threshold
    ) {
      player.connected = false;
      changed = true;
    }
  }
  return changed;
}

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

function decodeMqttPayload(payload) {
  if (payload === null || payload === undefined) {
    return null;
  }
  if (typeof payload === 'string') {
    if (payload.trim().length === 0) return null;
    return JSON.parse(payload);
  }
  if (payload instanceof Uint8Array || ArrayBuffer.isView(payload)) {
    const text = new TextDecoder().decode(payload);
    if (text.trim().length === 0) return null;
    return JSON.parse(text);
  }
  if (typeof payload === 'object') {
    return payload;
  }
  const text = String(payload);
  if (text.trim().length === 0) return null;
  return JSON.parse(text);
}

function safeEndClient(client) {
  if (!client) return;
  try {
    client.end?.(true);
  } catch {
    // Ignore close errors on aborted/mock clients
  }
}

function detachClientListener(client, event, fn) {
  if (!client || !fn) return;
  const off = client.off ?? client.removeListener;
  if (typeof off === 'function') {
    off.call(client, event, fn);
  }
}

export function createWizardNetwork(deps = {}) {
  const storage =
    deps.storage !== undefined
      ? deps.storage
      : typeof globalThis.localStorage !== 'undefined'
        ? globalThis.localStorage
        : createMemoryStorage();
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const rng = typeof deps.rng === 'function' ? deps.rng : defaultRng;
  const probeTimeoutMs = deps.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const codeProbeTimeoutMs = deps.codeProbeTimeoutMs ?? DEFAULT_CODE_PROBE_TIMEOUT_MS;
  const heartbeatIntervalMs = deps.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const offlineThresholdMs = deps.offlineThresholdMs ?? DEFAULT_OFFLINE_THRESHOLD_MS;

  function getConnectMqtt() {
    if (typeof deps.connectMqtt === 'function') {
      return deps.connectMqtt;
    }
    if (
      typeof globalThis.window !== 'undefined' &&
      typeof globalThis.window.__WIZARD_MQTT_CONNECT__ === 'function'
    ) {
      return globalThis.window.__WIZARD_MQTT_CONNECT__;
    }
    return defaultMqttConnect;
  }

  let connectionSeq = 0;
  let activeClient = null;
  let heartbeatTimer = null;
  let session = null;
  let latestPublicState = null;
  let pendingHandState = null;
  let pendingJoin = false;
  let activeCallbacks = {};
  const activeProbeAborts = new Set();

  function abortPendingProbes() {
    for (const abortFn of Array.from(activeProbeAborts)) {
      abortFn();
    }
    activeProbeAborts.clear();
  }

  function stopHeartbeat() {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function clearActiveTransport() {
    stopHeartbeat();
    const clientToClose = activeClient;
    activeClient = null;
    latestPublicState = null;
    pendingHandState = null;
    pendingJoin = false;
    activeCallbacks = {};
    safeEndClient(clientToClose);
  }

  function saveClientIdentity(identity) {
    if (!storage?.setItem) return;
    storage.setItem(CLIENT_IDENTITY_KEY, JSON.stringify(identity));
  }

  function loadClientIdentity() {
    if (!storage?.getItem) return null;
    try {
      const raw = storage.getItem(CLIENT_IDENTITY_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function clearClientIdentity() {
    if (!storage?.removeItem) return;
    storage.removeItem(CLIENT_IDENTITY_KEY);
  }

  function saveHostState(hostSnapshot) {
    if (!storage?.setItem || !hostSnapshot) return;
    const roomCode = normalizeRoomCode(hostSnapshot.roomCode ?? session?.roomCode);
    if (!roomCode) return;
    const state = hostSnapshot.state ?? {};
    const serialized = {
      roomCode,
      brokerIndex: hostSnapshot.brokerIndex ?? session?.brokerIndex ?? 0,
      state,
      hands: hostSnapshot.hands ?? state.hands ?? {},
      deck: hostSnapshot.deck ?? state.deck ?? [],
      playerTokens: hostSnapshot.playerTokens ?? {},
      processedActionIds: Array.isArray(hostSnapshot.processedActionIds)
        ? hostSnapshot.processedActionIds.slice(-MAX_PROCESSED_ACTION_IDS)
        : [],
      trickPauseUntil:
        hostSnapshot.trickPauseUntil !== undefined
          ? hostSnapshot.trickPauseUntil
          : (state.trickPauseUntil ?? null),
      stateVersion: Number.isInteger(hostSnapshot.stateVersion) ? hostSnapshot.stateVersion : 1,
    };
    storage.setItem(hostStateStorageKey(roomCode), JSON.stringify(serialized));
  }

  function clearHostState(roomCode) {
    if (!storage?.removeItem) return;
    const code = normalizeRoomCode(roomCode ?? session?.roomCode);
    if (!code) return;
    storage.removeItem(hostStateStorageKey(code));
  }

  function loadHostState(roomCode) {
    if (!storage?.getItem) return null;
    const code = normalizeRoomCode(roomCode);
    if (!code) return null;
    try {
      const raw = storage.getItem(hostStateStorageKey(code));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.state) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function emitStatus(status) {
    activeCallbacks.onStatusChange?.(status);
  }

  function emitError(err) {
    const error = err instanceof Error ? err : new Error(String(err));
    activeCallbacks.onError?.(error);
  }

  function connectBroker(brokerIndex, seq, { clientId, timeoutMs = probeTimeoutMs } = {}) {
    const connectMqtt = getConnectMqtt();
    const url = MQTT_BROKERS[brokerIndex];
    return new Promise((resolve, reject) => {
      if (seq !== connectionSeq) {
        reject(new Error('Verbindung abgebrochen'));
        return;
      }

      let settled = false;
      let timer = null;
      let client;

      try {
        client = connectMqtt(url, {
          clientId: clientId || generateId('wiz', rng),
          clean: true,
          reconnectPeriod: 2000,
          connectTimeout: timeoutMs,
        });
      } catch (err) {
        reject(err);
        return;
      }

      const cleanupProbeListeners = () => {
        activeProbeAborts.delete(abortProbe);
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        detachClientListener(client, 'connect', onConnect);
        detachClientListener(client, 'error', onError);
        detachClientListener(client, 'close', onClose);
      };

      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanupProbeListeners();
        safeEndClient(client);
        reject(err);
      };

      const abortProbe = () => {
        fail(new Error('Verbindung abgebrochen'));
      };
      activeProbeAborts.add(abortProbe);

      const onConnect = () => {
        if (settled) return;
        if (seq !== connectionSeq) {
          fail(new Error('Verbindung abgebrochen'));
          return;
        }
        settled = true;
        cleanupProbeListeners();
        resolve(client);
      };

      const onError = (err) => {
        fail(err instanceof Error ? err : new Error(`Broker ${brokerIndex} nicht erreichbar`));
      };

      const onClose = () => {
        fail(new Error(`Broker ${brokerIndex} Verbindung geschlossen`));
      };

      timer = setTimeout(() => {
        fail(new Error(`Broker ${brokerIndex} Zeitüberschreitung`));
      }, timeoutMs);

      client.on('connect', onConnect);
      client.on('error', onError);
      client.on('close', onClose);

      if (client.connected === true) {
        queueMicrotask(() => {
          if (!settled && client.connected === true) {
            onConnect();
          }
        });
      }
    });
  }

  function probeBrokerForRoomCode(brokerIndex, roomCode, seq) {
    const connectMqtt = getConnectMqtt();
    const url = MQTT_BROKERS[brokerIndex];
    const { publicTopic } = topicsForRoom(roomCode);

    return new Promise((resolve, reject) => {
      if (seq !== connectionSeq) {
        reject(new Error('Verbindung abgebrochen'));
        return;
      }

      let settled = false;
      let timer = null;
      let client;

      try {
        client = connectMqtt(url, {
          clientId: generateId('probe', rng),
          clean: true,
          reconnectPeriod: 2000,
          connectTimeout: codeProbeTimeoutMs,
        });
      } catch (err) {
        reject(err);
        return;
      }

      const bufferedMessages = [];
      const bufferListener = (t, p) => {
        bufferedMessages.push([t, p]);
      };

      const cleanup = () => {
        activeProbeAborts.delete(abortProbe);
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        detachClientListener(client, 'connect', onConnect);
        detachClientListener(client, 'message', onMessage);
        detachClientListener(client, 'error', onError);
        detachClientListener(client, 'close', onClose);
      };

      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        detachClientListener(client, 'message', bufferListener);
        safeEndClient(client);
        reject(err);
      };

      const abortProbe = () => {
        fail(new Error('Verbindung abgebrochen'));
      };
      activeProbeAborts.add(abortProbe);

      const onConnect = () => {
        if (settled) return;
        if (seq !== connectionSeq) {
          fail(new Error('Verbindung abgebrochen'));
          return;
        }
        client.subscribe(publicTopic, { qos: 1 }, (err) => {
          if (err) {
            fail(err);
          }
        });
      };

      const onMessage = (topic, payload) => {
        if (settled) return;
        if (seq !== connectionSeq) {
          fail(new Error('Verbindung abgebrochen'));
          return;
        }
        if (topic !== publicTopic) return;
        try {
          const msg = decodeMqttPayload(payload);
          if (msg && normalizeRoomCode(msg.roomCode) === roomCode) {
            settled = true;
            cleanup();
            client.on('message', bufferListener);
            resolve({
              client,
              publicState: msg,
              bufferedMessages,
              detachBuffer: () => detachClientListener(client, 'message', bufferListener),
            });
          }
        } catch {
          // Ignore malformed retained payload while probing
        }
      };

      const onError = (err) => {
        fail(err instanceof Error ? err : new Error(`Broker ${brokerIndex} Fehler`));
      };

      const onClose = () => {
        fail(new Error(`Broker ${brokerIndex} geschlossen`));
      };

      timer = setTimeout(() => {
        fail(new Error(`Raum ${roomCode} auf Broker ${brokerIndex} nicht gefunden`));
      }, codeProbeTimeoutMs);

      client.on('connect', onConnect);
      client.on('message', onMessage);
      client.on('error', onError);
      client.on('close', onClose);

      if (client.connected === true) {
        queueMicrotask(() => {
          if (!settled && client.connected === true) {
            onConnect();
          }
        });
      }
    });
  }

  function attachHostRuntimeHandlers(client, roomCode, brokerIndex, seq) {
    const { actionTopic, emoteTopic } = topicsForRoom(roomCode);

    client.on('connect', () => {
      if (seq !== connectionSeq) return;
      client.subscribe(actionTopic, { qos: 1 }, (err) => {
        if (err) emitError(err);
      });
      client.subscribe(emoteTopic, { qos: 0 });
      emitStatus('connected');
    });

    client.on('reconnect', () => {
      if (seq !== connectionSeq) return;
      emitStatus('reconnecting');
    });

    client.on('offline', () => {
      if (seq !== connectionSeq) return;
      emitStatus('offline');
    });

    client.on('close', () => {
      if (seq !== connectionSeq) return;
      emitStatus('offline');
    });

    client.on('error', (err) => {
      if (seq !== connectionSeq) return;
      emitError(err);
    });

    client.on('message', (topic, payload) => {
      if (seq !== connectionSeq) return;
      try {
        const msg = decodeMqttPayload(payload);
        if (!msg || typeof msg !== 'object') return;
        if (topic === actionTopic) {
          activeCallbacks.onHostAction?.(msg, { topic, roomCode, brokerIndex });
        } else if (topic === emoteTopic) {
          activeCallbacks.onEmote?.(msg);
        }
      } catch {
        // Ignore malformed payload
      }
    });
  }

  function isHandMatchingPublic(handMsg, pubState) {
    if (!handMsg || !pubState) return false;
    return handMsg.gameId === pubState.gameId && handMsg.round === pubState.round;
  }

  function isHandNewerThanPublic(handMsg, pubState) {
    if (!handMsg || !pubState) return false;
    if (handMsg.gameId > pubState.gameId) return true;
    if (handMsg.gameId === pubState.gameId && handMsg.round > pubState.round) return true;
    return false;
  }

  function rejectPendingJoin(err) {
    pendingJoin = false;
    const onErr = activeCallbacks.onError;
    const onStatus = activeCallbacks.onStatusChange;
    clearClientIdentity();
    clearActiveTransport();
    session = null;
    onStatus?.('offline');
    onErr?.(err instanceof Error ? err : new Error(String(err)));
  }

  function handleGuestPublicMessage(msg, seq) {
    if (seq !== connectionSeq || !msg || typeof msg !== 'object') return;
    if (!session || normalizeRoomCode(msg.roomCode) !== session.roomCode) return;

    const inPlayers = Array.isArray(msg.players)
      ? msg.players.some((p) => p.id === session.playerId)
      : false;

    if (pendingJoin) {
      if (inPlayers) {
        pendingJoin = false;
      } else if (msg.phase !== 'LOBBY') {
        rejectPendingJoin(new Error('Spiel läuft bereits'));
        return;
      } else if ((msg.players?.length ?? 0) >= 6) {
        rejectPendingJoin(new Error('Raum ist voll'));
        return;
      }
    }

    latestPublicState = msg;
    activeCallbacks.onPublicState?.(msg);

    if (pendingHandState) {
      if (isHandMatchingPublic(pendingHandState, latestPublicState)) {
        const handToDeliver = pendingHandState;
        pendingHandState = null;
        activeCallbacks.onHandState?.(handToDeliver);
      } else if (!isHandNewerThanPublic(pendingHandState, latestPublicState)) {
        pendingHandState = null;
      }
    }
  }

  function handleGuestHandMessage(handMsg, seq) {
    if (seq !== connectionSeq || !handMsg || typeof handMsg !== 'object') return;
    if (!session || (handMsg.playerId && handMsg.playerId !== session.playerId)) return;

    if (!latestPublicState) {
      pendingHandState = handMsg;
      return;
    }

    if (isHandMatchingPublic(handMsg, latestPublicState)) {
      pendingHandState = null;
      activeCallbacks.onHandState?.(handMsg);
    } else if (isHandNewerThanPublic(handMsg, latestPublicState)) {
      pendingHandState = handMsg;
    }
    // Otherwise stale retained hand from older gameId/round: strictly ignored.
  }

  function attachGuestRuntimeHandlers(client, roomCode, playerSecretToken, seq) {
    const { publicTopic, handTopic, emoteTopic } = topicsForRoom(roomCode);
    const myHandTopic = handTopic(playerSecretToken);

    client.on('connect', () => {
      if (seq !== connectionSeq) return;
      client.subscribe(publicTopic, { qos: 1 });
      client.subscribe(myHandTopic, { qos: 1 });
      client.subscribe(emoteTopic, { qos: 0 });
      emitStatus('connected');
    });

    client.on('reconnect', () => {
      if (seq !== connectionSeq) return;
      emitStatus('reconnecting');
    });

    client.on('offline', () => {
      if (seq !== connectionSeq) return;
      emitStatus('offline');
    });

    client.on('close', () => {
      if (seq !== connectionSeq) return;
      emitStatus('offline');
    });

    client.on('error', (err) => {
      if (seq !== connectionSeq) return;
      emitError(err);
    });

    client.on('message', (topic, payload) => {
      if (seq !== connectionSeq) return;
      try {
        const msg = decodeMqttPayload(payload);
        if (!msg) return;
        if (topic === publicTopic) {
          handleGuestPublicMessage(msg, seq);
        } else if (topic === myHandTopic) {
          handleGuestHandMessage(msg, seq);
        } else if (topic === emoteTopic) {
          activeCallbacks.onEmote?.(msg);
        }
      } catch {
        // Ignore malformed messages
      }
    });
  }

  function startGuestHeartbeat(seq) {
    stopHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (seq !== connectionSeq || !activeClient || !session) {
        stopHeartbeat();
        return;
      }
      try {
        if (pendingJoin) {
          const inPlayers = Boolean(
            latestPublicState?.players?.some((p) => p.id === session.playerId)
          );
          if (inPlayers) {
            pendingJoin = false;
          } else if (latestPublicState) {
            if (latestPublicState.phase !== 'LOBBY') {
              rejectPendingJoin(new Error('Spiel läuft bereits'));
              return;
            }
            if ((latestPublicState.players?.length ?? 0) >= 6) {
              rejectPendingJoin(new Error('Raum ist voll'));
              return;
            }
            sendAction('JOIN', { playerName: session.playerName });
            return;
          }
        }
        sendAction('HEARTBEAT', {});
      } catch {
        // Ignore transient publish error during reconnect
      }
    }, heartbeatIntervalMs);
  }

  function validateJoinEligibility(publicState, playerId) {
    const alreadyInRoom = Array.isArray(publicState?.players)
      ? publicState.players.some((p) => p.id === playerId)
      : false;
    if (alreadyInRoom) {
      return null;
    }
    if (publicState?.phase !== 'LOBBY') {
      return new Error('Spiel läuft bereits');
    }
    if ((publicState?.players?.length ?? 0) >= 6) {
      return new Error('Raum ist voll');
    }
    return null;
  }

  async function finalizeGuestJoin({
    client,
    roomCode,
    brokerIndex,
    playerId,
    playerName,
    playerSecretToken,
    initialPublicState,
    bufferedMessages = [],
    detachBuffer = null,
    seq,
    isResume = false,
  }) {
    if (initialPublicState) {
      const rejection = validateJoinEligibility(initialPublicState, playerId);
      if (rejection) {
        detachBuffer?.();
        safeEndClient(client);
        emitStatus('offline');
        clearActiveTransport();
        session = null;
        throw rejection;
      }
    }

    const { publicTopic, handTopic } = topicsForRoom(roomCode);
    const myHandTopic = handTopic(playerSecretToken);
    const alreadyInRoom = Boolean(
      initialPublicState?.players?.some((p) => p.id === playerId)
    );

    activeClient = client;
    session = {
      roomCode,
      brokerIndex,
      playerId,
      playerName,
      playerSecretToken,
      role: 'guest',
    };
    latestPublicState = initialPublicState ?? null;
    pendingJoin = !isResume && !alreadyInRoom;

    saveClientIdentity(session);
    attachGuestRuntimeHandlers(client, roomCode, playerSecretToken, seq);
    detachBuffer?.();

    emitStatus('connected');
    if (initialPublicState) {
      activeCallbacks.onPublicState?.(initialPublicState);
    }

    for (const [topic, payload] of bufferedMessages) {
      if (seq !== connectionSeq || !activeClient) break;
      try {
        const msg = decodeMqttPayload(payload);
        if (!msg) continue;
        if (topic === publicTopic) {
          handleGuestPublicMessage(msg, seq);
        } else if (topic === myHandTopic) {
          handleGuestHandMessage(msg, seq);
        }
      } catch {
        // Ignore malformed buffered message
      }
    }

    if (seq !== connectionSeq || !activeClient) {
      throw new Error('Beitritt abgebrochen');
    }

    if (isResume) {
      client.subscribe(publicTopic, { qos: 1 });
    }
    client.subscribe(myHandTopic, { qos: 1 });
    client.subscribe(topicsForRoom(roomCode).emoteTopic, { qos: 0 });

    sendAction('JOIN', { playerName });
    if (isResume) {
      sendAction('SYNC_REQUEST', {});
    }
    startGuestHeartbeat(seq);

    return {
      ...session,
      publicState: latestPublicState ?? initialPublicState ?? null,
    };
  }

  async function createRoom(options = {}) {
    const seq = ++connectionSeq;
    abortPendingProbes();
    clearActiveTransport();
    session = null;

    activeCallbacks = {
      onHostAction: options.onHostAction ?? options.onAction,
      onEmote: options.onEmote,
      onStatusChange: options.onStatusChange,
      onError: options.onError,
    };

    const roomCode = options.roomCode
      ? normalizeRoomCode(options.roomCode)
      : generateRoomCode(rng);
    const playerId = options.hostId ?? options.playerId ?? generateId('p', rng);
    const playerSecretToken =
      options.hostToken ?? options.playerSecretToken ?? generateToken(rng);
    const playerName =
      String(options.hostName ?? options.playerName ?? 'Host').trim() || 'Host';

    emitStatus('connecting');

    let selectedClient = null;
    let selectedBrokerIndex = -1;
    let lastError = null;

    for (let idx = 0; idx < MQTT_BROKERS.length; idx += 1) {
      if (seq !== connectionSeq) {
        throw new Error('Raumerstellung abgebrochen');
      }
      try {
        selectedClient = await connectBroker(idx, seq, {
          clientId: `wiz_host_${roomCode}_${randomAlphaNum(6, rng)}`,
          timeoutMs: probeTimeoutMs,
        });
        selectedBrokerIndex = idx;
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!selectedClient || selectedBrokerIndex === -1) {
      emitStatus('offline');
      const failure =
        lastError instanceof Error
          ? lastError
          : new Error('Kein MQTT-Broker erreichbar');
      emitError(failure);
      throw failure;
    }

    if (seq !== connectionSeq) {
      safeEndClient(selectedClient);
      throw new Error('Raumerstellung abgebrochen');
    }

    activeClient = selectedClient;
    session = {
      roomCode,
      brokerIndex: selectedBrokerIndex,
      playerId,
      playerName,
      playerSecretToken,
      role: 'host',
    };

    saveClientIdentity(session);
    attachHostRuntimeHandlers(selectedClient, roomCode, selectedBrokerIndex, seq);

    const { actionTopic, emoteTopic } = topicsForRoom(roomCode);
    selectedClient.subscribe(actionTopic, { qos: 1 }, (err) => {
      if (err) emitError(err);
    });
    selectedClient.subscribe(emoteTopic, { qos: 0 });

    if (options.initialHostState) {
      publishHostState({
        ...options.initialHostState,
        roomCode,
        brokerIndex: selectedBrokerIndex,
      });
    }

    emitStatus('connected');

    return {
      ...session,
      shareUrl: buildShareUrl(roomCode, selectedBrokerIndex),
    };
  }

  async function joinByLink(options = {}) {
    const seq = ++connectionSeq;
    abortPendingProbes();
    clearActiveTransport();
    session = null;

    activeCallbacks = {
      onPublicState: options.onPublicState,
      onHandState: options.onHandState ?? options.onHand,
      onEmote: options.onEmote,
      onStatusChange: options.onStatusChange,
      onError: options.onError,
    };

    const roomCode = normalizeRoomCode(options.roomCode);
    const brokerIndex = options.brokerIndex;
    if (!roomCode) {
      throw new Error('Ungültiger Raumcode');
    }
    if (
      !Number.isInteger(brokerIndex) ||
      brokerIndex < 0 ||
      brokerIndex >= MQTT_BROKERS.length
    ) {
      throw new Error('Ungültiger Broker-Index');
    }

    const playerId = options.playerId ?? generateId('p', rng);
    const playerSecretToken = options.playerSecretToken ?? generateToken(rng);
    const playerName = String(options.playerName ?? 'Spieler').trim() || 'Spieler';

    emitStatus('connecting');

    let client;
    try {
      client = await connectBroker(brokerIndex, seq, {
        clientId: `wiz_guest_${roomCode}_${randomAlphaNum(6, rng)}`,
        timeoutMs: probeTimeoutMs,
      });
    } catch (err) {
      emitStatus('offline');
      emitError(err);
      throw err;
    }

    const { publicTopic } = topicsForRoom(roomCode);

    const initialWait = await new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const bufferedMessages = [];
      const bufferListener = (t, p) => {
        bufferedMessages.push([t, p]);
      };

      const cleanup = () => {
        activeProbeAborts.delete(abortWait);
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        detachClientListener(client, 'message', onMessage);
        detachClientListener(client, 'error', onError);
        detachClientListener(client, 'close', onClose);
      };

      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        detachClientListener(client, 'message', bufferListener);
        safeEndClient(client);
        emitStatus('offline');
        reject(err);
      };

      const abortWait = () => {
        fail(new Error('Beitritt abgebrochen'));
      };
      activeProbeAborts.add(abortWait);

      const onMessage = (topic, payload) => {
        if (settled) return;
        if (seq !== connectionSeq) {
          fail(new Error('Beitritt abgebrochen'));
          return;
        }
        if (topic !== publicTopic) return;
        try {
          const msg = decodeMqttPayload(payload);
          if (msg && normalizeRoomCode(msg.roomCode) === roomCode) {
            settled = true;
            cleanup();
            client.on('message', bufferListener);
            resolve({
              publicState: msg,
              bufferedMessages,
              detachBuffer: () => detachClientListener(client, 'message', bufferListener),
            });
          }
        } catch {
          // Ignore malformed message
        }
      };

      const onError = (err) => {
        fail(err instanceof Error ? err : new Error('Verbindungsfehler'));
      };

      const onClose = () => {
        fail(new Error('Verbindung geschlossen'));
      };

      timer = setTimeout(() => {
        fail(new Error('Raum nicht gefunden'));
      }, probeTimeoutMs);

      client.on('message', onMessage);
      client.on('error', onError);
      client.on('close', onClose);
      client.subscribe(publicTopic, { qos: 1 }, (err) => {
        if (err) fail(err);
      });
    });

    if (seq !== connectionSeq) {
      initialWait.detachBuffer?.();
      safeEndClient(client);
      throw new Error('Beitritt abgebrochen');
    }

    return finalizeGuestJoin({
      client,
      roomCode,
      brokerIndex,
      playerId,
      playerName,
      playerSecretToken,
      initialPublicState: initialWait.publicState,
      bufferedMessages: initialWait.bufferedMessages,
      detachBuffer: initialWait.detachBuffer,
      seq,
      isResume: false,
    });
  }

  async function joinByCode(options = {}) {
    const seq = ++connectionSeq;
    abortPendingProbes();
    clearActiveTransport();
    session = null;

    activeCallbacks = {
      onPublicState: options.onPublicState,
      onHandState: options.onHandState ?? options.onHand,
      onEmote: options.onEmote,
      onStatusChange: options.onStatusChange,
      onError: options.onError,
    };

    const roomCode = normalizeRoomCode(options.roomCode);
    if (!roomCode) {
      throw new Error('Ungültiger Raumcode');
    }

    const playerId = options.playerId ?? generateId('p', rng);
    const playerSecretToken = options.playerSecretToken ?? generateToken(rng);
    const playerName = String(options.playerName ?? 'Spieler').trim() || 'Spieler';

    emitStatus('connecting');

    let found = null;
    let selectedBrokerIndex = -1;

    for (let idx = 0; idx < MQTT_BROKERS.length; idx += 1) {
      if (seq !== connectionSeq) {
        throw new Error('Beitritt abgebrochen');
      }
      try {
        found = await probeBrokerForRoomCode(idx, roomCode, seq);
        selectedBrokerIndex = idx;
        break;
      } catch {
        // Probe next broker sequentially
      }
    }

    if (!found || selectedBrokerIndex === -1) {
      const notFoundErr = new Error('Raum nicht gefunden');
      emitStatus('offline');
      emitError(notFoundErr);
      throw notFoundErr;
    }

    if (seq !== connectionSeq) {
      found.detachBuffer?.();
      safeEndClient(found.client);
      throw new Error('Beitritt abgebrochen');
    }

    return finalizeGuestJoin({
      client: found.client,
      roomCode,
      brokerIndex: selectedBrokerIndex,
      playerId,
      playerName,
      playerSecretToken,
      initialPublicState: found.publicState,
      bufferedMessages: found.bufferedMessages,
      detachBuffer: found.detachBuffer,
      seq,
      isResume: false,
    });
  }

  async function resumeSession(options = {}) {
    const identity = loadClientIdentity();
    if (
      !identity ||
      !identity.roomCode ||
      !Number.isInteger(identity.brokerIndex) ||
      identity.brokerIndex < 0 ||
      identity.brokerIndex >= MQTT_BROKERS.length ||
      !identity.playerId ||
      !identity.playerSecretToken
    ) {
      return null;
    }

    const roomCode = normalizeRoomCode(identity.roomCode);
    const { brokerIndex, playerId, playerName, playerSecretToken, role } = identity;

    if (role === 'host') {
      const hostSnapshot = loadHostState(roomCode);
      if (!hostSnapshot || !hostSnapshot.state) {
        return null;
      }

      const seq = ++connectionSeq;
      abortPendingProbes();
      clearActiveTransport();
      session = null;

      activeCallbacks = {
        onHostAction: options.onHostAction ?? options.onAction,
        onEmote: options.onEmote,
        onStatusChange: options.onStatusChange,
        onError: options.onError,
      };

      emitStatus('reconnecting');

      let client;
      try {
        client = await connectBroker(brokerIndex, seq, {
          clientId: `wiz_host_${roomCode}_${randomAlphaNum(6, rng)}`,
          timeoutMs: probeTimeoutMs,
        });
      } catch (err) {
        emitStatus('offline');
        emitError(err);
        throw err;
      }

      if (seq !== connectionSeq) {
        safeEndClient(client);
        throw new Error('Wiederherstellung abgebrochen');
      }

      activeClient = client;
      session = {
        roomCode,
        brokerIndex,
        playerId,
        playerName,
        playerSecretToken,
        role: 'host',
      };

      attachHostRuntimeHandlers(client, roomCode, brokerIndex, seq);
      const { actionTopic, emoteTopic } = topicsForRoom(roomCode);
      client.subscribe(actionTopic, { qos: 1 }, (err) => {
        if (err) emitError(err);
      });
      client.subscribe(emoteTopic, { qos: 0 });

      const restoredSnapshot = {
        ...hostSnapshot,
        roomCode,
        brokerIndex,
      };
      publishHostState(restoredSnapshot);
      emitStatus('connected');

      return {
        resumed: true,
        ...session,
        hostSnapshot: restoredSnapshot,
      };
    }

    if (role === 'guest') {
      const seq = ++connectionSeq;
      abortPendingProbes();
      clearActiveTransport();
      session = null;

      activeCallbacks = {
        onPublicState: options.onPublicState,
        onHandState: options.onHandState ?? options.onHand,
        onEmote: options.onEmote,
        onStatusChange: options.onStatusChange,
        onError: options.onError,
      };

      emitStatus('reconnecting');

      let client;
      try {
        client = await connectBroker(brokerIndex, seq, {
          clientId: `wiz_guest_${roomCode}_${randomAlphaNum(6, rng)}`,
          timeoutMs: probeTimeoutMs,
        });
      } catch (err) {
        emitStatus('offline');
        emitError(err);
        throw err;
      }

      if (seq !== connectionSeq) {
        safeEndClient(client);
        throw new Error('Wiederherstellung abgebrochen');
      }

      const joined = await finalizeGuestJoin({
        client,
        roomCode,
        brokerIndex,
        playerId,
        playerName: playerName || 'Spieler',
        playerSecretToken,
        initialPublicState: null,
        seq,
        isResume: true,
      });

      return {
        resumed: true,
        ...joined,
      };
    }

    return null;
  }

  function publishPublicOnly(hostSnapshot) {
    if (!hostSnapshot || !hostSnapshot.state) {
      throw new Error('hostSnapshot with state is required');
    }
    const roomCode = normalizeRoomCode(hostSnapshot.roomCode ?? session?.roomCode);
    const brokerIndex = hostSnapshot.brokerIndex ?? session?.brokerIndex ?? 0;
    const state = hostSnapshot.state;
    const hands = hostSnapshot.hands ?? state.hands ?? {};
    const stateVersion = Number.isInteger(hostSnapshot.stateVersion)
      ? hostSnapshot.stateVersion
      : 1;
    const trickPauseUntil =
      hostSnapshot.trickPauseUntil !== undefined
        ? hostSnapshot.trickPauseUntil
        : (state.trickPauseUntil ?? null);

    saveHostState({
      ...hostSnapshot,
      roomCode,
      brokerIndex,
      hands,
      stateVersion,
      trickPauseUntil,
    });

    const publicPayload = projectPublicState(
      { ...state, hands },
      { roomCode, brokerIndex, stateVersion, trickPauseUntil }
    );

    if (activeClient && roomCode) {
      const { publicTopic } = topicsForRoom(roomCode);
      activeClient.publish(publicTopic, JSON.stringify(publicPayload), {
        retain: true,
        qos: 1,
      });
    }

    return publicPayload;
  }

  function publishHostState(hostSnapshot) {
    const publicPayload = publishPublicOnly(hostSnapshot);
    const roomCode = publicPayload.roomCode;
    const state = hostSnapshot.state;
    const hands = hostSnapshot.hands ?? state.hands ?? {};
    const playerTokens = hostSnapshot.playerTokens ?? {};
    const stateVersion = publicPayload.stateVersion;
    const round = state.round ?? 0;

    if (activeClient && roomCode) {
      const { handTopic } = topicsForRoom(roomCode);
      for (const player of state.players ?? []) {
        if (!player || player.isBot) continue;
        const token = playerTokens[player.id];
        if (!token) continue;
        const playerHand =
          round === 0 ? [] : Array.isArray(hands[player.id]) ? hands[player.id] : [];
        const handPayload = {
          gameId: state.gameId ?? 1,
          stateVersion,
          round,
          playerId: player.id,
          hand: playerHand,
        };
        activeClient.publish(handTopic(token), JSON.stringify(handPayload), {
          retain: true,
          qos: 1,
        });
      }
    }

    return publicPayload;
  }

  function sendAction(type, payload = {}) {
    if (!activeClient || !session) {
      throw new Error('Nicht mit einem Raum verbunden');
    }
    const action = {
      actionId: generateId('act', rng),
      type,
      playerId: session.playerId,
      playerSecretToken: session.playerSecretToken,
      sentAt: now(),
      ...payload,
    };
    const { actionTopic } = topicsForRoom(session.roomCode);
    activeClient.publish(actionTopic, JSON.stringify(action), {
      qos: 1,
      retain: false,
    });
    return action;
  }

  function sendEmote(text) {
    if (!activeClient || !session) return null;
    const cleanText = String(text ?? '').trim().slice(0, 28);
    if (!cleanText) return null;
    const payload = {
      id: generateId('em', rng),
      playerId: session.playerId,
      playerName: session.playerName || 'Spieler',
      text: cleanText,
      ts: now(),
    };
    const { emoteTopic } = topicsForRoom(session.roomCode);
    activeClient.publish(emoteTopic, JSON.stringify(payload), {
      qos: 0,
      retain: false,
    });
    return payload;
  }

  function disconnect({ clearIdentity = false, clearHostState: shouldClearHostState = false } = {}) {
    connectionSeq += 1;
    abortPendingProbes();
    const roomToClear = session?.roomCode ?? loadClientIdentity()?.roomCode;
    clearActiveTransport();
    session = null;
    if (shouldClearHostState && roomToClear) {
      clearHostState(roomToClear);
    }
    if (clearIdentity) {
      clearClientIdentity();
    }
  }

  function getSession() {
    return session ? { ...session } : null;
  }

  function checkOfflinePlayers(hostInternal) {
    return updateOfflineStatuses(hostInternal, { now, offlineThresholdMs });
  }

  return {
    createRoom,
    joinByLink,
    joinByCode,
    resumeSession,
    publishHostState,
    publishPublicOnly,
    sendAction,
    sendEmote,
    checkOfflinePlayers,
    saveHostState,
    loadHostState,
    clearHostState,
    saveClientIdentity,
    loadClientIdentity,
    clearClientIdentity,
    getSession,
    disconnect,
  };
}
