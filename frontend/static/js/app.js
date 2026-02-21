import { SignalingClient } from "./signaling.js?v=20260221-9";
import { WebRtcController } from "./webrtc.js?v=20260221-9";

const ui = {
  connection: document.querySelector("#connection-state"),
  speaker: document.querySelector("#speaker-name"),
  talkState: document.querySelector("#talk-state"),
  micState: document.querySelector("#mic-state"),
  session: document.querySelector("#session-id"),
  room: document.querySelector("#room-name"),
  participantCount: document.querySelector("#participant-count"),
  participantList: document.querySelector("#participant-list"),
  pttButton: document.querySelector("#ptt-button"),
  outputState: document.querySelector("#output-state"),
  audioUnlockPanel: document.querySelector("#audio-unlock-panel"),
  audioUnlockButton: document.querySelector("#audio-unlock-button"),
  audioUnlockText: document.querySelector("#audio-unlock-text"),
};

const defaultRoom = document.body.dataset.defaultRoom || "main";
const sessionId = getOrCreateSessionId();
const displayName = getOrCreateDisplayName(sessionId);

const participants = new Map();
let currentSpeaker = null;
let isPressed = false;
let lockHeld = false;
let lockRetryTimerId = null;

ui.session.textContent = sessionId;
ui.room.textContent = defaultRoom;
ui.micState.textContent = "Off";
ui.talkState.textContent = "Idle";
ui.outputState.textContent = "Locked";

const webrtc = new WebRtcController({
  selfId: sessionId,
  onPeerCountChange: renderParticipants,
  onPlaybackBlocked: () => {
    ui.outputState.textContent = "Tap to enable";
    ui.audioUnlockPanel.classList.remove("hidden");
  },
  onPlaybackReady: () => {
    ui.outputState.textContent = "Ready";
    ui.audioUnlockPanel.classList.add("hidden");
  },
});

const signaling = new SignalingClient({
  room: defaultRoom,
  sessionId,
  displayName,
  onMessage: (message) => {
    handleMessage(message).catch((error) => {
      console.error("Message handling failed", error);
    });
  },
  onStateChange: (state) => {
    updateConnectionState(state);
  },
});

webrtc.setSignalSender((target, data) => {
  signaling.send({
    type: "signal",
    target,
    data,
  });
});

wirePushToTalk();
wireAudioUnlock();
signaling.connect();
showCapabilityHints();
window.__tokDebug = { webrtc, signaling };

window.addEventListener("beforeunload", () => {
  stopLockRetryLoop();
  signaling.close();
  webrtc.closeMicrophone().catch(() => {});
});

syncReleaseOnVisibilityLoss();

async function handleMessage(message) {
  switch (message.type) {
    case "welcome": {
      participants.set(sessionId, { session_id: sessionId, name: displayName });
      for (const peer of message.peers || []) {
        participants.set(peer.session_id, peer);
        webrtc.ensurePeer(peer.session_id);
      }

      currentSpeaker = message.current_speaker || null;
      renderSpeaker();
      renderParticipants();

      for (const peer of message.peers || []) {
        await webrtc.maybeCreateOffer(peer.session_id);
      }
      break;
    }

    case "peer_joined": {
      const peer = message.peer;
      if (!peer || !peer.session_id) {
        break;
      }
      participants.set(peer.session_id, peer);
      webrtc.ensurePeer(peer.session_id);
      renderParticipants();
      await webrtc.maybeCreateOffer(peer.session_id);
      break;
    }

    case "peer_left": {
      const peerId = message.session_id;
      participants.delete(peerId);
      webrtc.removePeer(peerId);
      renderParticipants();
      break;
    }

    case "speaker_changed": {
      currentSpeaker = message.current_speaker || null;
      if (!currentSpeaker || currentSpeaker.session_id !== sessionId) {
        lockHeld = false;
        await webrtc.stopMicrophone();
        ui.micState.textContent = "Off";
      }
      refreshTalkState();
      renderSpeaker();
      renderParticipants();
      break;
    }

    case "lock_granted": {
      lockHeld = true;
      stopLockRetryLoop();
      currentSpeaker = message.speaker || {
        session_id: sessionId,
        name: displayName,
      };
      renderSpeaker();
      renderParticipants();

      if (!isPressed) {
        lockHeld = false;
        signaling.send({ type: "lock_release" });
        break;
      }

      try {
        await webrtc.startMicrophone();
        if (!isPressed || !lockHeld) {
          await webrtc.stopMicrophone();
          signaling.send({ type: "lock_release" });
          break;
        }
        ui.micState.textContent = "Live";
        ui.talkState.textContent = "Transmitting";
      } catch (error) {
        console.error("Microphone permission or startup failed", error);
        ui.micState.textContent = "Blocked";
        lockHeld = false;
        signaling.send({ type: "lock_release" });
      }
      break;
    }

    case "lock_denied": {
      lockHeld = false;
      currentSpeaker = message.speaker || currentSpeaker;
      ui.talkState.textContent = currentSpeaker
        ? `Busy (${currentSpeaker.name})`
        : "Microphone busy";
      renderSpeaker();
      renderParticipants();
      break;
    }

    case "signal": {
      if (!message.from_session || !message.data) {
        break;
      }
      await webrtc.handleSignal(message.from_session, message.data);
      break;
    }

    default:
      break;
  }
}

