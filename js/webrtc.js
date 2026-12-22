import { config, supabase } from './config.js?v=75';
import { $, esc, showToast } from './utils.js?v=75';

const FALLBACK_ICE_SERVERS = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

let cachedIceServers = null;
let cachedIceAt = 0;

let sigChannel = null;
let sigConvId = null;
let pc = null;
let localStream = null;
let remoteStream = null;
let callTimer = 0;
let callStartedAt = 0;
let disconnectGraceTimer = 0;
let micMuted = false;
let camOff = false;
let currentCallMeta = null;
let callEventRecorder = null;
let pendingOutgoingOffer = null;
let pendingOutgoingIce = [];

export function isInLiveCall() {
  return Boolean(pc || groupChannel || localStream);
}

// Group full-mesh state (up to 5 peers)
const MAX_MESH_PEERS = 5;
let groupChannel = null;
let groupConvId = null;
let groupSelfId = '';
let groupVideo = false;
const groupPeers = new Map();

export function setCallEventRecorder(fn) {
  callEventRecorder = typeof fn === 'function' ? fn : null;
}

export async function fetchIceServers() {
  if (cachedIceServers && Date.now() - cachedIceAt < 45 * 60_000) {
    return cachedIceServers;
  }
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const token = session?.access_token;
    if (!token || !config.supabaseUrl) return FALLBACK_ICE_SERVERS;
    const resp = await fetch(`${config.supabaseUrl}/functions/v1/turn-credentials`, {
      method: 'GET',
      headers: {
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!resp.ok) return FALLBACK_ICE_SERVERS;
    const json = await resp.json();
    if (Array.isArray(json?.iceServers) && json.iceServers.length) {
      cachedIceServers = json.iceServers;
      cachedIceAt = Date.now();
      return cachedIceServers;
    }
  } catch {
    // Fall back to STUN
  }
  return FALLBACK_ICE_SERVERS;
}

function setNativeCallBridge(active, isVideo) {
  try {
    window.WhisperNative?.setCallActive?.(Boolean(active), Boolean(isVideo));
  } catch {
    // Ignore on web/desktop
  }
}

function removeOverlay() {
  if (callTimer) {
    clearInterval(callTimer);
    callTimer = 0;
  }
  if (disconnectGraceTimer) {
    clearTimeout(disconnectGraceTimer);
    disconnectGraceTimer = 0;
  }
  document.getElementById('webrtc-call-overlay')?.remove();
}

function emitCallHistoryIfNeeded(explicitStatus) {
  if (!currentCallMeta || !callEventRecorder) return;
  const meta = currentCallMeta;
  currentCallMeta = null;
  if (!meta.isInitiator && !explicitStatus) return;
  const duration = callStartedAt ? Math.max(1, Math.round((Date.now() - callStartedAt) / 1000)) : 0;
  const status = explicitStatus || (duration > 0 ? 'completed' : 'missed');
  callEventRecorder({
    conversationId: meta.conversationId,
    peerId: meta.peerId,
    memberIds: meta.memberIds,
    kind: meta.video ? 'video' : 'voice',
    status,
    duration,
  });
}

export function endLiveCall({ notifyPeer = true, status = '' } = {}) {
  setNativeCallBridge(false, false);

  if (groupChannel) {
    if (notifyPeer && groupSelfId) {
      groupChannel.send({
        type: 'broadcast',
        event: 'rtc-mesh-leave',
        payload: { from: groupSelfId },
      }).catch(() => {});
    }
    supabase?.removeChannel(groupChannel);
    groupChannel = null;
    groupConvId = null;
    for (const [, entry] of groupPeers) {
      try { entry.pc.close(); } catch {}
    }
    groupPeers.clear();
  }

  if (notifyPeer && sigChannel && !groupConvId) {
    sigChannel.send({ type: 'broadcast', event: 'rtc-hangup', payload: {} }).catch(() => {});
  }
  if (pc) {
    try { pc.close(); } catch {}
    pc = null;
  }
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }
  remoteStream = null;
  pendingOutgoingOffer = null;
  pendingOutgoingIce = [];
  emitCallHistoryIfNeeded(status);
  callStartedAt = 0;
  removeOverlay();
}

