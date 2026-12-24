import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MQTT_BROKERS,
  ROOM_CODE_ALPHABET,
  CLIENT_IDENTITY_KEY,
  MAX_PROCESSED_ACTION_IDS,
  hostStateStorageKey,
  generateRoomCode,
  buildShareUrl,
  parseRoomParams,
  projectPublicState,
  validateAndTrackAction,
  createWizardNetwork,
} from '../src/network.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
    _raw: map,
  };
}

function createMockMqttBrokerSystem({ failingBrokers = [], hangingBrokers = [] } = {}) {
  const failing = new Set(failingBrokers);
  const hanging = new Set(hangingBrokers);
  const brokers = MQTT_BROKERS.map(() => ({
    retained: new Map(),
    clients: new Set(),
  }));
  const connectAttempts = [];

  function makeClient(brokerIndex, url, opts) {
    const broker = brokers[brokerIndex];
    const listeners = new Map();
    const subscriptions = new Set();

    const client = {
      connected: false,
      ended: false,
      brokerIndex,
      url,
      subscriptions,
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
        return client;
      },
      once(event, fn) {
        const wrapper = (...args) => {
          client.off(event, wrapper);
          fn(...args);
        };
        return client.on(event, wrapper);
      },
      off(event, fn) {
        listeners.get(event)?.delete(fn);
        return client;
      },
      removeListener(event, fn) {
        return client.off(event, fn);
      },
      emit(event, ...args) {
        for (const fn of [...(listeners.get(event) ?? [])]) {
          fn(...args);
        }
      },
      subscribe(topic, optsOrCb, maybeCb) {
        const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
        if (client.ended) {
          cb?.(new Error('Client ended'));
          return client;
        }
        subscriptions.add(topic);
        cb?.(null, [{ topic }]);
        if (broker.retained.has(topic)) {
          const retainedPayload = broker.retained.get(topic);
          queueMicrotask(() => {
            if (!client.ended && subscriptions.has(topic)) {
              client.emit('message', topic, Buffer.from(retainedPayload));
            }
          });
        }
        return client;
      },
      publish(topic, payload, optsOrCb, maybeCb) {
        const pubOpts = typeof optsOrCb === 'object' && optsOrCb !== null ? optsOrCb : {};
        const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
        const payloadStr =
          typeof payload === 'string' ? payload : Buffer.from(payload).toString('utf8');

        if (pubOpts.retain) {
          broker.retained.set(topic, payloadStr);
        }
        queueMicrotask(() => {
          for (const peer of [...broker.clients]) {
            if (!peer.ended && peer.subscriptions.has(topic)) {
              peer.emit('message', topic, Buffer.from(payloadStr));
            }
          }
        });
        cb?.(null);
        return client;
      },
      end(_force, _opts, cb) {
        client.ended = true;
        client.connected = false;
        broker.clients.delete(client);
        cb?.();
        return client;
      },
    };

    connectAttempts.push({
      url,
      brokerIndex,
      clientId: opts?.clientId,
      client,
    });

    if (!hanging.has(brokerIndex)) {
      queueMicrotask(() => {
        if (client.ended) return;
        if (failing.has(brokerIndex)) {
          client.emit('error', new Error(`Broker ${brokerIndex} unavailable`));
        } else {
          client.connected = true;
          broker.clients.add(client);
          client.emit('connect');
        }
      });
    }

    return client;
  }

  function connectMqtt(url, opts = {}) {
    const brokerIndex = MQTT_BROKERS.indexOf(url);
    assert.notEqual(brokerIndex, -1, `Unknown broker URL: ${url}`);
    return makeClient(brokerIndex, url, opts);
  }

  function seedRetained(brokerIndex, topic, payloadObj) {
    const str = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj);
    brokers[brokerIndex].retained.set(topic, str);
  }

  function getRetained(brokerIndex, topic) {
    const raw = brokers[brokerIndex].retained.get(topic);
    return raw ? JSON.parse(raw) : null;
  }

  function resetAttempts() {
    connectAttempts.length = 0;
  }

  return {
    connectMqtt,
    connectAttempts,
    brokers,
    seedRetained,
    getRetained,
    resetAttempts,
  };
}

