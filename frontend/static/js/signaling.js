const MAX_BACKOFF_MS = 10000;

function protocolFromLocation() {
  return window.location.protocol === "https:" ? "wss:" : "ws:";
}

export class SignalingClient {
  constructor({ room, sessionId, displayName, onMessage, onStateChange }) {
    this.room = room;
    this.sessionId = sessionId;
    this.displayName = displayName;
    this.onMessage = onMessage;
    this.onStateChange = onStateChange;

    this.socket = null;
    this.manualClose = false;
    this.retryDelay = 1000;
  }

  connect() {
    this.manualClose = false;
    this._open();
  }

  close() {
    this.manualClose = true;
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
  }

  send(payload) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.socket.send(JSON.stringify(payload));
    return true;
  }

  _open() {
    const qs = new URLSearchParams({
      room: this.room,
      session: this.sessionId,
      name: this.displayName,
    });

    const endpoint = `${protocolFromLocation()}//${window.location.host}/ws/talkie/?${qs.toString()}`;
    this.socket = new WebSocket(endpoint);

    this.socket.onopen = () => {
      this.retryDelay = 1000;
      this.onStateChange("connected");
    };

    this.socket.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        this.onMessage(data);
      } catch (error) {
        console.error("Invalid WS payload", error);
      }
    };

    this.socket.onclose = () => {
      this.onStateChange("disconnected");
      if (this.manualClose) {
        return;
      }
      window.setTimeout(() => this._open(), this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, MAX_BACKOFF_MS);
    };

    this.socket.onerror = () => {
      this.onStateChange("error");
      if (this.socket) {
        this.socket.close();
      }
    };
  }
}