function renderCallOverlay({ chat, video, statusText, isGroup = false }) {
  removeOverlay();
  const el = document.createElement('div');
  el.id = 'webrtc-call-overlay';
  el.className = 'webrtc-call-overlay';
  el.innerHTML = `
    <div class="webrtc-call-stage">
      ${isGroup
        ? '<div id="rtc-group-grid" class="group-call-grid"></div>'
        : `<video id="rtc-remote-video" autoplay playsinline class="${video ? '' : 'hidden'}"></video>
           <audio id="rtc-remote-audio" autoplay></audio>
           <video id="rtc-local-video" autoplay muted playsinline class="webrtc-local-pip ${video ? '' : 'hidden'}"></video>`}
      <div class="webrtc-call-info">
        <div class="webrtc-call-name">${esc(chat?.name || 'Whisper Call')}</div>
        <div class="webrtc-call-status" id="rtc-status">${esc(statusText || 'Connecting…')}</div>
      </div>
      <div class="webrtc-call-controls">
        <button type="button" class="secondary-btn" id="rtc-mute-btn">Mute</button>
        ${video ? '<button type="button" class="secondary-btn" id="rtc-cam-btn">Cam off</button>' : ''}
        <button type="button" class="primary-btn rtc-hangup-btn" id="rtc-hangup-btn">End</button>
      </div>
    </div>
  `;
  document.body.append(el);
  $('#rtc-mute-btn', el).onclick = () => {
    micMuted = !micMuted;
    localStream?.getAudioTracks().forEach((t) => { t.enabled = !micMuted; });
    $('#rtc-mute-btn', el).textContent = micMuted ? 'Unmute' : 'Mute';
  };
  $('#rtc-cam-btn', el)?.addEventListener('click', () => {
    camOff = !camOff;
    localStream?.getVideoTracks().forEach((t) => { t.enabled = !camOff; });
    $('#rtc-cam-btn', el).textContent = camOff ? 'Cam on' : 'Cam off';
  });
  $('#rtc-hangup-btn', el).onclick = () => endLiveCall({ notifyPeer: true });
  return el;
}

function startCallDurationTimer() {
  if (!callStartedAt) callStartedAt = Date.now();
  if (callTimer) clearInterval(callTimer);
  callTimer = setInterval(() => {
    const stEl = document.getElementById('rtc-status');
    const s = Math.floor((Date.now() - callStartedAt) / 1000);
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    if (stEl) stEl.textContent = `${mm}:${ss}`;
  }, 1000);
}

async function createPeer(conversationId, currentUserId, video, { isInitiator = false } = {}) {
  const iceServers = await fetchIceServers();
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: Boolean(video) });
  const peer = new RTCPeerConnection({ iceServers });
  remoteStream = new MediaStream();
  localStream.getTracks().forEach((track) => peer.addTrack(track, localStream));

  const localVid = document.getElementById('rtc-local-video');
  if (localVid && video) localVid.srcObject = localStream;

  peer.ontrack = (ev) => {
    ev.streams[0]?.getTracks().forEach((t) => remoteStream.addTrack(t));
    const rv = document.getElementById('rtc-remote-video');
    const ra = document.getElementById('rtc-remote-audio');
    if (rv && video) rv.srcObject = remoteStream;
    if (ra) ra.srcObject = remoteStream;
  };

  peer.onicecandidate = (ev) => {
    if (ev.candidate && sigChannel) {
      if (isInitiator) pendingOutgoingIce.push(ev.candidate);
      sigChannel.send({
        type: 'broadcast',
        event: 'rtc-ice',
        payload: { from: currentUserId, candidate: ev.candidate },
      }).catch(() => {});
    }
  };

  peer.onconnectionstatechange = () => {
    const stEl = document.getElementById('rtc-status');
    if (peer.connectionState === 'connected') {
      pendingOutgoingOffer = null;
      pendingOutgoingIce = [];
      if (disconnectGraceTimer) {
        clearTimeout(disconnectGraceTimer);
        disconnectGraceTimer = 0;
      }
      startCallDurationTimer();
    } else if (peer.connectionState === 'disconnected') {
      if (stEl) stEl.textContent = 'Reconnecting…';
      if (typeof peer.restartIce === 'function') {
        try {
          peer.restartIce();
          if (isInitiator && sigChannel) {
            void peer.createOffer({ iceRestart: true }).then(async (offer) => {
              await peer.setLocalDescription(offer);
              await sigChannel.send({
                type: 'broadcast',
                event: 'rtc-offer',
                payload: { from: currentUserId, video: Boolean(video), sdp: offer, iceRestart: true },
              });
            }).catch(() => {});
          }
        } catch {}
      }
      if (!disconnectGraceTimer) {
        disconnectGraceTimer = setTimeout(() => {
          disconnectGraceTimer = 0;
          if (pc === peer && (peer.connectionState === 'disconnected' || peer.connectionState === 'failed')) {
            endLiveCall({ notifyPeer: false });
            showToast('Call disconnected');
          }
        }, 5500);
      }
    } else if (peer.connectionState === 'failed') {
      endLiveCall({ notifyPeer: false });
      showToast('Call connection failed');
    }
  };

  pc = peer;
  return peer;
}