function tick(ms = 10) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeHostInternal(overrides = {}) {
  const state = {
    gameId: 1,
    phase: 'LOBBY',
    settings: { durationMode: 'original', plusMinusOne: false },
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
    players: [
      {
        id: 'p1',
        name: 'Host',
        seatIndex: 0,
        isHost: true,
        isBot: false,
        connected: true,
        lastSeen: 1000,
        bid: null,
        tricksWon: 0,
        totalScore: 0,
      },
      {
        id: 'p2',
        name: 'Gast',
        seatIndex: 1,
        isHost: false,
        isBot: false,
        connected: true,
        lastSeen: 1000,
        bid: null,
        tricksWon: 0,
        totalScore: 0,
      },
    ],
    hands: {
      p1: [{ id: 'blue-1', type: 'NUMBER', suit: 'blue', value: 1 }],
      p2: [{ id: 'red-5', type: 'NUMBER', suit: 'red', value: 5 }],
    },
    deck: [{ id: 'W1', type: 'WIZARD', suit: null, value: null }],
    ...overrides.state,
  };

  return {
    state,
    hands: state.hands,
    deck: state.deck,
    playerTokens: {
      p1: 'tok-host',
      p2: 'tok-p2',
      ...overrides.playerTokens,
    },
    processedActionIds: overrides.processedActionIds ? [...overrides.processedActionIds] : [],
  };
}

// 1. Room code alphabet & URL round-trip
test('ROOM_CODE_ALPHABET excludes 0/O/1/I and buildShareUrl/parseRoomParams round-trip', () => {
  assert.equal(MQTT_BROKERS.length, 3);
  assert.equal(CLIENT_IDENTITY_KEY, 'wizard_client_identity_v1');
  assert.equal(hostStateStorageKey('WIZ4K'), 'wizard_host_state_v1_WIZ4K');

  for (const ch of ['0', 'O', '1', 'I']) {
    assert.ok(!ROOM_CODE_ALPHABET.includes(ch), `Alphabet must exclude ${ch}`);
  }
  assert.equal(ROOM_CODE_ALPHABET.length, 32);

  for (let i = 0; i < 100; i += 1) {
    const code = generateRoomCode();
    assert.equal(code.length, 5);
    for (const ch of code) {
      assert.ok(ROOM_CODE_ALPHABET.includes(ch));
    }
  }

  const shareUrl = buildShareUrl('wiz4k', 2, 'https://example.github.io/wizard/');
  assert.equal(shareUrl, 'https://example.github.io/wizard/?room=WIZ4K&b=2');
  assert.deepEqual(parseRoomParams(new URL(shareUrl).search), {
    roomCode: 'WIZ4K',
    brokerIndex: 2,
  });
  assert.deepEqual(parseRoomParams('?room=abc23&b=0'), {
    roomCode: 'ABC23',
    brokerIndex: 0,
  });
  assert.deepEqual(parseRoomParams('?room=ABC23&b=9'), {
    roomCode: 'ABC23',
    brokerIndex: null,
  });
});

// 2. Host broker probing 0 -> 1 -> 2 fixes single brokerIndex
test('createRoom probes 0 -> 1 -> 2 and locks onto the first reachable broker', async () => {
  const storage = createMemoryStorage();
  const mock = createMockMqttBrokerSystem({
    failingBrokers: [0],
  });

  const net = createWizardNetwork({
    storage,
    connectMqtt: mock.connectMqtt,
    now: () => 5000,
    probeTimeoutMs: 30,
  });

  const session = await net.createRoom({
    hostName: 'Lena',
    roomCode: 'WIZ4K',
  });

  assert.equal(session.roomCode, 'WIZ4K');
  assert.equal(session.brokerIndex, 1);
  assert.equal(session.role, 'host');
  assert.deepEqual(
    mock.connectAttempts.map((a) => a.brokerIndex),
    [0, 1],
    'must probe 0, succeed on 1, and never touch broker 2',
  );
  assert.equal(mock.connectAttempts[0].client.ended, true);
  assert.equal(mock.connectAttempts[1].client.ended, false);

  const savedIdentity = JSON.parse(storage.getItem(CLIENT_IDENTITY_KEY));
  assert.equal(savedIdentity.brokerIndex, 1);
  assert.equal(savedIdentity.roomCode, 'WIZ4K');

  net.disconnect();
});