function wirePushToTalk() {
  const pressStart = (event) => {
    event.preventDefault();
    if (isPressed) {
      return;
    }

    isPressed = true;
    ui.pttButton.classList.add("active");
    ui.talkState.textContent = "Preparing microphone";
    webrtc.prepareMicrophone().then(() => {
      if (!isPressed) {
        return;
      }
      if (!lockHeld) {
        ui.micState.textContent = "Ready";
      }
      requestLockNow();
      ensureLockRetryLoop();
    }).catch((error) => {
      console.error("Microphone preparation failed", error);
      ui.micState.textContent = "Blocked";
      ui.talkState.textContent = "Microphone blocked";
      isPressed = false;
      ui.pttButton.classList.remove("active");
      stopLockRetryLoop();
    });
  };

  const pressEnd = (event) => {
    if (event) {
      event.preventDefault();
    }

    if (!isPressed && !lockHeld) {
      return;
    }

    isPressed = false;
    stopLockRetryLoop();
    ui.pttButton.classList.remove("active");

    if (lockHeld) {
      signaling.send({ type: "lock_release" });
    }

    lockHeld = false;
    webrtc.stopMicrophone().catch((error) => {
      console.error("Unable to stop microphone", error);
    });
    ui.micState.textContent = "Off";
    refreshTalkState();
  };

  ui.pttButton.addEventListener("contextmenu", (event) => {
    event.preventDefault();
  });
  ui.pttButton.addEventListener("selectstart", (event) => {
    event.preventDefault();
  });
  ui.pttButton.addEventListener("dragstart", (event) => {
    event.preventDefault();
  });

  if ("PointerEvent" in window) {
    ui.pttButton.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      if (typeof ui.pttButton.setPointerCapture === "function") {
        try {
          ui.pttButton.setPointerCapture(event.pointerId);
        } catch (error) {
          console.warn("Unable to capture pointer", error);
        }
      }
      pressStart(event);
    });
    ui.pttButton.addEventListener("pointerup", pressEnd);
    ui.pttButton.addEventListener("pointercancel", pressEnd);
    ui.pttButton.addEventListener("lostpointercapture", pressEnd);
    window.addEventListener("pointerup", pressEnd);
    return;
  }

  ui.pttButton.addEventListener(
    "touchstart",
    (event) => {
      pressStart(event);
    },
    { passive: false }
  );
  ui.pttButton.addEventListener(
    "touchend",
    (event) => {
      pressEnd(event);
    },
    { passive: false }
  );
  ui.pttButton.addEventListener(
    "touchcancel",
    (event) => {
      pressEnd(event);
    },
    { passive: false }
  );
  ui.pttButton.addEventListener("mousedown", pressStart);
  ui.pttButton.addEventListener("mouseup", pressEnd);
  window.addEventListener("mouseup", pressEnd);
  window.addEventListener("touchend", pressEnd, { passive: false });
  window.addEventListener("touchcancel", pressEnd, { passive: false });
}

function syncReleaseOnVisibilityLoss() {
  const release = () => {
    if (!isPressed && !lockHeld) {
      return;
    }

    isPressed = false;
    lockHeld = false;
    stopLockRetryLoop();
    ui.pttButton.classList.remove("active");
    signaling.send({ type: "lock_release" });
    webrtc.stopMicrophone().catch(() => {});
    ui.micState.textContent = "Off";
    refreshTalkState();
  };

  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      release();
    }
  });
}

