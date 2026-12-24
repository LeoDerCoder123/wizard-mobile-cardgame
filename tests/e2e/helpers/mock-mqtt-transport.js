const BROKER_URLS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];

function topicMatches(filter, topic) {
  if (filter === topic) return true;
  if (!filter.includes('+') && !filter.includes('#')) return false;
  const fParts = filter.split('/');
  const tParts = topic.split('/');
  for (let i = 0; i < fParts.length; i += 1) {
    const f = fParts[i];
    if (f === '#') return true;
    if (i >= tParts.length) return false;
    if (f !== '+' && f !== tParts[i]) return false;
  }
  return fParts.length === tParts.length;
}

export function createVirtualMqttHub({ failingBrokers = [] } = {}) {
  const failing = new Set(failingBrokers);
  const brokers = BROKER_URLS.map(() => ({
    retained: new Map(),
    connections: new Map(),
  }));

  const connectHistory = [];
  const pageConnections = new Map(); // Page -> Set<connId>

  function removeConnection(connId) {
    for (const broker of brokers) {
      const conn = broker.connections.get(connId);
      if (conn) {
        conn.closed = true;
        broker.connections.delete(connId);
      }
    }
  }

  function dispatchToPage(page, connId, event, args = []) {
    if (!page || page.isClosed()) {
      removeConnection(connId);
      return;
    }
    page
      .evaluate(
        ({ id, evt, eventArgs }) => {
          window.__wizardMqttDispatch?.(id, evt, eventArgs);
        },
        { id: connId, evt: event, eventArgs: args },
      )
      .catch(() => {
        // Page navigated or closed during async delivery
      });
  }

  async function attachContext(context) {
    await context.exposeBinding('__wizardMqttRpc', (source, msg) => {
      const page = source.page;
      const op = msg?.op;

      if (op === 'hello') {
        const prev = pageConnections.get(page);
        if (prev) {
          for (const oldConnId of prev) {
            removeConnection(oldConnId);
          }
          prev.clear();
        }
        return { ok: true };
      }

      if (op === 'connect') {
        const { connId, url, clientId } = msg;
        const brokerIndex = BROKER_URLS.indexOf(url);
        connectHistory.push({ brokerIndex, url, clientId, connId });

        if (brokerIndex === -1 || failing.has(brokerIndex)) {
          queueMicrotask(() => {
            dispatchToPage(page, connId, 'error', [`Broker ${brokerIndex} unavailable`]);
          });
          return { ok: false };
        }

        if (!pageConnections.has(page)) {
          pageConnections.set(page, new Set());
        }
        pageConnections.get(page).add(connId);

        const broker = brokers[brokerIndex];
        broker.connections.set(connId, {
          connId,
          page,
          brokerIndex,
          subscriptions: new Set(),
          closed: false,
        });

        queueMicrotask(() => {
          const conn = broker.connections.get(connId);
          if (conn && !conn.closed) {
            dispatchToPage(page, connId, 'connect', []);
          }
        });
        return { ok: true };
      }

      if (op === 'subscribe') {
        const { connId, topic } = msg;
        for (const broker of brokers) {
          const conn = broker.connections.get(connId);
          if (!conn || conn.closed) continue;
          conn.subscriptions.add(topic);
          queueMicrotask(() => {
            if (conn.closed || !conn.subscriptions.has(topic)) return;
            for (const [retainedTopic, payloadStr] of broker.retained.entries()) {
              if (topicMatches(topic, retainedTopic)) {
                dispatchToPage(conn.page, connId, 'message', [retainedTopic, payloadStr]);
              }
            }
          });
          return { ok: true };
        }
        return { ok: false };
      }

      if (op === 'publish') {
        const { connId, topic, payload, retain } = msg;
        for (const broker of brokers) {
          const senderConn = broker.connections.get(connId);
          if (!senderConn || senderConn.closed) continue;

          if (retain) {
            broker.retained.set(topic, payload);
          }

          queueMicrotask(() => {
            for (const target of [...broker.connections.values()]) {
              if (target.closed) continue;
              for (const sub of target.subscriptions) {
                if (topicMatches(sub, topic)) {
                  dispatchToPage(target.page, target.connId, 'message', [topic, payload]);
                  break;
                }
              }
            }
          });
          return { ok: true };
        }
        return { ok: false };
      }

      if (op === 'end') {
        removeConnection(msg.connId);
        pageConnections.get(page)?.delete(msg.connId);
        return { ok: true };
      }

      return { ok: false };
    });

    await context.addInitScript(() => {
      const sockets = new Map();
      const pageSession = Math.random().toString(36).slice(2, 10);
      let seq = 0;

      // Immediately clear any orphaned connections from a previous load of this page
      window.__wizardMqttRpc({ op: 'hello', pageSession }).catch(() => {});

      window.__wizardMqttDispatch = (connId, event, args) => {
        const sock = sockets.get(connId);
        if (!sock || sock.ended) return;

        if (event === 'connect') {
          sock.connected = true;
        } else if (event === 'close' || event === 'offline') {
          sock.connected = false;
        }

        const eventArgs =
          event === 'error'
            ? [new Error(String(args?.[0] ?? 'MQTT error'))]
            : Array.isArray(args)
              ? args
              : [];

        const handlers = [...(sock._listeners.get(event) || [])];
        for (const fn of handlers) {
          try {
            fn(...eventArgs);
          } catch {
            // Keep dispatch loop resilient
          }
        }
      };

      window.__WIZARD_MQTT_CONNECT__ = (url, opts = {}) => {
        seq += 1;
        const connId = `${pageSession}_${seq}`;
        const listeners = new Map();

        const sock = {
          connected: false,
          ended: false,
          _listeners: listeners,
          on(event, fn) {
            if (!listeners.has(event)) listeners.set(event, new Set());
            listeners.get(event).add(fn);
            return sock;
          },
          once(event, fn) {
            const wrapper = (...args) => {
              sock.off(event, wrapper);
              fn(...args);
            };
            return sock.on(event, wrapper);
          },
          off(event, fn) {
            listeners.get(event)?.delete(fn);
            return sock;
          },
          removeListener(event, fn) {
            return sock.off(event, fn);
          },
          subscribe(topic, optsOrCb, maybeCb) {
            const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
            if (sock.ended) {
              cb?.(new Error('Client ended'));
              return sock;
            }
            window
              .__wizardMqttRpc({ op: 'subscribe', connId, topic })
              .then(
                () => cb?.(null, [{ topic }]),
                (err) => cb?.(err),
              );
            return sock;
          },
          publish(topic, payload, optsOrCb, maybeCb) {
            const pubOpts =
              typeof optsOrCb === 'object' && optsOrCb !== null ? optsOrCb : {};
            const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
            if (sock.ended) {
              cb?.(new Error('Client ended'));
              return sock;
            }
            window
              .__wizardMqttRpc({
                op: 'publish',
                connId,
                topic,
                payload: typeof payload === 'string' ? payload : String(payload),
                retain: Boolean(pubOpts.retain),
              })
              .then(
                () => cb?.(null),
                (err) => cb?.(err),
              );
            return sock;
          },
          end(_force, _opts, cb) {
            if (!sock.ended) {
              sock.ended = true;
              sock.connected = false;
              sockets.delete(connId);
              window.__wizardMqttRpc({ op: 'end', connId }).catch(() => {});
            }
            cb?.();
            return sock;
          },
        };

        sockets.set(connId, sock);
        window
          .__wizardMqttRpc({
            op: 'connect',
            connId,
            url,
            clientId: opts?.clientId ?? null,
          })
          .catch(() => {});

        return sock;
      };

      window.addEventListener('pagehide', () => {
        for (const sock of [...sockets.values()]) {
          sock.end(true);
        }
      });
    });
  }

  return {
    attachContext,
    getConnectHistory: () => connectHistory.slice(),
    clearConnectHistory: () => {
      connectHistory.length = 0;
    },
    getRetained: (brokerIndex, topic) => {
      const raw = brokers[brokerIndex]?.retained.get(topic);
      return raw ? JSON.parse(raw) : null;
    },
  };
}