test('createRoom falls back on probe timeout when broker 0 hangs', async () => {
  const storage = createMemoryStorage();
  const mock = createMockMqttBrokerSystem({
    hangingBrokers: [0],
  });

  const net = createWizardNetwork({
    storage,
    connectMqtt: mock.connectMqtt,
    probeTimeoutMs: 25,
  });

  const session = await net.createRoom({ hostName: 'Host', roomCode: 'HNG23' });
  assert.equal(session.brokerIndex, 1);
  assert.deepEqual(
    mock.connectAttempts.map((a) => a.brokerIndex),
    [0, 1],
  );
  assert.equal(mock.connectAttempts[0].client.ended, true);
  net.disconnect();
});

// 3. joinByLink (no fallback) & joinByCode (sequential 0 -> 1 -> 2, closes unused probes)
test('joinByLink connects ONLY to specified brokerIndex with zero fallback', async () => {
  const storage = createMemoryStorage();
  const mock = createMockMqttBrokerSystem({ failingBrokers: [0] });

  // Seed room on broker 1 to prove joinByLink(0) will NOT fall back to broker 1
  mock.seedRetained(1, 'wizard-app-v1/LNK23/public', {
    protocolVersion: 1,
    roomCode: 'LNK23',
    brokerIndex: 1,
    gameId: 1,
    phase: 'LOBBY',
    players: [{ id: 'p1', name: 'Host', seatIndex: 0 }],
  });

  const net = createWizardNetwork({
    storage,
    connectMqtt: mock.connectMqtt,
    probeTimeoutMs: 30,
  });

  await assert.rejects(() =>
    net.joinByLink({
      roomCode: 'LNK23',
      brokerIndex: 0,
      playerName: 'Max',
    }),
  );

  assert.deepEqual(
    mock.connectAttempts.map((a) => a.brokerIndex),
    [0],
    'joinByLink must never fall back to brokers 1 or 2',
  );
});

test('joinByLink delivers matching hand state and ignores stale retained hands', async () => {
  const storage = createMemoryStorage();
  const mock = createMockMqttBrokerSystem();
  const receivedPublic = [];
  const receivedHands = [];

  mock.seedRetained(1, 'wizard-app-v1/HND45/public', {
    protocolVersion: 1,
    roomCode: 'HND45',
    brokerIndex: 1,
    gameId: 2,
    round: 1,
    phase: 'LOBBY',
    players: [{ id: 'p1', name: 'Host', seatIndex: 0 }],
  });

  const net = createWizardNetwork({
    storage,
    connectMqtt: mock.connectMqtt,
    probeTimeoutMs: 50,
    heartbeatIntervalMs: 60000,
  });

  const joined = await net.joinByLink({
    roomCode: 'HND45',
    brokerIndex: 1,
    playerName: 'Mia',
    playerId: 'p2',
    playerSecretToken: 'tok-mia',
    onPublicState: (s) => receivedPublic.push(s),
    onHandState: (h) => receivedHands.push(h),
  });

  assert.equal(joined.brokerIndex, 1);
  assert.equal(receivedPublic.length, 1);

  // Stale retained/arriving hand from old gameId 1 must be ignored
  const client = mock.connectAttempts[0].client;
  client.emit(
    'message',
    'wizard-app-v1/HND45/hand/tok-mia',
    Buffer.from(
      JSON.stringify({
        gameId: 1,
        round: 1,
        playerId: 'p2',
        hand: [{ id: 'blue-1' }],
      }),
    ),
  );
  assert.equal(receivedHands.length, 0);

  // Matching hand (gameId 2, round 1) is delivered
  client.emit(
    'message',
    'wizard-app-v1/HND45/hand/tok-mia',
    Buffer.from(
      JSON.stringify({
        gameId: 2,
        round: 1,
        playerId: 'p2',
        hand: [{ id: 'red-9' }],
      }),
    ),
  );
  assert.equal(receivedHands.length, 1);
  assert.equal(receivedHands[0].hand[0].id, 'red-9');

  net.disconnect();
});

