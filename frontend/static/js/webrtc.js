const RTC_CONFIG = window.__TOK_RTC_CONFIG || {
  iceServers: [],
  bundlePolicy: "max-bundle",
  iceTransportPolicy: "all",
};

export class WebRtcController {
  constructor({
    selfId = "",
    onPeerCountChange = () => {},
    onPlaybackBlocked = () => {},
    onPlaybackReady = () => {},
  } = {}) {
    this.selfId = selfId;
    this.onPeerCountChange = onPeerCountChange;
    this.onPlaybackBlocked = onPlaybackBlocked;
    this.onPlaybackReady = onPlaybackReady;
    this.peers = new Map();
    this.sendSignal = () => {};
    this.remoteAudios = new Set();
    this.audioContext = this._createAudioContext();

    this.localStream = null;
    this.localTrack = null;
    this.micPreparePromise = null;
  }

  setSelfId(sessionId) {
    this.selfId = sessionId;
  }

  setSignalSender(sender) {
    this.sendSignal = sender;
  }

  getPeerIds() {
    return [...this.peers.keys()];
  }

  hasPeer(peerId) {
    return this.peers.has(peerId);
  }

  ensurePeer(peerId) {
    if (this.peers.has(peerId)) {
      return this.peers.get(peerId);
    }

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const transceiver = pc.addTransceiver("audio", { direction: "sendrecv" });

    const peer = {
      id: peerId,
      pc,
      sender: transceiver.sender,
      pendingCandidates: [],
      makingOffer: false,
      remoteAudio: null,
      remoteStream: null,
      sourceNode: null,
    };

    if (this.localTrack) {
      peer.sender.replaceTrack(this.localTrack).catch((error) => {
        console.error("Failed to attach local track", error);
      });
    }

    pc.onicecandidate = (event) => {
      if (!event.candidate) {
        return;
      }
      this.sendSignal(peerId, {
        type: "ice_candidate",
        candidate: event.candidate,
      });
    };

    pc.onnegotiationneeded = () => {
      this._createAndSendOffer(peerId, peer).catch((error) => {
        console.error("Failed to renegotiate peer", error);
      });
    };

    pc.ontrack = (event) => {
      let stream = event.streams && event.streams.length ? event.streams[0] : null;
      if (!stream && event.track) {
        if (!peer.remoteStream) {
          peer.remoteStream = new MediaStream();
        }
        const exists = peer.remoteStream
          .getTracks()
          .some((track) => track.id === event.track.id);
        if (!exists) {
          peer.remoteStream.addTrack(event.track);
        }
        stream = peer.remoteStream;
      }
      if (!stream) {
        return;
      }

      if (!peer.remoteAudio) {
        const audio = new Audio();
        audio.autoplay = true;
        audio.playsInline = true;
        audio.style.display = "none";
        document.body.appendChild(audio);
        peer.remoteAudio = audio;
        this.remoteAudios.add(audio);
      }

      if (peer.remoteAudio.srcObject !== stream) {
        peer.remoteAudio.srcObject = stream;
        this._playRemoteAudio(peer.remoteAudio);
        this._connectStreamToAudioContext(peer, stream);
      }
    };

    pc.onconnectionstatechange = () => {
      const { connectionState } = pc;
      if (connectionState === "connected" && this.localTrack) {
        this._replaceTrackWithRetry(peer.sender, this.localTrack).catch((error) => {
          console.error("Failed to sync local track on connect", error);
        });
      }
      if (["failed", "closed"].includes(connectionState)) {
        this.removePeer(peerId);
      }
    };

    this.peers.set(peerId, peer);
    this.onPeerCountChange(this.peers.size);
    return peer;
  }

  removePeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) {
      return;
    }

    try {
      peer.pc.close();
    } catch (error) {
      console.error("Failed to close peer connection", error);
    }

    if (peer.remoteAudio) {
      peer.remoteAudio.pause();
      peer.remoteAudio.srcObject = null;
      this.remoteAudios.delete(peer.remoteAudio);
      peer.remoteAudio.remove();
    }
    if (peer.sourceNode) {
      try {
        peer.sourceNode.disconnect();
      } catch (error) {
        console.warn("Failed to disconnect source node", error);
      }
      peer.sourceNode = null;
    }

    this.peers.delete(peerId);
    this.onPeerCountChange(this.peers.size);
  }

  async maybeCreateOffer(peerId) {
    if (!this.selfId || this.selfId.localeCompare(peerId) >= 0) {
      return;
    }

    const peer = this.ensurePeer(peerId);
    await this._createAndSendOffer(peerId, peer);
  }

  async handleSignal(peerId, payload) {
    const peer = this.ensurePeer(peerId);
    const isPolite = this.selfId.localeCompare(peerId) > 0;

    if (payload.type === "offer") {
      try {
        const offerCollision =
          peer.makingOffer || peer.pc.signalingState !== "stable";

        if (offerCollision && !isPolite) {
          return;
        }

        if (offerCollision) {
          await peer.pc.setLocalDescription({ type: "rollback" });
        }

        await peer.pc.setRemoteDescription(payload.sdp);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        this.sendSignal(peerId, {
          type: "answer",
          sdp: peer.pc.localDescription,
        });
        if (this.localTrack) {
          await this._replaceTrackWithRetry(peer.sender, this.localTrack);
        }
        await this._flushCandidates(peer);
      } catch (error) {
        console.error("Failed to handle offer", error);
      }
      return;
    }

    if (payload.type === "answer") {
      try {
        await peer.pc.setRemoteDescription(payload.sdp);
        if (this.localTrack) {
          await this._replaceTrackWithRetry(peer.sender, this.localTrack);
        }
        await this._flushCandidates(peer);
      } catch (error) {
        console.error("Failed to handle answer", error);
      }
      return;
    }

    if (payload.type === "ice_candidate") {
      if (!payload.candidate) {
        return;
      }

      if (!peer.pc.remoteDescription) {
        peer.pendingCandidates.push(payload.candidate);
        return;
      }

      try {
        await peer.pc.addIceCandidate(payload.candidate);
      } catch (error) {
        console.error("Failed to add ICE candidate", error);
      }
    }
  }

  async prepareMicrophone() {
    if (this.localTrack && this.localStream) {
      return this.localTrack;
    }

    if (this.micPreparePromise) {
      return this.micPreparePromise;
    }

    this.micPreparePromise = (async () => {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      this.localTrack = this.localStream.getAudioTracks()[0] || null;

      if (!this.localTrack) {
        throw new Error("No microphone track available");
      }

      // Keep the track attached but muted until push-to-talk lock is granted.
      this.localTrack.enabled = false;
      await this._updateSenders(this.localTrack);
      return this.localTrack;
    })();

    try {
      return await this.micPreparePromise;
    } finally {
      this.micPreparePromise = null;
    }
  }

  async startMicrophone() {
    const track = await this.prepareMicrophone();
    track.enabled = true;
    await this._updateSenders(track);
    return track;
  }

  async stopMicrophone() {
    if (!this.localTrack) {
      return;
    }

    this.localTrack.enabled = false;
    await this._updateSenders(this.localTrack);
  }

  async closeMicrophone() {
    this.micPreparePromise = null;
    await this._updateSenders(null);

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
    }

    this.localTrack = null;
    this.localStream = null;
  }

  async unlockAudioPlayback() {
    if (this.audioContext && this.audioContext.state !== "running") {
      try {
        await this.audioContext.resume();
      } catch (error) {
        console.warn("Audio context resume failed", error);
      }
    }

    const attempts = [];
    for (const audio of this.remoteAudios) {
      attempts.push(this._playRemoteAudio(audio));
    }
    await Promise.all(attempts);
  }

  async collectStats() {
    const results = [];
    for (const [peerId, peer] of this.peers.entries()) {
      let bytesSent = 0;
      let bytesReceived = 0;
      let outboundPackets = 0;
      let inboundPackets = 0;

      try {
        const report = await peer.pc.getStats();
        report.forEach((item) => {
          if (item.type === "outbound-rtp" && item.kind === "audio") {
            bytesSent += item.bytesSent || 0;
            outboundPackets += item.packetsSent || 0;
          }
          if (item.type === "inbound-rtp" && item.kind === "audio") {
            bytesReceived += item.bytesReceived || 0;
            inboundPackets += item.packetsReceived || 0;
          }
        });
      } catch (error) {
        console.error("Failed to read WebRTC stats", error);
      }

      results.push({
        peerId,
        connectionState: peer.pc.connectionState,
        signalingState: peer.pc.signalingState,
        bytesSent,
        bytesReceived,
        outboundPackets,
        inboundPackets,
      });
    }

    return results;
  }

  async _updateSenders(track) {
    const replacements = [];
    for (const peer of this.peers.values()) {
      replacements.push(this._replaceTrackWithRetry(peer.sender, track));
    }
    await Promise.all(replacements);
  }

  async _replaceTrackWithRetry(sender, track, retries = 3) {
    let lastError = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        await sender.replaceTrack(track);
        return true;
      } catch (error) {
        lastError = error;
        if (attempt < retries) {
          await this._sleep(140 * (attempt + 1));
        }
      }
    }
    console.error("Failed to replace sender track", lastError);
    return false;
  }

  async _flushCandidates(peer) {
    if (!peer.pendingCandidates.length) {
      return;
    }

    const queued = [...peer.pendingCandidates];
    peer.pendingCandidates.length = 0;

    for (const candidate of queued) {
      try {
        await peer.pc.addIceCandidate(candidate);
      } catch (error) {
        console.error("Failed to flush ICE candidate", error);
      }
    }
  }

  async _playRemoteAudio(audio) {
    try {
      await audio.play();
      this.onPlaybackReady();
      return true;
    } catch (error) {
      this.onPlaybackBlocked(error);
      return false;
    }
  }

  _sleep(ms) {
    return new Promise((resolve) => {
      window.setTimeout(resolve, ms);
    });
  }

  _createAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      return null;
    }
    try {
      return new Ctx();
    } catch (error) {
      console.warn("Unable to create audio context", error);
      return null;
    }
  }

  async _createAndSendOffer(peerId, peer) {
    if (peer.makingOffer) {
      return;
    }

    if (peer.pc.signalingState !== "stable") {
      return;
    }

    try {
      peer.makingOffer = true;
      const offer = await peer.pc.createOffer();

      if (peer.pc.signalingState !== "stable") {
        return;
      }

      await peer.pc.setLocalDescription(offer);
      this.sendSignal(peerId, {
        type: "offer",
        sdp: peer.pc.localDescription,
      });
    } finally {
      peer.makingOffer = false;
    }
  }

  _connectStreamToAudioContext(peer, stream) {
    if (!this.audioContext) {
      return;
    }
    if (peer.sourceNode) {
      try {
        peer.sourceNode.disconnect();
      } catch (error) {
        console.warn("Failed to disconnect old source node", error);
      }
      peer.sourceNode = null;
    }
    try {
      const source = this.audioContext.createMediaStreamSource(stream);
      source.connect(this.audioContext.destination);
      peer.sourceNode = source;
    } catch (error) {
      console.warn("Audio context connection failed", error);
    }
  }
}