function wireAudioUnlock() {
  const unlock = () => {
    webrtc.unlockAudioPlayback().then(() => {
      ui.outputState.textContent = "Enabled";
      ui.audioUnlockPanel.classList.add("hidden");
    }).catch((error) => {
      console.warn("Audio output unlock failed", error);
      ui.outputState.textContent = "Tap to enable";
      ui.audioUnlockPanel.classList.remove("hidden");
    });
  };

  ui.audioUnlockButton.addEventListener("click", unlock);
  document.addEventListener(
    "pointerdown",
    () => {
      unlock();
    },
    { once: true }
  );
  document.addEventListener(
    "touchstart",
    () => {
      unlock();
    },
    { once: true, passive: true }
  );
}

function renderSpeaker() {
  ui.speaker.textContent = currentSpeaker ? currentSpeaker.name : "None";
}

function updateConnectionState(state) {
  if (state === "connected") {
    ui.connection.textContent = "Connected";
    ui.connection.className = "ok";
    ui.pttButton.disabled = false;
    refreshTalkState();
    return;
  }

  ui.connection.textContent = state === "error" ? "Error" : "Reconnecting";
  ui.connection.className = state === "error" ? "danger" : "warn";
  ui.pttButton.disabled = true;
  lockHeld = false;
  isPressed = false;
  stopLockRetryLoop();
  webrtc.stopMicrophone().catch(() => {});
  ui.micState.textContent = "Off";
  refreshTalkState();
}

function requestLockNow() {
  ui.talkState.textContent = "Requesting lock";
  const sent = signaling.send({ type: "lock_request" });
  if (!sent) {
    ui.talkState.textContent = "Connection lost";
  }
}

function ensureLockRetryLoop() {
  if (lockRetryTimerId !== null) {
    return;
  }

  lockRetryTimerId = window.setInterval(() => {
    if (!isPressed || lockHeld) {
      return;
    }
    requestLockNow();
  }, 500);
}

function stopLockRetryLoop() {
  if (lockRetryTimerId === null) {
    return;
  }
  window.clearInterval(lockRetryTimerId);
  lockRetryTimerId = null;
}

function refreshTalkState() {
  if (lockHeld) {
    ui.talkState.textContent = "Transmitting";
    return;
  }

  if (currentSpeaker) {
    ui.talkState.textContent = `Listening (${currentSpeaker.name})`;
    return;
  }

  ui.talkState.textContent = "Idle";
}

function showCapabilityHints() {
  if (!window.isSecureContext) {
    ui.talkState.textContent = "Warning: mic may require HTTPS";
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    ui.micState.textContent = "Unsupported";
    ui.talkState.textContent = "Browser does not support microphone API";
  }

  if (
    !ui.audioUnlockPanel.classList.contains("hidden") &&
    navigator.userAgent.toLowerCase().includes("mobile")
  ) {
    ui.audioUnlockText.textContent =
      "Tap 'Enable Listening' once, then remote voices will play.";
  }
}

function renderParticipants() {
  if (!participants.has(sessionId)) {
    participants.set(sessionId, { session_id: sessionId, name: displayName });
  }

  const sorted = [...participants.values()].sort((a, b) =>
    a.session_id.localeCompare(b.session_id)
  );

  ui.participantCount.textContent = String(sorted.length);
  ui.participantList.innerHTML = "";

  for (const peer of sorted) {
    const li = document.createElement("li");
    const isSpeaking =
      currentSpeaker && currentSpeaker.session_id === peer.session_id;

    li.innerHTML = `
      <span>${escapeHtml(peer.name)}${peer.session_id === sessionId ? " (You)" : ""}</span>
      <span class="badge ${isSpeaking ? "speaking" : ""}">${
      isSpeaking ? "Speaking" : "Listening"
    }</span>
    `;

    ui.participantList.appendChild(li);
  }
}

function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getOrCreateSessionId() {
  const key = "tok_session_id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = generateSessionId();
    localStorage.setItem(key, id);
  }
  return id;
}

function getOrCreateDisplayName(sessionId) {
  const key = "tok_display_name";
  let name = localStorage.getItem(key);
  if (!name) {
    name = `User-${sessionId.slice(0, 6)}`;
    localStorage.setItem(key, name);
  }
  return name;
}

function generateSessionId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }

  if (window.crypto && typeof window.crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(
      12,
      16
    )}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  return `fallback-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}