test('joinByCode probes 0 -> 1 -> 2, locks onto discovered broker, closes unused probes, and rejects missing rooms', async () => {
  const storage = createMemoryStorage();
  const mock = createMockMqttBrokerSystem({ hangingBrokers: [0] });

  // Broker 1 is reachable but does NOT have the room; Broker 2 holds retained public snapshot
  mock.seedRetained(2, 'wizard-app-v1/CDE78/public', {
    protocolVersion: 1,
    roomCode: 'CDE78',
    brokerIndex: 2,
    gameId: 1,
    phase: 'LOBBY',
    players: [{ id: 'p1', name: 'Host', seatIndex: 0 }],
  });

  const net = createWizardNetwork({
    storage,
    connectMqtt: mock.connectMqtt,
    codeProbeTimeoutMs: 25,
    probeTimeoutMs: 40,
    heartbeatIntervalMs: 60000,
  });

  const joined = await net.joinByCode({
    roomCode: 'cde78',
    playerName: 'Noah',
  });

  assert.equal(joined.roomCode, 'CDE78');
  assert.equal(joined.brokerIndex, 2);
  assert.deepEqual(
    mock.connectAttempts.map((a) => a.brokerIndex),
    [0, 1, 2],
  );
  assert.equal(mock.connectAttempts[0].client.ended, true);
  assert.equal(mock.connectAttempts[1].client.ended, true);
  assert.equal(mock.connectAttempts[2].client.ended, false);
  net.disconnect();

  // Missing room across all 3 brokers
  const mockMissing = createMockMqttBrokerSystem();
  const netMissing = createWizardNetwork({
    storage: createMemoryStorage(),
    connectMqtt: mockMissing.connectMqtt,
    codeProbeTimeoutMs: 20,
  });
  await assert.rejects(
    () => netMissing.joinByCode({ roomCode: 'NONE9', playerName: 'Noah' }),
    /Raum nicht gefunden/,
  );
  assert.deepEqual(
    mockMissing.connectAttempts.map((a) => a.brokerIndex),
    [0, 1, 2],
  );
  for (const attempt of mockMissing.connectAttempts) {
    assert.equal(attempt.client.ended, true);
  }
});