export function initWebRtcSignaling(conversationId, currentUserId, onIncomingOffer) {
  if (sigChannel) {
    supabase?.removeChannel(sigChannel);
    sigChannel = null;
    sigConvId = null;
  }
  if (!supabase || !conversationId || !currentUserId) return;
  sigConvId = conversationId;
  sigChannel = supabase
    .channel(`whisper-webrtc-${conversationId}`)
    .on('broadcast', { event: 'rtc-ready' }, async ({ payload }) => {
      if (!payload || payload.from === currentUserId || !pendingOutgoingOffer || !sigChannel) return;
      await sigChannel.send({
        type: 'broadcast',
        event: 'rtc-offer',
        payload: pendingOutgoingOffer,
      }).catch(() => {});
      for (const cand of pendingOutgoingIce) {
        await sigChannel.send({
          type: 'broadcast',
          event: 'rtc-ice',
          payload: { from: currentUserId, candidate: cand },
        }).catch(() => {});
      }
    })
    .on('broadcast', { event: 'rtc-offer' }, async ({ payload }) => {
      if (!payload || payload.from === currentUserId) return;
      if (payload.iceRestart && pc) {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)).catch(() => {});
        const ans = await pc.createAnswer().catch(() => null);
        if (ans) {
          await pc.setLocalDescription(ans).catch(() => {});
          await sigChannel.send({
            type: 'broadcast',
            event: 'rtc-answer',
            payload: { from: currentUserId, sdp: ans },
          }).catch(() => {});
        }
        return;
      }
      onIncomingOffer?.(payload);
    })
    .on('broadcast', { event: 'rtc-answer' }, async ({ payload }) => {
      if (!payload || payload.from === currentUserId || !pc) return;
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)).catch(() => {});
    })
    .on('broadcast', { event: 'rtc-ice' }, async ({ payload }) => {
      if (!payload || payload.from === currentUserId || !pc || !payload.candidate) return;
      await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
    })
    .on('broadcast', { event: 'rtc-hangup' }, () => {
      endLiveCall({ notifyPeer: false });
      showToast('Call ended');
    })
    .subscribe();
}

function updateGroupTile(peerId, label, stream, video) {
  const grid = document.getElementById('rtc-group-grid');
  if (!grid) return;
  let tile = grid.querySelector(`[data-mesh-peer="${CSS.escape(peerId)}"]`);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'group-call-tile';
    tile.dataset.meshPeer = peerId;
    tile.innerHTML = `
      ${video ? '<video autoplay playsinline></video>' : '<audio autoplay></audio>'}
      <span class="group-call-tile-label">${esc(label || 'Member')}</span>
    `;
    grid.append(tile);
  }
  const media = tile.querySelector(video ? 'video' : 'audio');
  if (media && stream && media.srcObject !== stream) {
    media.srcObject = stream;
    if (peerId === groupSelfId && video) media.muted = true;
  }
}

