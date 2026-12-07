import { supabase } from './config.js?v=50';
import { $, esc, showToast } from './utils.js?v=50';

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

let sigChannel = null;
let sigConvId = null;
let pc = null;
let localStream = null;
let remoteStream = null;
let callTimer = 0;
let callStartedAt = 0;
let micMuted = false;
let camOff = false;

function removeOverlay() {
  if (callTimer) {
    clearInterval(callTimer);
    callTimer = 0;
  }
  document.getElementById('webrtc-call-overlay')?.remove();
}

export function endLiveCall({ notifyPeer = true } = {}) {
  if (notifyPeer && sigChannel) {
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
  removeOverlay();
}

function renderCallOverlay({ chat, video, statusText }) {
  removeOverlay();
  const el = document.createElement('div');
  el.id = 'webrtc-call-overlay';
  el.className = 'webrtc-call-overlay';
  el.innerHTML = `
    <div class="webrtc-call-stage">
      <video id="rtc-remote-video" autoplay playsinline class="${video ? '' : 'hidden'}"></video>
      <audio id="rtc-remote-audio" autoplay></audio>
      <video id="rtc-local-video" autoplay muted playsinline class="webrtc-local-pip ${video ? '' : 'hidden'}"></video>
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

async function createPeer(conversationId, currentUserId, video) {
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: Boolean(video) });
  const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS });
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
      callStartedAt = Date.now();
      if (callTimer) clearInterval(callTimer);
      callTimer = setInterval(() => {
        const s = Math.floor((Date.now() - callStartedAt) / 1000);
        const mm = String(Math.floor(s / 60)).padStart(2, '0');
        const ss = String(s % 60).padStart(2, '0');
        if (stEl) stEl.textContent = `${mm}:${ss}`;
      }, 1000);
    } else if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') {
      endLiveCall({ notifyPeer: false });
      showToast('Call disconnected');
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
    .on('broadcast', { event: 'rtc-offer' }, ({ payload }) => {
      if (!payload || payload.from === currentUserId) return;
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

export async function startLiveCall({ chat, currentUserId, video = false }) {
  if (!chat?.id || !sigChannel || sigConvId !== chat.id) {
    showToast('Open the chat first to start a live call');
    return;
  }
  try {
    micMuted = false;
    camOff = false;
    renderCallOverlay({ chat, video, statusText: 'Calling…' });
    const peer = await createPeer(chat.id, currentUserId, video);
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await sigChannel.send({
      type: 'broadcast',
      event: 'rtc-offer',
      payload: { from: currentUserId, video: Boolean(video), sdp: offer },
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
    renderCallOverlay({ chat, video, statusText: 'Connecting…' });
    const peer = await createPeer(chat.id, currentUserId, video);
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