// 4. Client pre-check, race rejection & mid-game JOIN reconnect
test('joinByLink rejects full room and already-started game on pre-check and concurrent race', async () => {
  // Pre-check: room full (6 players) + verify emitStatus('offline') fires
  const mockFull = createMockMqttBrokerSystem();
  mockFull.seedRetained(0, 'wizard-app-v1/FUL66/public', {
    roomCode: 'FUL66',
    brokerIndex: 0,
    phase: 'LOBBY',
    players: Array.from({ length: 6 }, (_, i) => ({ id: `p${i + 1}`, seatIndex: i })),
  });
  const fullStatuses = [];
  const netFull = createWizardNetwork({
    storage: createMemoryStorage(),
    connectMqtt: mockFull.connectMqtt,
    probeTimeoutMs: 40,
  });
  await assert.rejects(
    () =>
      netFull.joinByLink({
        roomCode: 'FUL66',
        brokerIndex: 0,
        playerName: 'Late',
        onStatusChange: (s) => fullStatuses.push(s),
      }),
    /Raum ist voll/,
  );
  assert.equal(fullStatuses.at(-1), 'offline');

  // Pre-check: game already started + verify emitStatus('offline') fires
  const mockStarted = createMockMqttBrokerSystem();
  mockStarted.seedRetained(0, 'wizard-app-v1/STR77/public', {
    roomCode: 'STR77',
    brokerIndex: 0,
    phase: 'BIDDING',
    players: [{ id: 'p1', seatIndex: 0 }],
  });
  const startedStatuses = [];
  const netStarted = createWizardNetwork({
    storage: createMemoryStorage(),
    connectMqtt: mockStarted.connectMqtt,
    probeTimeoutMs: 40,
  });
  await assert.rejects(
    () =>
      netStarted.joinByLink({
        roomCode: 'STR77',
        brokerIndex: 0,
        playerName: 'Late',
        onStatusChange: (s) => startedStatuses.push(s),
      }),
    /Spiel läuft bereits/,
  );
  assert.equal(startedStatuses.at(-1), 'offline');

  // Concurrent race: LOBBY initially -> updated public switches to PLAYING without joining player
  const mockRace = createMockMqttBrokerSystem();
  mockRace.seedRetained(0, 'wizard-app-v1/RCE88/public', {
    roomCode: 'RCE88',
    brokerIndex: 0,
    phase: 'LOBBY',
    players: [{ id: 'p1', seatIndex: 0 }],
  });
  const storageRace = createMemoryStorage();
  const raceErrors = [];
  const netRace = createWizardNetwork({
    storage: storageRace,
    connectMqtt: mockRace.connectMqtt,
    probeTimeoutMs: 40,
    heartbeatIntervalMs: 60000,
  });
  await netRace.joinByLink({
    roomCode: 'RCE88',
    brokerIndex: 0,
    playerName: 'Racer',
    playerId: 'p-racer',
    onError: (e) => raceErrors.push(e.message),
  });

  const guestClient = mockRace.connectAttempts[0].client;
  guestClient.emit(
    'message',
    'wizard-app-v1/RCE88/public',
    Buffer.from(
      JSON.stringify({
        roomCode: 'RCE88',
        brokerIndex: 0,
        phase: 'PLAYING',
        players: [{ id: 'p1', seatIndex: 0 }, { id: 'p2', seatIndex: 1 }],
      }),
    ),
  );

  assert.deepEqual(raceErrors, ['Spiel läuft bereits']);
  assert.equal(guestClient.ended, true);
  assert.equal(storageRace.getItem(CLIENT_IDENTITY_KEY), null);

  // Concurrent race: LOBBY initially -> updated public fills to 6 players without joining player
  const mockFullRace = createMockMqttBrokerSystem();
  mockFullRace.seedRetained(0, 'wizard-app-v1/FRCE9/public', {
    roomCode: 'FRCE9',
    brokerIndex: 0,
    phase: 'LOBBY',
    players: [{ id: 'p1', seatIndex: 0 }],
  });
  const fullRaceErrors = [];
  const netFullRace = createWizardNetwork({
    storage: createMemoryStorage(),
    connectMqtt: mockFullRace.connectMqtt,
    probeTimeoutMs: 40,
    heartbeatIntervalMs: 60000,
  });
  await netFullRace.joinByLink({
    roomCode: 'FRCE9',
    brokerIndex: 0,
    playerName: 'Seventh',
    playerId: 'p-7',
    onError: (e) => fullRaceErrors.push(e.message),
  });
  const fullRaceClient = mockFullRace.connectAttempts[0].client;
  fullRaceClient.emit(
    'message',
    'wizard-app-v1/FRCE9/public',
    Buffer.from(
      JSON.stringify({
        roomCode: 'FRCE9',
        brokerIndex: 0,
        phase: 'LOBBY',
        players: Array.from({ length: 6 }, (_, i) => ({ id: `p${i + 1}`, seatIndex: i })),
      }),
    ),
  );
  assert.deepEqual(fullRaceErrors, ['Raum ist voll']);
  assert.equal(fullRaceClient.ended, true);
});