async function ensureGroupMeshPeer(peerId, peerLabel, iceServers, shouldOffer) {
  if (groupPeers.has(peerId) || groupPeers.size >= MAX_MESH_PEERS) return groupPeers.get(peerId)?.pc || null;
  const peer = new RTCPeerConnection({ iceServers });
  const rStream = new MediaStream();
  localStream?.getTracks().forEach((t) => peer.addTrack(t, localStream));
  groupPeers.set(peerId, { pc: peer, stream: rStream, label: peerLabel });

  peer.ontrack = (ev) => {
    ev.streams[0]?.getTracks().forEach((t) => rStream.addTrack(t));
    updateGroupTile(peerId, peerLabel, rStream, groupVideo);
  };
  peer.onicecandidate = (ev) => {
    if (ev.candidate && groupChannel) {
      groupChannel.send({
        type: 'broadcast',
        event: 'rtc-mesh-ice',
        payload: { from: groupSelfId, to: peerId, candidate: ev.candidate },
      }).catch(() => {});
    }
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'connected') startCallDurationTimer();
    if (peer.connectionState === 'failed' || peer.connectionState === 'closed') {
      document.querySelector(`[data-mesh-peer="${CSS.escape(peerId)}"]`)?.remove();
      groupPeers.delete(peerId);
    }
  };

  if (shouldOffer && groupChannel) {
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await groupChannel.send({
      type: 'broadcast',
      event: 'rtc-mesh-offer',
      payload: { from: groupSelfId, to: peerId, sdp: offer },
    });
  }
  return peer;
}

export async function startGroupMeshCall({ chat, currentUserId, currentUserName, video = false }) {
  if (!chat?.id || !supabase) return;
  try {
    micMuted = false;
    camOff = false;
    groupConvId = chat.id;
    groupSelfId = currentUserId;
    groupVideo = Boolean(video);
    currentCallMeta = {
      conversationId: chat.id,
      peerId: '',
      memberIds: chat.memberIds || [],
      video: groupVideo,
      isInitiator: true,
    };

    const iceServers = await fetchIceServers();
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: groupVideo });
    renderCallOverlay({ chat, video: groupVideo, statusText: 'Joining group call…', isGroup: true });
    setNativeCallBridge(true, groupVideo);
    updateGroupTile(currentUserId, currentUserName || 'You', localStream, groupVideo);

    const memberNames = new Map((chat.members || []).map((m) => [m.id, m.name || m.username || 'Member']));

    groupChannel = supabase
      .channel(`whisper-group-call-${chat.id}`)
      .on('broadcast', { event: 'rtc-mesh-join' }, async ({ payload }) => {
        if (!payload?.from || payload.from === currentUserId) return;
        const shouldOffer = currentUserId < payload.from;
        await ensureGroupMeshPeer(payload.from, payload.name || memberNames.get(payload.from) || 'Member', iceServers, shouldOffer);
      })
      .on('broadcast', { event: 'rtc-mesh-offer' }, async ({ payload }) => {
        if (!payload || payload.to !== currentUserId || payload.from === currentUserId) return;
        const peer = await ensureGroupMeshPeer(payload.from, memberNames.get(payload.from) || 'Member', iceServers, false);
        if (!peer) return;
        await peer.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const ans = await peer.createAnswer();
        await peer.setLocalDescription(ans);
        await groupChannel.send({
          type: 'broadcast',
          event: 'rtc-mesh-answer',
          payload: { from: currentUserId, to: payload.from, sdp: ans },
        });
      })
      .on('broadcast', { event: 'rtc-mesh-answer' }, async ({ payload }) => {
        if (!payload || payload.to !== currentUserId) return;
        const entry = groupPeers.get(payload.from);
        if (entry) await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)).catch(() => {});
      })
      .on('broadcast', { event: 'rtc-mesh-ice' }, async ({ payload }) => {
        if (!payload || payload.to !== currentUserId || !payload.candidate) return;
        const entry = groupPeers.get(payload.from);
        if (entry) await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
      })
      .on('broadcast', { event: 'rtc-mesh-leave' }, ({ payload }) => {
        if (!payload?.from) return;
        const entry = groupPeers.get(payload.from);
        if (entry) {
          try { entry.pc.close(); } catch {}
          groupPeers.delete(payload.from);
        }
        document.querySelector(`[data-mesh-peer="${CSS.escape(payload.from)}"]`)?.remove();
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          groupChannel.send({
            type: 'broadcast',
            event: 'rtc-mesh-join',
            payload: { from: currentUserId, name: currentUserName || 'Member' },
          }).catch(() => {});
        }
      });
  } catch (err) {
    endLiveCall({ notifyPeer: false });
    showToast(err?.name === 'NotAllowedError' ? 'Microphone/camera permission denied' : 'Could not join group call');
  }
}

