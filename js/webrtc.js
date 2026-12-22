import { config, supabase } from './config.js?v=76';
import { setNativeCallSpeaker } from './native.js?v=76';
import { $, esc, safeImageUrl, showToast } from './utils.js?v=76';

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
let speakerOn = false;
let callMinimized = false;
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
  callMinimized = false;
  document.getElementById('webrtc-call-overlay')?.remove();
  document.getElementById('webrtc-call-pill')?.remove();
}

function setCallStatusText(text, { ringing = false } = {}) {
  const stEl = document.getElementById('rtc-status');
  const pillSt = document.getElementById('rtc-pill-status');
  if (stEl) {
    stEl.textContent = text;
    stEl.classList.toggle('is-ringing', Boolean(ringing));
  }
  if (pillSt) pillSt.textContent = text;
}

function setCallMinimized(minimized) {
  callMinimized = Boolean(minimized);
  const overlay = document.getElementById('webrtc-call-overlay');
  const pill = document.getElementById('webrtc-call-pill');
  if (overlay) overlay.classList.toggle('is-minimized', callMinimized);
  if (pill) pill.classList.toggle('hidden', !callMinimized);
}

const RTC_ICONS = {
  chevronDown: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
  micOn: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>',
  micOff: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" x2="22" y1="2" y2="22"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><line x1="12" x2="12" y1="19" y2="22"/></svg>',
  speakerOn: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
  earpiece: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="16" x2="21" y1="9" y2="15"/><line x1="21" x2="16" y1="9" y2="15"/></svg>',
  camOn: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 8-6 4 6 4V8Z"/><rect width="14" height="12" x="2" y="6" rx="2" ry="2"/></svg>',
  camOff: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.66 6H14a2 2 0 0 1 2 2v2.34l1 1L22 8v8"/><path d="M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2l10 10Z"/><line x1="2" x2="22" y1="2" y2="22"/></svg>',
  endCall: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="22" x2="2" y1="2" y2="22"/></svg>',
};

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
  speakerOn = Boolean(video);
  setNativeCallSpeaker(speakerOn);
  const peerName = chat?.name || 'Whisper Call';
  const safeAvatar = safeImageUrl(chat?.avatar);
  const initial = (peerName.trim().charAt(0) || 'W').toUpperCase();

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
      <div class="webrtc-call-top">
        <button type="button" class="rtc-icon-btn rtc-minimize-btn" id="rtc-minimize-btn" aria-label="Minimize call" title="Minimize call">${RTC_ICONS.chevronDown}</button>
        <span></span>
      </div>
      <div class="webrtc-call-center">
        ${!video && !isGroup ? `<div class="webrtc-call-avatar">${safeAvatar ? `<img src="${esc(safeAvatar)}" alt="">` : esc(initial)}</div>` : ''}
        <div class="webrtc-call-info">
          <div class="webrtc-call-name">${esc(peerName)}</div>
          <div class="webrtc-call-status" id="rtc-status">${esc(statusText || 'Connecting…')}</div>
        </div>
      </div>
      <div class="webrtc-call-controls">
        <button type="button" class="rtc-icon-btn" id="rtc-mute-btn" aria-label="Mute microphone" aria-pressed="false" title="Mute">${RTC_ICONS.micOn}</button>
        <button type="button" class="rtc-icon-btn${speakerOn ? ' is-active' : ''}" id="rtc-speaker-btn" aria-label="${speakerOn ? 'Switch to earpiece' : 'Switch to speaker'}" aria-pressed="${speakerOn ? 'true' : 'false'}" title="${speakerOn ? 'Speaker on' : 'Earpiece'}">${speakerOn ? RTC_ICONS.speakerOn : RTC_ICONS.earpiece}</button>
        ${video ? `<button type="button" class="rtc-icon-btn" id="rtc-cam-btn" aria-label="Turn camera off" aria-pressed="false" title="Camera">${RTC_ICONS.camOn}</button>` : ''}
        <button type="button" class="rtc-icon-btn rtc-hangup-btn" id="rtc-hangup-btn" aria-label="End call" title="End call">${RTC_ICONS.endCall}</button>
      </div>
    </div>
  `;
  document.body.append(el);

  const pill = document.createElement('div');
  pill.id = 'webrtc-call-pill';
  pill.className = 'webrtc-call-pill hidden';
  pill.innerHTML = `
    <button type="button" class="webrtc-pill-expand" id="rtc-pill-expand" aria-label="Return to call">
      <span class="webrtc-pill-dot" aria-hidden="true"></span>
      <span>${esc(peerName)}</span>
      <span id="rtc-pill-status">${esc(statusText || 'Connecting…')}</span>
    </button>
    <button type="button" class="webrtc-pill-btn" id="rtc-pill-mute" aria-label="Mute microphone" aria-pressed="false">${RTC_ICONS.micOn}</button>
    <button type="button" class="webrtc-pill-btn is-end" id="rtc-pill-end" aria-label="End call">${RTC_ICONS.endCall}</button>
  `;
  document.body.append(pill);

  const syncMuteUi = () => {
    const muteBtn = $('#rtc-mute-btn', el);
    const pillMute = $('#rtc-pill-mute', pill);
    [muteBtn, pillMute].forEach((b) => {
      if (!b) return;
      b.innerHTML = micMuted ? RTC_ICONS.micOff : RTC_ICONS.micOn;
      b.classList.toggle('is-active', micMuted);
      b.setAttribute('aria-pressed', micMuted ? 'true' : 'false');
      b.setAttribute('aria-label', micMuted ? 'Unmute microphone' : 'Mute microphone');
    });
  };

  const toggleMute = () => {
    micMuted = !micMuted;
    localStream?.getAudioTracks().forEach((t) => { t.enabled = !micMuted; });
    syncMuteUi();
  };

  $('#rtc-mute-btn', el).onclick = toggleMute;
  $('#rtc-pill-mute', pill).onclick = toggleMute;

  $('#rtc-speaker-btn', el).onclick = () => {
    speakerOn = !speakerOn;
    setNativeCallSpeaker(speakerOn);
    const spBtn = $('#rtc-speaker-btn', el);
    if (spBtn) {
      spBtn.innerHTML = speakerOn ? RTC_ICONS.speakerOn : RTC_ICONS.earpiece;
      spBtn.classList.toggle('is-active', speakerOn);
      spBtn.setAttribute('aria-pressed', speakerOn ? 'true' : 'false');
      spBtn.setAttribute('aria-label', speakerOn ? 'Switch to earpiece' : 'Switch to speaker');
      spBtn.title = speakerOn ? 'Speaker on' : 'Earpiece';
    }
    const audioEl = document.getElementById('rtc-remote-audio');
    if (audioEl && typeof audioEl.setSinkId === 'function' && !speakerOn) {
      audioEl.setSinkId('').catch(() => {});
    }
  };

  $('#rtc-cam-btn', el)?.addEventListener('click', () => {
    camOff = !camOff;
    localStream?.getVideoTracks().forEach((t) => { t.enabled = !camOff; });
    const camBtn = $('#rtc-cam-btn', el);
    if (camBtn) {
      camBtn.innerHTML = camOff ? RTC_ICONS.camOff : RTC_ICONS.camOn;
      camBtn.classList.toggle('is-active', camOff);
      camBtn.setAttribute('aria-pressed', camOff ? 'true' : 'false');
      camBtn.setAttribute('aria-label', camOff ? 'Turn camera on' : 'Turn camera off');
    }
  });

  $('#rtc-minimize-btn', el).onclick = () => setCallMinimized(true);
  $('#rtc-pill-expand', pill).onclick = () => setCallMinimized(false);
  $('#rtc-hangup-btn', el).onclick = () => endLiveCall({ notifyPeer: true });
  $('#rtc-pill-end', pill).onclick = () => endLiveCall({ notifyPeer: true });
  return el;
}

function startCallDurationTimer() {
  if (!callStartedAt) callStartedAt = Date.now();
  if (callTimer) clearInterval(callTimer);
  callTimer = setInterval(() => {
    const s = Math.floor((Date.now() - callStartedAt) / 1000);
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    setCallStatusText(`${mm}:${ss}`);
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
      setCallStatusText('Reconnecting…');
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
    .on('broadcast', { event: 'rtc-ringing' }, ({ payload }) => {
      if (!payload || payload.from === currentUserId) return;
      if (!callStartedAt && pc) {
        setCallStatusText('Ringing…', { ringing: true });
      }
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

export async function signalCallRinging(conversationId, currentUserId) {
  if (!supabase || !conversationId || !currentUserId) return;
  const targetCh = sigChannel && sigConvId === conversationId ? sigChannel : supabase.channel(`whisper-webrtc-${conversationId}`);
  const sendRing = () => targetCh.send({ type: 'broadcast', event: 'rtc-ringing', payload: { from: currentUserId } }).catch(() => {});
  if (targetCh.state === 'joined') {
    await sendRing();
    return;
  }
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    targetCh.subscribe((st) => {
      if (st === 'SUBSCRIBED') finish();
    });
    setTimeout(finish, 2000);
  });
  await sendRing();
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