// 5. validateAndTrackAction (dedup 250-cap, auth, stale filtering, heartbeat, sync, mid-game JOIN)
test('validateAndTrackAction handles auth, FIFO 250 dedup, stale actions, heartbeat, sync, and mid-game JOIN', () => {
  const host = makeHostInternal({
    state: {
      gameId: 3,
      phase: 'PLAYING',
      round: 2,
      trickNumber: 2,
    },
  });

  // Unknown player rejected in PLAYING; existing player with wrong token rejected; matching token accepted
  assert.equal(
    validateAndTrackAction(host, {
      actionId: 'j-unknown',
      type: 'JOIN',
      playerId: 'p99',
      playerSecretToken: 'tok-99',
    }).accepted,
    false,
  );
  assert.equal(
    validateAndTrackAction(host, {
      actionId: 'j-bad-tok',
      type: 'JOIN',
      playerId: 'p2',
      playerSecretToken: 'wrong',
    }).accepted,
    false,
  );
  host.state.players[1].connected = false;
  const reconnectRes = validateAndTrackAction(host, {
    actionId: 'j-ok',
    type: 'JOIN',
    playerId: 'p2',
    playerSecretToken: 'tok-p2',
  });
  assert.equal(reconnectRes.accepted, true);
  assert.equal(reconnectRes.isReconnect, true);
  assert.equal(reconnectRes.statusChanged, true);
  assert.equal(reconnectRes.needsSync, true);

  // Wrong token on gameplay action
  assert.equal(
    validateAndTrackAction(host, {
      actionId: 'a-bad-tok',
      type: 'PLAY_CARD',
      playerId: 'p2',
      playerSecretToken: 'wrong',
      gameId: 3,
      round: 2,
      trickNumber: 2,
    }).reason,
    'INVALID_TOKEN',
  );

  // Stale gameId / round / trickNumber
  assert.equal(
    validateAndTrackAction(host, {
      actionId: 'a-stale-game',
      type: 'PLAY_CARD',
      playerId: 'p2',
      playerSecretToken: 'tok-p2',
      gameId: 2,
      round: 2,
      trickNumber: 2,
    }).reason,
    'STALE_GAME_ID',
  );
  assert.equal(
    validateAndTrackAction(host, {
      actionId: 'a-stale-round',
      type: 'PLAY_CARD',
      playerId: 'p2',
      playerSecretToken: 'tok-p2',
      gameId: 3,
      round: 1,
      trickNumber: 2,
    }).reason,
    'STALE_ROUND',
  );
  assert.equal(
    validateAndTrackAction(host, {
      actionId: 'a-stale-trick',
      type: 'PLAY_CARD',
      playerId: 'p2',
      playerSecretToken: 'tok-p2',
      gameId: 3,
      round: 2,
      trickNumber: 1,
    }).reason,
    'STALE_TRICK',
  );

  // HEARTBEAT statusChanged throttling
  const hbSteady = validateAndTrackAction(
    host,
    {
      actionId: 'hb-1',
      type: 'HEARTBEAT',
      playerId: 'p2',
      playerSecretToken: 'tok-p2',
    },
    { now: 7777 },
  );
  assert.equal(hbSteady.accepted, true);
  assert.equal(hbSteady.statusChanged, false);
  assert.equal(host.state.players[1].lastSeen, 7777);

  host.state.players[1].connected = false;
  const hbBack = validateAndTrackAction(
    host,
    {
      actionId: 'hb-2',
      type: 'HEARTBEAT',
      playerId: 'p2',
      playerSecretToken: 'tok-p2',
    },
    { now: 8888 },
  );
  assert.equal(hbBack.accepted, true);
  assert.equal(hbBack.statusChanged, true);
  assert.equal(host.state.players[1].connected, true);

  // SYNC_REQUEST
  const syncRes = validateAndTrackAction(host, {
    actionId: 'sync-1',
    type: 'SYNC_REQUEST',
    playerId: 'p2',
    playerSecretToken: 'tok-p2',
  });
  assert.equal(syncRes.accepted, true);
  assert.equal(syncRes.needsSync, true);

  // FIFO deduplication ring capped at MAX_PROCESSED_ACTION_IDS (250)
  assert.equal(MAX_PROCESSED_ACTION_IDS, 250);
  host.processedActionIds = [];
  for (let i = 0; i < 250; i += 1) {
    const r = validateAndTrackAction(host, {
      actionId: `ring-${i}`,
      type: 'PLAY_CARD',
      playerId: 'p2',
      playerSecretToken: 'tok-p2',
      gameId: 3,
      round: 2,
      trickNumber: 2,
    });
    assert.equal(r.accepted, true);
  }
  assert.equal(host.processedActionIds.length, 250);

  // Flood of 300 HEARTBEATs must NOT evict gameplay actionIds from the 250-entry ring
  for (let i = 0; i < 300; i += 1) {
    const hb = validateAndTrackAction(host, {
      actionId: `hb-flood-${i}`,
      type: 'HEARTBEAT',
      playerId: 'p2',
      playerSecretToken: 'tok-p2',
    });
    assert.equal(hb.accepted, true);
  }
  assert.equal(host.processedActionIds.length, 250);

  // Duplicate while in ring -> still rejected even after 300 heartbeats
  const dupRes = validateAndTrackAction(host, {
    actionId: 'ring-0',
    type: 'PLAY_CARD',
    playerId: 'p2',
    playerSecretToken: 'tok-p2',
    gameId: 3,
    round: 2,
    trickNumber: 2,
  });
  assert.equal(dupRes.accepted, false);
  assert.equal(dupRes.duplicate, true);

  // Push 1 more unique gameplay action -> evicts 'ring-0', keeps 'ring-1'
  assert.equal(
    validateAndTrackAction(host, {
      actionId: 'ring-250',
      type: 'PLAY_CARD',
      playerId: 'p2',
      playerSecretToken: 'tok-p2',
      gameId: 3,
      round: 2,
      trickNumber: 2,
    }).accepted,
    true,
  );
  assert.equal(host.processedActionIds.length, 250);
  assert.equal(
    validateAndTrackAction(host, {
      actionId: 'ring-1',
      type: 'PLAY_CARD',
      playerId: 'p2',
      playerSecretToken: 'tok-p2',
      gameId: 3,
      round: 2,
      trickNumber: 2,
    }).duplicate,
    true,
  );
  assert.equal(
    validateAndTrackAction(host, {
      actionId: 'ring-0',
      type: 'PLAY_CARD',
      playerId: 'p2',
      playerSecretToken: 'tok-p2',
      gameId: 3,
      round: 2,
      trickNumber: 2,
    }).accepted,
    true,
  );
});

