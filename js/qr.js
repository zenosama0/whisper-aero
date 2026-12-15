import { supabase } from './config.js?v=61';
import { exportKeyringForDeviceLink, importKeyringFromDeviceLink } from './e2ee.js?v=61';
import { $, esc, showToast } from './utils.js?v=61';

// Minimal ISO/IEC 18004 Byte-mode QR Code encoder (Versions 1..6, EC Level L)
const QR_CAP_L = [
  null,
  { size: 21, dataCodewords: 19, ecCodewords: 7, align: [] },
  { size: 25, dataCodewords: 34, ecCodewords: 10, align: [6, 18] },
  { size: 29, dataCodewords: 55, ecCodewords: 15, align: [6, 22] },
  { size: 33, dataCodewords: 80, ecCodewords: 20, align: [6, 26] },
  { size: 37, dataCodewords: 108, ecCodewords: 26, align: [6, 30] },
  { size: 41, dataCodewords: 136, ecCodewords: 18, blocks: 2, align: [6, 34] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data, 0);
  for (let i = 0; i < data.length; i += 1) {
    const coef = res[i];
    if (coef === 0) continue;
    for (let j = 0; j < gen.length; j += 1) {
      res[i + j] ^= gfMul(gen[j], coef);
    }
  }
  return res.slice(data.length);
}

function encodeDataCodewords(bytes, totalData) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  for (let i = 0; i < 4 && bits.length < totalData * 8; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j += 1) v = (v << 1) | bits[i + j];
    codewords.push(v);
  }
  const pads = [0xec, 0x11];
  let p = 0;
  while (codewords.length < totalData) {
    codewords.push(pads[p % 2]);
    p += 1;
  }
  return new Uint8Array(codewords);
}

function bchFormat(data5) {
  let d = data5 << 10;
  const g = 0x537;
  for (let i = 14; i >= 10; i -= 1) {
    if ((d >>> i) & 1) d ^= g << (i - 10);
  }
  return ((data5 << 10) | d) ^ 0x5412;
}

export function encodeQrMatrix(text) {
  const utf8 = new TextEncoder().encode(String(text || ''));
  let ver = 1;
  while (ver <= 6 && utf8.length + 2 > QR_CAP_L[ver].dataCodewords) ver += 1;
  if (ver > 6) throw new Error('QR payload too large');

  const spec = QR_CAP_L[ver];
  const n = spec.size;
  const mat = Array.from({ length: n }, () => new Int8Array(n).fill(-1));
  const reserved = Array.from({ length: n }, () => new Uint8Array(n));

  const setFixed = (r, c, val) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    mat[r][c] = val ? 1 : 0;
    reserved[r][c] = 1;
  };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inBorder = dr === -1 || dr === 7 || dc === -1 || dc === 7;
        const isRing = !inBorder && (dr === 0 || dr === 6 || dc === 0 || dc === 6);
        const isCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFixed(r, c, isRing || isCore ? 1 : 0);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  if (spec.align.length >= 2) {
    const ar = spec.align[1];
    const ac = spec.align[1];
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        const val = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0) ? 1 : 0;
        setFixed(ar + dr, ac + dc, val);
      }
    }
  }

  for (let i = 8; i < n - 8; i += 1) {
    setFixed(6, i, i % 2 === 0 ? 1 : 0);
    setFixed(i, 6, i % 2 === 0 ? 1 : 0);
  }
  setFixed(n - 8, 8, 1);

  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][n - 1 - i] = 1;
    if (i < 7) reserved[n - 1 - i][8] = 1;
  }

  const dataCw = encodeDataCodewords(utf8, spec.dataCodewords);
  const blocks = spec.blocks || 1;
  let allCw;
  if (blocks === 1) {
    const ec = rsRemainder(dataCw, spec.ecCodewords);
    allCw = new Uint8Array(dataCw.length + ec.length);
    allCw.set(dataCw, 0);
    allCw.set(ec, dataCw.length);
  } else {
    const half = Math.floor(dataCw.length / 2);
    const d1 = dataCw.slice(0, half);
    const d2 = dataCw.slice(half);
    const e1 = rsRemainder(d1, spec.ecCodewords);
    const e2 = rsRemainder(d2, spec.ecCodewords);
    allCw = [];
    for (let i = 0; i < Math.max(d1.length, d2.length); i += 1) {
      if (i < d1.length) allCw.push(d1[i]);
      if (i < d2.length) allCw.push(d2[i]);
    }
    for (let i = 0; i < spec.ecCodewords; i += 1) {
      allCw.push(e1[i], e2[i]);
    }
    allCw = new Uint8Array(allCw);
  }

  const bitStream = [];
  for (const byte of allCw) {
    for (let b = 7; b >= 0; b -= 1) bitStream.push((byte >>> b) & 1);
  }

  let bitIdx = 0;
  let dir = -1;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < n; step += 1) {
      const row = dir === -1 ? n - 1 - step : step;
      for (const c of [col, col - 1]) {
        if (reserved[row][c]) continue;
        const bit = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
        const mask = ((row + c) % 2) === 0 ? 1 : 0; // Mask 0
        mat[row][c] = bit ^ mask;
      }
    }
    dir = -dir;
  }

  const fmt = bchFormat((0b01 << 3) | 0); // EC L (01), Mask 0 (000)
  for (let i = 0; i < 15; i += 1) {
    const bit = (fmt >>> i) & 1;
    if (i < 6) mat[8][i] = bit;
    else if (i < 8) mat[8][i + 1] = bit;
    else mat[n - 15 + i][8] = bit;

    if (i < 8) mat[n - 1 - i][8] = bit;
    else if (i < 9) mat[8][15 - i] = bit;
    else mat[8][15 - i] = bit;
  }
  mat[8][7] = (fmt >>> 6) & 1;
  mat[8][8] = (fmt >>> 7) & 1;
  mat[7][8] = (fmt >>> 8) & 1;

  return mat;
}