export async function signalCallReady(conversationId, currentUserId) {
  if (!supabase || !conversationId || !currentUserId) return;
  const targetCh = sigChannel && sigConvId === conversationId ? sigChannel : supabase.channel(`whisper-webrtc-${conversationId}`);
  const sendReady = () => targetCh.send({ type: 'broadcast', event: 'rtc-ready', payload: { from: currentUserId } }).catch(() => {});
  if (targetCh.state === 'joined') {
    await sendReady();
    return;
  }
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    targetCh.subscribe((st) => {
      if (st === 'SUBSCRIBED') finish();
    });
    setTimeout(finish, 2500);
  });
  await sendReady();
}

export async function declineIncomingCall(conversationId) {
  if (!supabase || !conversationId) return;
  const targetCh = sigChannel && sigConvId === conversationId ? sigChannel : supabase.channel(`whisper-webrtc-${conversationId}`);
  await targetCh.send({ type: 'broadcast', event: 'rtc-hangup', payload: {} }).catch(() => {});
}

export async function startLiveCall({ chat, currentUserId, currentUserName = '', video = false }) {
  if (chat?.isGroup) {
    return startGroupMeshCall({ chat, currentUserId, currentUserName, video });
  }
  if (!chat?.id || !sigChannel || sigConvId !== chat.id) {
    showToast('Open the chat first to start a live call');
    return;
  }
  try {
    micMuted = false;
    camOff = false;
    pendingOutgoingIce = [];
    currentCallMeta = {
      conversationId: chat.id,
      peerId: chat.peerId || '',
      memberIds: chat.memberIds || [],
      video: Boolean(video),
      isInitiator: true,
    };
    renderCallOverlay({ chat, video, statusText: 'Calling…' });
    setNativeCallBridge(true, Boolean(video));
    const peer = await createPeer(chat.id, currentUserId, video, { isInitiator: true });
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    pendingOutgoingOffer = { from: currentUserId, video: Boolean(video), sdp: offer };
    await sigChannel.send({
      type: 'broadcast',
      event: 'rtc-offer',
      payload: pendingOutgoingOffer,
    });
  } catch (err) {
    endLiveCall({ notifyPeer: false });
    showToast(err?.name === 'NotAllowedError' ? 'Microphone/camera permission denied' : 'Could not start call');
  }
}

export async function acceptLiveCall({ chat, currentUserId, offer, video = false }) {
  if (!chat?.id || !offer || !sigChannel) return;
  try {
    micMuted = false;
    camOff = false;
    currentCallMeta = {
      conversationId: chat.id,
      peerId: chat.peerId || '',
      memberIds: chat.memberIds || [],
      video: Boolean(video),
      isInitiator: false,
    };
    renderCallOverlay({ chat, video, statusText: 'Connecting…' });
    setNativeCallBridge(true, Boolean(video));
    const peer = await createPeer(chat.id, currentUserId, video, { isInitiator: false });
    await peer.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    await sigChannel.send({
      type: 'broadcast',
      event: 'rtc-answer',
      payload: { from: currentUserId, sdp: answer },
    });
  } catch (err) {
    endLiveCall({ notifyPeer: false });
    showToast(err?.name === 'NotAllowedError' ? 'Microphone/camera permission denied' : 'Could not answer call');
  }
}