// 6. Public projection never leaks secrets
test('projectPublicState and published .../public never leak hands, deck, or secret tokens', async () => {
  const hostInternal = makeHostInternal({
    state: {
      round: 1,
      phase: 'PLAYING',
      players: [
        {
          id: 'p1',
          name: 'Host',
          seatIndex: 0,
          isHost: true,
          isBot: false,
          connected: true,
          lastSeen: 100,
          bid: 1,
          tricksWon: 0,
          totalScore: 0,
          playerSecretToken: 'SECRET_SHOULD_STRIP',
          hand: [{ id: 'blue-1' }],
        },
      ],
      hands: { p1: [{ id: 'blue-1' }] },
      deck: [{ id: 'W1' }],
      playerTokens: { p1: 'SECRET_SHOULD_STRIP' },
      processedActionIds: ['act-1'],
    },
  });

  const pub = projectPublicState(hostInternal.state, { roomCode: 'PRV12', brokerIndex: 0 });
  assert.equal(pub.protocolVersion, 1);
  assert.equal(pub.players[0].handCount, 1);
  for (const forbiddenKey of ['hands', 'deck', 'playerTokens', 'processedActionIds', 'playerSecretToken']) {
    assert.equal(forbiddenKey in pub, false, `public state must not include ${forbiddenKey}`);
  }
  assert.equal('playerSecretToken' in pub.players[0], false);
  assert.equal('hand' in pub.players[0], false);

  // Verify over published MQTT retained payload as well
  const storage = createMemoryStorage();
  const mock = createMockMqttBrokerSystem();
  const net = createWizardNetwork({ storage, connectMqtt: mock.connectMqtt });
  await net.createRoom({ hostName: 'Host', roomCode: 'PRV12', hostId: 'p1', hostToken: 'tok-host' });
  net.publishHostState({
    roomCode: 'PRV12',
    brokerIndex: 0,
    state: hostInternal.state,
    hands: hostInternal.state.hands,
    deck: hostInternal.state.deck,
    playerTokens: { p1: 'tok-host' },
    processedActionIds: ['act-1'],
  });
  await tick();

  const retainedPub = mock.getRetained(0, 'wizard-app-v1/PRV12/public');
  const serialized = JSON.stringify(retainedPub);
  assert.ok(!serialized.includes('SECRET_SHOULD_STRIP'));
  assert.ok(!serialized.includes('tok-host'));
  assert.ok(!serialized.includes('blue-1'));
  assert.ok(!serialized.includes('"hands"'));
  assert.ok(!serialized.includes('"deck"'));
  net.disconnect();
});