export function renderQrSvg(text, { dark = '#111817', light = '#ffffff' } = {}) {
  const mat = encodeQrMatrix(text);
  const n = mat.length;
  const q = 4;
  const total = n + q * 2;
  let paths = '';
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (mat[r][c] === 1) {
        paths += `M${c + q},${r + q}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Device link QR code"><rect width="${total}" height="${total}" fill="${light}"/><path d="${paths}" fill="${dark}"/></svg>`;
}

function toB64Url(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromB64Url(str) {
  const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveLinkAesKey(privateKey, peerPubJwk, sessionId) {
  const peerKey = await crypto.subtle.importKey(
    'jwk',
    peerPubJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: peerKey }, privateKey, 256);
  const base = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(sessionId),
      info: new TextEncoder().encode('whisper-qr-link-v1'),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function openDeviceLinkModal({ openModal, closeModal, onKeysLinked }) {
  if (!supabase || !crypto?.subtle) {
    showToast('Device linking requires a secure connection');
    return;
  }

  let activeChannel = null;
  const cleanup = () => {
    if (activeChannel) {
      supabase.removeChannel(activeChannel);
      activeChannel = null;
    }
  };

  openModal(`
    <h2>Link another device</h2>
    <p class="muted-note">Transfer your full E2EE key ring peer-to-peer so another phone or desktop unlocks your chat history without typing a passphrase.</p>
    <div class="expr-tabs" style="margin-top:8px">
      <button type="button" class="expr-tab-btn active" id="qr-tab-show">Receive keys (Show QR)</button>
      <button type="button" class="expr-tab-btn" id="qr-tab-send">Send keys (Paste/Scan)</button>
    </div>
    <div id="qr-panel-show">
      <div class="qr-box-wrap" id="qr-svg-box">Generating pairing QR…</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <span class="qr-sas-pill" id="qr-sas-code">Code: ----</span>
        <button type="button" class="secondary-btn" id="qr-copy-code">Copy pairing link</button>
      </div>
      <p class="muted-note" id="qr-recv-status" style="margin-top:8px">Waiting for your primary device…</p>
    </div>
    <div id="qr-panel-send" class="hidden" style="margin-top:10px">
      <label class="field-label" for="qr-paste-input">Paste pairing link from the new device</label>
      <textarea id="qr-paste-input" rows="3" placeholder="whisper-link:v1:..."></textarea>
      <div class="modal-actions" style="margin-top:10px">
        ${typeof window !== 'undefined' && 'BarcodeDetector' in window ? '<button type="button" class="secondary-btn" id="qr-scan-btn">Scan QR</button>' : ''}
        <button type="button" class="primary-btn" id="qr-send-btn">Send key ring</button>
      </div>
      <p class="muted-note" id="qr-send-status" style="margin-top:8px"></p>
    </div>
    <div class="modal-actions" style="margin-top:12px">
      <button type="button" class="secondary-btn" value="cancel" id="qr-close-btn">Close</button>
    </div>
  `);

  $('#qr-close-btn').onclick = () => {
    cleanup();
    closeModal();
  };

  const sessionId = crypto.randomUUID().slice(0, 12);
  const ephem = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pubJwk = await crypto.subtle.exportKey('jwk', ephem.publicKey);
  const linkUri = `whisper-link:v1:${sessionId}:${pubJwk.x}:${pubJwk.y}`;
  const sasDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(linkUri));
  const sasNum = String(new DataView(sasDigest).getUint32(0) % 1000000).padStart(6, '0');

  $('#qr-svg-box').innerHTML = renderQrSvg(linkUri);
  $('#qr-sas-code').textContent = `Verify: ${sasNum.slice(0, 3)}-${sasNum.slice(3)}`;
  $('#qr-copy-code').onclick = async () => {
    try {
      await navigator.clipboard.writeText(linkUri);
      showToast('Pairing link copied');
    } catch {
      showToast('Could not copy link');
    }
  };

  activeChannel = supabase
    .channel(`whisper-keylink-${sessionId}`)
    .on('broadcast', { event: 'keyring-transfer' }, async ({ payload }) => {
      try {
        if (!payload?.px || !payload?.py || !payload?.iv || !payload?.ct) return;
        const senderPub = { kty: 'EC', crv: 'P-256', x: payload.px, y: payload.py, ext: true };
        const aesKey = await deriveLinkAesKey(ephem.privateKey, senderPub, sessionId);
        const plainBuf = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: fromB64Url(payload.iv) },
          aesKey,
          fromB64Url(payload.ct),
        );
        const bundle = JSON.parse(new TextDecoder().decode(plainBuf));
        await importKeyringFromDeviceLink(bundle);
        $('#qr-recv-status').textContent = 'Linked! Historical chat keys unlocked.';
        showToast('Device linked · chat history unlocked');
        onKeysLinked?.();
      } catch {
        $('#qr-recv-status').textContent = 'Could not decrypt key transfer.';
      }
    })
    .subscribe();

  $('#qr-tab-show').onclick = () => {
    $('#qr-tab-show').classList.add('active');
    $('#qr-tab-send').classList.remove('active');
    $('#qr-panel-show').classList.remove('hidden');
    $('#qr-panel-send').classList.add('hidden');
  };
  $('#qr-tab-send').onclick = () => {
    $('#qr-tab-send').classList.add('active');
    $('#qr-tab-show').classList.remove('active');
    $('#qr-panel-send').classList.remove('hidden');
    $('#qr-panel-show').classList.add('hidden');
  };

  $('#qr-send-btn').onclick = async () => {
    const raw = ($('#qr-paste-input').value || '').trim();
    const parts = raw.split(':');
    if (parts.length < 5 || parts[0] !== 'whisper-link' || parts[1] !== 'v1') {
      showToast('Enter a valid whisper-link:v1:... code');
      return;
    }
    const [, , targetSid, tx, ty] = parts;
    try {
      $('#qr-send-status').textContent = 'Encrypting and sending key ring…';
      const bundle = await exportKeyringForDeviceLink();
      const senderPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      const senderPub = await crypto.subtle.exportKey('jwk', senderPair.publicKey);
      const targetPub = { kty: 'EC', crv: 'P-256', x: tx, y: ty, ext: true };
      const aesKey = await deriveLinkAesKey(senderPair.privateKey, targetPub, targetSid);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        aesKey,
        new TextEncoder().encode(JSON.stringify(bundle)),
      );
      const sendCh = supabase.channel(`whisper-keylink-${targetSid}`);
      await new Promise((resolve) => {
        sendCh.subscribe((st) => {
          if (st === 'SUBSCRIBED') resolve();
        });
        setTimeout(resolve, 2500);
      });
      await sendCh.send({
        type: 'broadcast',
        event: 'keyring-transfer',
        payload: { px: senderPub.x, py: senderPub.y, iv: toB64Url(iv), ct: toB64Url(ct) },
      });
      supabase.removeChannel(sendCh);
      $('#qr-send-status').textContent = 'Key ring sent! Check the new device.';
      showToast('Key ring sent to new device');
    } catch (err) {
      $('#qr-send-status').textContent = esc(err?.message || 'Could not send key ring');
    }
  };
}
