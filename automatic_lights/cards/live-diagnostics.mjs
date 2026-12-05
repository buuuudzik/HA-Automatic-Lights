// Home Assistant shares one connection across all cards on a dashboard.
const streams = new WeakMap();

export class LiveDiagnostics {
  constructor(host) {
    this.host = host;
    host.addController(this);
  }

  hostUpdate() {
    const connection = this.host.hass?.connection;
    if (this.connection === connection) return;
    this.hostDisconnected();
    if (!connection?.subscribeMessage || !this.host.isConnected) return;
    this.connection = connection;
    let stream = streams.get(connection);
    if (!stream) {
      stream = {cards: new Set(), summary: null, error: null};
      streams.set(connection, stream);
      start(connection, stream);
    }
    this.stream = stream;
    stream.cards.add(this.host);
  }

  hostDisconnected() {
    const stream = this.stream;
    if (stream) {
      stream.cards.delete(this.host);
      if (!stream.cards.size) {
        streams.delete(this.connection);
        stream.stop();
      }
    }
    this.connection = this.stream = undefined;
  }

  get summary() { return this.stream?.summary; }
  get error() { return this.stream?.error; }
}

function start(connection, stream) {
  let stopped = false;
  let unsubscribe;
  let retry;

  function update() {
    for (const card of stream.cards) card.requestUpdate();
  }

  function disconnected() {
    stream.summary = null;
    update();
  }

  function receive(message) {
    if (stopped) return;
    if (Object.hasOwn(message, "summary")) {
      stream.summary = message.summary;
    } else if (stream.summary) {
      const changes = new Map(message.zones.map(zone => [zone.id, zone]));
      stream.summary = {
        ...stream.summary, ...message.fields,
        zones: stream.summary.zones.map(zone => changes.get(zone.id) ?? zone),
      };
    }
    stream.error = message.accessDenied ? "Widżety Automatic Lights są dostępne tylko dla administratorów." : null;
    update();
  }

  async function subscribe() {
    try {
      const cancel = await connection.subscribeMessage(receive, {type: "automatic_lights/subscribe"});
      if (stopped) await cancel();
      else unsubscribe = cancel;
    } catch (error) {
      if (stopped) return;
      stream.summary = null;
      stream.error = error.code === "unknown_command"
        ? "Włącz integrację Automatic Lights w Home Assistant."
        : error.code === "unauthorized" || /^unauthorized[.!]?$/i.test(error.message ?? "")
          ? "Home Assistant odmówił subskrypcji. Sprawdź wersję integracji w zakładce Widżety i zrestartuj Home Assistant Core po aktualizacji."
          : error.message || "Brak dostępu do stanu Automatic Lights.";
      update();
      retry = setTimeout(subscribe, 10000);
    }
  }

  stream.stop = () => {
    stopped = true;
    clearTimeout(retry);
    connection.removeEventListener?.("disconnected", disconnected);
    if (unsubscribe) void Promise.resolve().then(unsubscribe).catch(() => {});
  };
  connection.addEventListener?.("disconnected", disconnected);
  void subscribe();
}