// 7. Host reload persistence (resumeSession)
test('resumeSession restores full host authoritative state on saved brokerIndex including trickPauseUntil', async () => {
  const storage = createMemoryStorage();
  const mock = createMockMqttBrokerSystem({ failingBrokers: [0] });

  const net1 = createWizardNetwork({
    storage,
    connectMqtt: mock.connectMqtt,
    probeTimeoutMs: 30,
  });

  const created = await net1.createRoom({
    hostName: 'Host',
    hostId: 'p1',
    hostToken: 'tok-host',
    roomCode: 'RSM99',
  });
  assert.equal(created.brokerIndex, 1);

  const activeHostSnapshot = makeHostInternal({
    state: {
      gameId: 4,
      round: 2,
      maxRounds: 15,
      phase: 'TRICK_COMPLETE',
      trickNumber: 1,
      trickPauseUntil: 999999,
    },
    processedActionIds: ['act-10', 'act-11'],
  });

  net1.publishHostState({
    roomCode: 'RSM99',
    brokerIndex: 1,
    state: activeHostSnapshot.state,
    hands: activeHostSnapshot.hands,
    deck: activeHostSnapshot.deck,
    playerTokens: activeHostSnapshot.playerTokens,
    processedActionIds: activeHostSnapshot.processedActionIds,
    trickPauseUntil: 999999,
    stateVersion: 7,
  });
  net1.disconnect({ clearIdentity: false });

  // Simulate full browser reload with fresh network instance and fresh attempt tracker
  mock.resetAttempts();
  const receivedActions = [];
  const net2 = createWizardNetwork({
    storage,
    connectMqtt: mock.connectMqtt,
    probeTimeoutMs: 30,
  });

  const resumed = await net2.resumeSession({
    onHostAction: (act) => receivedActions.push(act),
  });

  assert.equal(resumed.resumed, true);
  assert.equal(resumed.brokerIndex, 1);
  assert.deepEqual(
    mock.connectAttempts.map((a) => a.brokerIndex),
    [1],
    'host reload must reconnect directly to saved brokerIndex 1 without probing 0 or 2',
  );
  assert.equal(resumed.hostSnapshot.trickPauseUntil, 999999);
  assert.equal(resumed.hostSnapshot.state.phase, 'TRICK_COMPLETE');
  assert.deepEqual(resumed.hostSnapshot.processedActionIds, ['act-10', 'act-11']);
  assert.equal(resumed.hostSnapshot.playerTokens.p2, 'tok-p2');

  await tick();
  // Retained public & guest hand topics were republished on resume
  const republishedPublic = mock.getRetained(1, 'wizard-app-v1/RSM99/public');
  assert.equal(republishedPublic.phase, 'TRICK_COMPLETE');
  assert.equal(republishedPublic.trickPauseUntil, 999999);
  const republishedGuestHand = mock.getRetained(1, 'wizard-app-v1/RSM99/hand/tok-p2');
  assert.equal(republishedGuestHand.playerId, 'p2');
  assert.equal(republishedGuestHand.hand[0].id, 'red-5');

  // Re-subscribed to .../action
  mock.connectAttempts[0].client.emit(
    'message',
    'wizard-app-v1/RSM99/action',
    Buffer.from(JSON.stringify({ type: 'SYNC_REQUEST', playerId: 'p2', actionId: 's-1' })),
  );
  assert.equal(receivedActions.length, 1);
  assert.equal(receivedActions[0].type, 'SYNC_REQUEST');

  net2.disconnect();
});

test('resumeSession emits offline and onError when connectBroker fails', async () => {
  const storage = createMemoryStorage();
  storage.setItem(
    CLIENT_IDENTITY_KEY,
    JSON.stringify({
      roomCode: 'ERR99',
      brokerIndex: 1,
      playerId: 'p1',
      playerName: 'Host',
      playerSecretToken: 'tok-host',
      role: 'host',
    }),
  );
  storage.setItem(
    hostStateStorageKey('ERR99'),
    JSON.stringify({
      roomCode: 'ERR99',
      brokerIndex: 1,
      state: makeHostInternal().state,
      hands: {},
      deck: [],
      playerTokens: { p1: 'tok-host' },
      processedActionIds: [],
    }),
  );

  const mock = createMockMqttBrokerSystem({ failingBrokers: [1] });
  const statuses = [];
  const errors = [];
  const net = createWizardNetwork({
    storage,
    connectMqtt: mock.connectMqtt,
    probeTimeoutMs: 30,
  });

  await assert.rejects(() =>
    net.resumeSession({
      onStatusChange: (s) => statuses.push(s),
      onError: (e) => errors.push(e.message),
    }),
  );

  assert.equal(statuses.at(-1), 'offline');
  assert.equal(errors.length, 1);
});
