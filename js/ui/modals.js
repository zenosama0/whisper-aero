import { openDeviceLinkModal } from '../qr.js?v=78';
import * as api from '../api.js?v=78';
import {
  getE2eeStatus,
  resetE2eeKeys,
  saveEncryptedKeyBackup,
  unlockWithPassphrase,
} from '../e2ee.js?v=78';
import { searchEmojis } from '../emoji.js?v=78';
import { getPetTypeDef, renderPetSpriteHtml } from '../pet-sprites.js?v=78';
import { openStreakPetPage } from './pet.js?v=78';
import {
  getNativeAppVersion,
  getNativeCapabilities,
  getNativeShizukuStatus,
  isNativeAndroid,
  isNativeWindows,
  openNativeBubbleSettings,
  openNativeNotificationSettings,
  requestIgnoreBatteryOptimizations,
  requestNativeNotifications,
  requestNativeShizukuPermission,
  sendNativeTestNotification,
  setNativeBackgroundSync,
  setNativeShizukuUpdateEnabled,
  setWindowsMinimizeToTray,
  setWindowsStartup,
} from '../native.js?v=78';
import {
  BUILT_IN_THEMES,
  CHAT_THEME_PRESETS,
  DEFAULT_DOUBLE_TAP_EMOJI,
  DEFAULT_REACTION_PALETTE,
  FEATURE_FLAG_PHASES,
  FEATURE_FLAGS,
  deleteCustomTheme,
  getDisplayName,
  getEffectiveChatTheme,
  isFlagEnabled,
  resetChatTheme,
  resetFeatureFlags,
  resetPerChatTheme,
  saveCustomTheme,
  setChatTheme,
  setDoubleTapEmoji,
  setDevNumberOption,
  setDevOption,
  resetDevGlassOptions,
  setFeatureFlag,
  setFriendNickname,
  setFrostedGlass,
  setLiquidGlass,
  setPerChatTheme,
  setReactionPalette,
  state,
} from '../state.js?v=78';
import { $, avatarMarkup, closeModal, esc, openModal, popUiLayer, pushUiLayer, safeImageUrl, sanitizeFieldText, showToast } from '../utils.js?v=78';
import {
  hasAppLockPin,
  openAppLockSetupModal,
  openFoldersManagerModal,
  openImportChatModal,
  openStarredMessagesModal,
} from '../features.js?v=78';
import { renderChats, selectChat } from './chat.js?v=78';

export const HOME_TABS = ['chats', 'requests', 'people', 'settings'];
let activeHomeTab = 'chats';
let peoplePanelRendered = false;
let settingsPanelRendered = false;
let settingsHandlersCache = null;

const PANEL_CONFIGS = {
  requests: { pageId: '#requests-page', tabId: '#requests-tab' },
  people: { pageId: '#people-page', tabId: '#contacts-tab' },
  settings: { pageId: '#settings-page', tabId: '#settings-open' },
};

let lastRequestsTab = 'incoming';
let lastRefreshCb = null;

export function getActiveHomeTab() {
  return activeHomeTab;
}

export function getActiveWorkspacePanel() {
  if (activeHomeTab !== 'chats') return activeHomeTab;
  for (const [key, cfg] of Object.entries(PANEL_CONFIGS)) {
    const el = $(cfg.pageId);
    if (el && !el.classList.contains('hidden')) return key;
  }
  return null;
}

function syncHomePagerTrack(tabKey) {
  const track = $('#home-pager-track');
  if (!track) return;
  const idx = Math.max(0, HOME_TABS.indexOf(tabKey));
  if (window.innerWidth <= 700) {
    track.style.transform = `translate3d(-${idx * 25}%, 0, 0)`;
  } else {
    track.style.transform = '';
  }
}

export function setHomeTab(tabKey, { fromPop = false } = {}) {
  const next = HOME_TABS.includes(tabKey) ? tabKey : 'chats';
  const prev = activeHomeTab;
  activeHomeTab = next;

  $('#chats-tab')?.classList.toggle('selected', next === 'chats');
  Object.entries(PANEL_CONFIGS).forEach(([k, cfg]) => {
    const el = $(cfg.pageId);
    const tab = $(cfg.tabId);
    const active = k === next;
    el?.classList.toggle('hidden', !active);
    tab?.classList.toggle('selected', active);
  });

  $('.workspace')?.classList.toggle('panel-open', next !== 'chats');
  $('.workspace')?.classList.toggle('settings-open', next === 'settings');
  document.querySelectorAll('[data-m3-tab]').forEach((el) => {
    el.classList.toggle('selected', el.dataset.m3Tab === next);
  });
  document.querySelectorAll('[data-ios-tab]').forEach((el) => {
    el.classList.toggle('selected', el.dataset.iosTab === next);
  });
  $('#ios-nav-chats')?.classList.toggle('hidden', next === 'chats');
  $('#discord-add-friends-btn')?.classList.toggle('selected', next === 'people');
  syncHomePagerTrack(next);

  if (!fromPop) {
    if (prev === 'chats' && next !== 'chats') {
      pushUiLayer(next);
    } else if (prev !== 'chats' && next === 'chats') {
      popUiLayer();
    }
  }
}

function activateWorkspacePanel(key) {
  setHomeTab(key);
}

export function closeWorkspacePanel(fromPop = false) {
  if (activeHomeTab === 'chats') return;
  setHomeTab('chats', { fromPop });
}

export function closeAvatarLightbox(fromPop = false) {
  const existing = document.querySelector('dialog.avatar-lightbox-dialog');
  if (!existing) return;
  existing.dataset.closingFromPop = fromPop ? '1' : '';
  if (existing.open) existing.close();
  existing.remove();
  if (!fromPop) popUiLayer();
}

export function openAvatarLightbox(person) {
  if (!person) return;
  closeAvatarLightbox(true);
  pushUiLayer('avatar');

  const dialog = document.createElement('dialog');
  dialog.className = 'avatar-lightbox-dialog';
  dialog.innerHTML = `
    <div class="avatar-lightbox-card">
      <button type="button" class="avatar-lightbox-close" aria-label="Close photo">×</button>
      <div class="avatar-lightbox-media">
        ${person.avatar
          ? `<img src="${esc(person.avatar)}" alt="${esc(person.name || '')}">`
          : `<div class="avatar-lightbox-fallback" style="background:${esc(person.color || '#dce8e2')}">${esc(person.initial || (person.name || '?').slice(0, 2).toUpperCase())}</div>`}
      </div>
      <div class="avatar-lightbox-caption">
        <strong>${esc(person.name || 'Whisper user')}</strong>
        ${person.username ? `<small>@${esc(person.username)}</small>` : ''}
      </div>
    </div>
  `;

  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeAvatarLightbox();
  });

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog || e.target.closest('.avatar-lightbox-close')) {
      closeAvatarLightbox();
    }
  });

  document.body.append(dialog);
  dialog.showModal();
}

function panelBackButtonHtml() {
  return `
    <button type="button" class="settings-back-btn" data-panel-back aria-label="Back to chats">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
    </button>
  `;
}

export function renderRequestsContent(activeTab = lastRequestsTab, onRefreshInbox = lastRefreshCb) {
  lastRequestsTab = activeTab === 'outgoing' ? 'outgoing' : 'incoming';
  if (onRefreshInbox) lastRefreshCb = onRefreshInbox;

  const page = $('#requests-page');
  if (!page) return;

  const incoming = state.incomingRequests || [];
  const outgoing = state.outgoingRequests || [];
  const list = lastRequestsTab === 'incoming' ? incoming : outgoing;

  page.innerHTML = `
    <div class="settings-page-inner">
      <div class="settings-page-head">
        ${panelBackButtonHtml()}
        <div>
          <h2>Friend requests</h2>
          <p>Confirm incoming requests or manage requests you sent.</p>
        </div>
      </div>

      <div class="settings-card panel-card-padded">
        <div class="modal-tabs" style="margin:0 0 12px">
          <button type="button" class="modal-tab ${lastRequestsTab === 'incoming' ? 'active' : ''}" data-req-tab="incoming">Incoming (${incoming.length})</button>
          <button type="button" class="modal-tab ${lastRequestsTab === 'outgoing' ? 'active' : ''}" data-req-tab="outgoing">Sent (${outgoing.length})</button>
        </div>
        <div class="people-results panel-results-list">
          ${list.length
            ? list
                .map((r) => `
                  <div class="request-card">
                    ${avatarMarkup(r)}
                    <div class="request-person">
                      <strong>${esc(r.name)}</strong>
                      <small>@${esc(r.username)} · ${esc(r.text)}</small>
                    </div>
                    ${lastRequestsTab === 'incoming'
                      ? `<button type="button" class="accept" data-accept="${esc(r.id)}">Confirm</button><button type="button" data-decline="${esc(r.id)}" aria-label="Decline">×</button>`
                      : `<button type="button" data-cancel="${esc(r.id)}">Cancel</button>`}
                  </div>
                `)
                .join('')
            : `<p class="people-empty">${lastRequestsTab === 'incoming' ? 'No incoming friend requests.' : 'No pending sent requests.'}</p>`}
        </div>
      </div>
    </div>
  `;

  page.querySelector('[data-panel-back]').onclick = () => closeWorkspacePanel();

  page.querySelectorAll('[data-req-tab]').forEach((btn) => {
    btn.onclick = () => renderRequestsContent(btn.dataset.reqTab, onRefreshInbox);
  });

  page.querySelectorAll('[data-accept]').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const convId = await api.acceptContactRequest(btn.dataset.accept);
        await onRefreshInbox?.();
        closeWorkspacePanel();
        if (convId) await selectChat(convId);
        showToast('Friend request accepted');
      } catch (error) {
        btn.disabled = false;
        showToast(error.message || 'Request could not be accepted');
      }
    };
  });

  page.querySelectorAll('[data-decline]').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api.declineContactRequest(btn.dataset.decline);
        await onRefreshInbox?.();
        openRequestsPage('incoming', onRefreshInbox);
        showToast('Request declined');
      } catch (error) {
        btn.disabled = false;
        showToast(error.message || 'Request could not be declined');
      }
    };
  });

  page.querySelectorAll('[data-cancel]').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api.cancelFriendRequest(btn.dataset.cancel);
        await onRefreshInbox?.();
        openRequestsPage('outgoing', onRefreshInbox);
        showToast('Friend request cancelled');
      } catch (error) {
        btn.disabled = false;
        showToast(error.message || 'Could not cancel request');
      }
    };
  });
}

export function openRequestsPage(activeTab = lastRequestsTab, onRefreshInbox = lastRefreshCb) {
  renderRequestsContent(activeTab, onRefreshInbox);
  activateWorkspacePanel('requests');
}

export function refreshRequestsPageIfOpen() {
  renderRequestsContent(lastRequestsTab, lastRefreshCb);
}

export function renderPeopleContent(onRefreshInbox = lastRefreshCb) {
  if (onRefreshInbox) lastRefreshCb = onRefreshInbox;
  const page = $('#people-page');
  if (!page) return;
  if (peoplePanelRendered && page.querySelector('#people-search')) return;
  peoplePanelRendered = true;

  page.innerHTML = `
    <div class="settings-page-inner">
      <div class="settings-page-head">
        ${panelBackButtonHtml()}
        <div>
          <h2>Find people</h2>
          <p>Search by display name or @username to add friends.</p>
        </div>
      </div>

      <div class="settings-card panel-card-padded">
        <label class="field-label" for="people-search" style="margin-top:4px">Search people</label>
        <input class="field" id="people-search" placeholder="Name or @username" autocomplete="off" maxlength="48">
        <div class="people-results panel-results-list" id="people-results" aria-live="polite" style="margin-top:14px">
          <div class="people-empty">Type at least two characters to search.</div>
        </div>
      </div>
    </div>
  `;

  page.querySelector('[data-panel-back]').onclick = () => closeWorkspacePanel();

  const input = $('#people-search', page);
  const results = $('#people-results', page);
  let searchTimer = 0;
  let searchRun = 0;

  const draw = (people) => {
    results.innerHTML = people.length
      ? people
          .map((person) => {
            let action = '';
            if (person.relationship === 'friend') {
              const convId = person.conversationId || state.chats.find((c) => c.peerId === person.id)?.id;
              action = convId
                ? `<button class="people-action" type="button" data-open-conv="${esc(convId)}">Message</button>`
                : '<span class="people-status">Friends</span>';
            } else if (person.relationship === 'outgoing') {
              action = person.requestId
                ? `<button class="people-action" type="button" data-cancel-person="${esc(person.requestId)}">Cancel sent</button>`
                : '<span class="people-status">Request sent</span>';
            } else if (person.relationship === 'incoming') {
              action = `<button class="people-action accept" type="button" data-accept-person="${esc(person.requestId)}">Confirm</button>`;
            } else {
              action = `<button class="people-action" type="button" data-add-person="${esc(person.id)}">${person.relationship === 'declined' ? 'Send again' : 'Add friend'}</button>`;
            }
            return `
              <div class="people-card">
                ${avatarMarkup(person)}
                <div class="request-person">
                  <strong>${esc(person.name)}</strong>
                  <small>@${esc(person.username)}${person.about ? ` · ${esc(person.about)}` : ''}</small>
                </div>
                ${action}
              </div>
            `;
          })
          .join('')
      : '<div class="people-empty">No people found. Try a name or username.</div>';

    results.querySelectorAll('[data-add-person]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const res = await api.sendFriendRequest(btn.dataset.addPerson);
          await onRefreshInbox?.();
          if (res?.status === 'accepted' || res?.status === 'already_friends') {
            closeWorkspacePanel();
            if (res.conversation_id) await selectChat(res.conversation_id);
            showToast(res.status === 'accepted' ? 'Mutual request accepted — chat opened!' : 'Opened existing chat');
            return;
          }
          showToast('Friend request sent');
          lookup();
        } catch (error) {
          btn.disabled = false;
          showToast(error.message || 'Friend request could not be sent');
        }
      };
    });

    results.querySelectorAll('[data-cancel-person]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await api.cancelFriendRequest(btn.dataset.cancelPerson);
          await onRefreshInbox?.();
          showToast('Friend request cancelled');
          lookup();
        } catch (error) {
          btn.disabled = false;
          showToast(error.message || 'Could not cancel request');
        }
      };
    });

    results.querySelectorAll('[data-accept-person]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const convId = await api.acceptContactRequest(btn.dataset.acceptPerson);
          await onRefreshInbox?.();
          closeWorkspacePanel();
          if (convId) await selectChat(convId);
          showToast('Friend request accepted');
        } catch (error) {
          btn.disabled = false;
          showToast(error.message || 'Friend request could not be accepted');
        }
      };
    });

    results.querySelectorAll('[data-open-conv]').forEach((btn) => {
      btn.onclick = async () => {
        const convId = btn.dataset.openConv;
        closeWorkspacePanel();
        await onRefreshInbox?.();
        await selectChat(convId);
      };
    });
  };

  const lookup = async () => {
    const term = input.value.trim();
    const run = ++searchRun;
    if (term.replace(/^@/, '').length < 2) {
      results.innerHTML = '<div class="people-empty">Type at least two characters to search.</div>';
      return;
    }
    results.innerHTML = '<div class="people-empty">Searching…</div>';
    try {
      const people = await api.searchPeople(term);
      if (run === searchRun && input.isConnected) draw(people);
    } catch (error) {
      if (run === searchRun) {
        results.innerHTML = `<div class="people-empty people-error">${esc(error.message || 'People search failed.')}</div>`;
      }
    }
  };

  input.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(lookup, 220);
  };
}

export function openPeoplePage(onRefreshInbox = lastRefreshCb) {
  renderPeopleContent(onRefreshInbox);
  activateWorkspacePanel('people');
  if (window.innerWidth > 700) {
    setTimeout(() => $('#people-search')?.focus(), 30);
  }
}

function prepareAvatarUpload(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(file);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(file);
      img.onload = () => {
        const maxEdge = 900;
        const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || 1) * scale));
        const h = Math.max(1, Math.round((img.height || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve(file);
              return;
            }
            resolve(new File([blob], 'avatar.jpg', { type: 'image/jpeg' }));
          },
          'image/jpeg',
          0.86,
        );
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function openProfileModal(onProfileUpdated) {
  let stagedFile = null;
  let previewObjectUrl = '';

  openModal(`
    <h2>Your profile</h2>
    <p>This name and photo appear in your conversations.</p>
    <div class="profile-avatar-hero">
      <button type="button" class="avatar-click-btn" id="profile-avatar-preview" aria-label="View your profile photo">
        ${avatarMarkup(state.user, 'avatar-large')}
      </button>
      <small>Tap photo to enlarge</small>
    </div>
    <label class="field-label">Display name</label>
    <input class="field" id="profile-name-input" maxlength="48" value="${esc(state.user.name)}">
    <label class="field-label">Username</label>
    <input class="field" value="@${esc(state.user.username)}" disabled>
    <label class="field-label">About</label>
    <input class="field" id="profile-about" maxlength="160" value="${esc(state.user.about)}">
    <label class="field-label">Profile photo</label>
    <div class="profile-photo-picker">
      <input id="profile-photo" type="file" accept="image/*" hidden>
      <button type="button" class="secondary-btn" id="profile-photo-pick-btn">Choose photo</button>
      <span class="profile-photo-name" id="profile-photo-name">${state.user.avatar ? 'Current photo active' : 'No photo selected'}</span>
    </div>
    <div class="field-help">Large photos are automatically cropped and compressed on upload.</div>
    <div class="modal-actions">
      <button class="secondary-btn" value="cancel">Cancel</button>
      <button class="primary-btn" type="button" id="save-profile">Save changes</button>
    </div>
  `, { mode: 'page', title: 'Your profile' });

  $('#profile-avatar-preview')?.addEventListener('click', () => {
    openAvatarLightbox(previewObjectUrl ? { ...state.user, avatar: previewObjectUrl } : state.user);
  });

  $('#profile-photo-pick-btn')?.addEventListener('click', () => $('#profile-photo')?.click());

  $('#profile-photo')?.addEventListener('change', (e) => {
    const picked = e.target.files?.[0];
    if (!picked) return;
    if (picked.size > 12 * 1024 * 1024) {
      showToast('Source photo must be 12 MB or smaller');
      e.target.value = '';
      return;
    }
    stagedFile = picked;
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = URL.createObjectURL(picked);
    const previewBtn = $('#profile-avatar-preview');
    if (previewBtn) {
      previewBtn.innerHTML = `<span class="avatar avatar-large" style="background-image:url('${esc(previewObjectUrl)}');background-size:cover;background-position:center"></span>`;
    }
    const nameEl = $('#profile-photo-name');
    if (nameEl) nameEl.textContent = picked.name;
  });

  $('#save-profile').onclick = async () => {
    const displayName = sanitizeFieldText($('#profile-name-input').value, 48);
    const about = sanitizeFieldText($('#profile-about').value, 160);
    if (!displayName) {
      showToast('Display name is required');
      return;
    }
    $('#save-profile').disabled = true;
    $('#save-profile').textContent = stagedFile ? 'Optimizing…' : 'Saving…';
    try {
      const uploadFile = stagedFile ? await prepareAvatarUpload(stagedFile) : null;
      const updated = await api.updateProfile({ displayName, about, file: uploadFile });
      state.user.name = updated.display_name;
      state.user.about = updated.about;
      state.user.avatar = updated.avatar;
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      onProfileUpdated?.();
      closeModal();
      showToast('Profile updated');
    } catch (error) {
      $('#save-profile').disabled = false;
      $('#save-profile').textContent = 'Save changes';
      showToast(error.message || 'Profile could not be saved');
    }
  };
}

export function openNicknameModal(chat, onUpdated) {
  if (!chat?.peerId) return;
  const currentNick = String(state.nicknames?.[chat.peerId] || '');
  openModal(`
    <h2>Nickname</h2>
    <p>Only visible to you for <b>${esc(chat.name)}</b> (@${esc(chat.username)}).</p>
    <label class="field-label" for="nickname-modal-input">Custom nickname</label>
    <input class="field" id="nickname-modal-input" maxlength="48" placeholder="${esc(chat.name)}" value="${esc(currentNick)}">
    <div class="modal-actions">
      ${currentNick ? '<button class="secondary-btn" type="button" id="nickname-clear-btn">Clear</button>' : '<button class="secondary-btn" value="cancel">Cancel</button>'}
      <button class="primary-btn" type="button" id="nickname-save-btn">Save nickname</button>
    </div>
  `);

  const input = $('#nickname-modal-input');
  setTimeout(() => {
    input?.focus();
    input?.select();
  }, 40);

  $('#nickname-clear-btn')?.addEventListener('click', () => {
    setFriendNickname(chat.peerId, '');
    onUpdated?.();
    closeModal();
    showToast('Nickname cleared');
  });

  $('#nickname-save-btn').onclick = () => {
    const val = sanitizeFieldText(input?.value, 48);
    setFriendNickname(chat.peerId, val);
    onUpdated?.();
    closeModal();
    showToast(val ? `Nickname set to "${val}"` : 'Nickname cleared');
  };
}

export function openStreakMenuModal(chat, { onRestore } = {}) {
  if (!chat) return;
  const st = chat.streak || { count: 0, lit: false, hasFreeze: false, canRestore: false, brokenCount: 0, restoresLeft: 3, restoresMax: 3 };
  const count = Number(st.count || 0);
  const canRestore = Boolean(st.canRestore && Number(st.brokenCount) >= 3);
  const displayCount = canRestore ? Number(st.brokenCount) : count;
  const restoresLeft = Number(st.restoresLeft ?? 3);
  const restoresMax = Number(st.restoresMax || 3);
  const totalMsgs = Number(chat.totalMessages || chat.messages?.length || 0);
  const petUnlocked = count >= 5 || Boolean(state.devOptions?.enabled && state.devOptions?.previewStreakPet);
  const petProgress = Math.min(5, count);
  const titleName = getDisplayName(chat);

  const statusText = canRestore
    ? `Your ${displayCount}-day streak ended. Restore it before the window closes.`
    : count >= 3
      ? (st.lit ? 'Lit today. Next day resets at midnight.' : 'Cold today. Send a message before midnight to keep it lit.')
      : `Exchange messages on ${Math.max(0, 3 - count)} more day${3 - count === 1 ? '' : 's'} to unlock this streak.`;

  const cachedPet = api.getCachedPetState(chat.id);
  const petStageNum = api.computePetStage(count, cachedPet?.care_xp || 0);
  const petTitle = cachedPet?.is_removed
    ? 'Adopt a streak pet'
    : `${cachedPet?.pet_name || getPetTypeDef(cachedPet?.pet_type).name} · Stage ${petStageNum}`;

  const petHtml = petUnlocked
    ? `
      <div class="streak-pet-card is-unlocked" id="streak-open-pet-btn" role="button" tabindex="0" aria-label="Open shared streak pet">
        <div class="streak-pet-art" id="streak-pet-card-art" aria-hidden="true">
          ${renderPetSpriteHtml({
            petType: cachedPet?.pet_type || 'ember_sprite',
            colorVariant: cachedPet?.color_variant || 'classic',
            accessory: cachedPet?.accessory || 'none',
            action: cachedPet?.is_sleeping ? 'sleep' : 'idle',
            size: 54,
          })}
        </div>
        <div class="streak-pet-meta">
          <strong id="streak-pet-card-title">${esc(petTitle)}</strong>
          <small>${count >= 5 ? 'Unlocked at 5-day streak. Tap to care together.' : 'Developer preview active. Tap to open co-op pet.'}</small>
        </div>
        <span class="streak-pet-chevron" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></span>
      </div>
    `
    : `
      <div class="streak-pet-card">
        <div class="streak-pet-meta">
          <strong>Shared streak pet</strong>
          <small>Unlocks at a 5-day streak (${petProgress} / 5 days).</small>
          <div class="streak-pet-progress"><span style="width:${Math.round((petProgress / 5) * 100)}%"></span></div>
        </div>
      </div>
    `;

  openModal(`
    <p class="streak-menu-chat-label">${esc(titleName)}</p>
    <div class="streak-menu-hero ${st.lit ? 'is-lit' : (canRestore ? 'is-restorable' : 'is-dim')}">
      <div class="streak-hero-flame" aria-hidden="true">
        <svg width="40" height="40" viewBox="0 0 24 24">
          <path class="streak-flame-outer" d="M12.3 2c.5 3.1-1.3 5.2-2.8 7-1.7 2-3.2 3.9-3.2 6.7a5.7 5.7 0 0 0 11.4 0c0-3.5-2-6.2-3.7-8.1-.5 1.5-1.5 2.4-2.6 2.9.8-2.3 1-5.4.9-8.5Z"/>
          <path class="streak-flame-core" d="M12 10.6c-.9 1.6-2.2 2.9-2.2 4.9a2.2 2.2 0 0 0 4.4 0c0-1.9-1-3.3-2.2-4.9Z"/>
          <circle class="streak-flame-spark" cx="16.5" cy="5.5" r="1.1"/>
        </svg>
      </div>
      <div class="streak-hero-copy">
        <strong>${displayCount} day${displayCount === 1 ? '' : 's'}</strong>
        <small>${esc(statusText)}</small>
        ${st.hasFreeze ? '<span class="streak-freeze-pill">Weekly freeze ready</span>' : ''}
      </div>
    </div>
    <div class="streak-menu-stats">
      <div class="streak-stat-box">
        <small>Messages exchanged</small>
        <strong>${totalMsgs.toLocaleString()}</strong>
      </div>
      <div class="streak-stat-box">
        <small>Monthly restores</small>
        <strong>${restoresLeft} of ${restoresMax} left</strong>
      </div>
    </div>
    ${canRestore ? '<button type="button" class="primary-btn streak-menu-restore-cta" id="streak-modal-restore-btn">Restore streak now</button>' : ''}
    ${petHtml}
    <div class="modal-actions">
      <button type="button" class="secondary-btn" value="cancel">Close</button>
    </div>
  `, { mode: 'page', title: 'Streak' });

  $('#streak-modal-restore-btn')?.addEventListener('click', async () => {
    const btn = $('#streak-modal-restore-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Restoring…';
    }
    try {
      await onRestore?.();
      closeModal();
    } catch {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Restore streak now';
      }
    }
  });

  const openPetBtn = $('#streak-open-pet-btn');
  if (openPetBtn) {
    const launchPet = () => openStreakPetPage(chat, { onBack: () => openStreakMenuModal(chat, { onRestore }) });
    openPetBtn.addEventListener('click', launchPet);
    openPetBtn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        launchPet();
      }
    });
    api.fetchConversationPet(chat.id).then((fresh) => {
      const titleEl = $('#streak-pet-card-title');
      const artEl = $('#streak-pet-card-art');
      if (!titleEl || !artEl) return;
      const stg = api.computePetStage(count, fresh?.care_xp || 0);
      titleEl.textContent = fresh?.is_removed
        ? 'Adopt a streak pet'
        : `${fresh?.pet_name || getPetTypeDef(fresh?.pet_type).name} · Stage ${stg}`;
      artEl.innerHTML = renderPetSpriteHtml({
        petType: fresh?.pet_type || 'ember_sprite',
        colorVariant: fresh?.color_variant || 'classic',
        accessory: fresh?.accessory || 'none',
        action: fresh?.is_sleeping ? 'sleep' : 'idle',
        size: 54,
      });
    }).catch(() => {});
  }
}

export function openChatThemeModal(chat, onThemeChange, { onShareTheme } = {}) {
  if (!chat?.id) return;
  const t = getEffectiveChatTheme(chat.id);
  const label = getDisplayName(chat);
  openModal(`
    <h2>Chat theme · ${esc(label)}</h2>
    <p>Customize bubble colors and wallpaper just for this conversation.</p>
    <div class="chat-theme-preview" id="m-ctp-preview">
      <div class="chat-theme-preview-dim" id="m-ctp-dim"></div>
      <div class="ctp-bubble theirs" id="m-ctp-theirs">Hey, loving this vibe!</div>
      <div class="ctp-bubble mine" id="m-ctp-mine">Just for our chat ✨</div>
    </div>
    <div class="theme-presets" id="m-ctp-presets">
      ${CHAT_THEME_PRESETS.map((p) => `<button type="button" class="theme-preset-pill" data-m-preset="${esc(p.id)}">${esc(p.label)}</button>`).join('')}
    </div>
    <div class="settings-row">
      <span>Your bubble<small>Outgoing tint</small></span>
      <input type="color" class="color-swatch-input" id="m-mine-color" value="${esc(t.mineBg || '#70a993')}">
    </div>
    <div class="settings-row">
      <span>Their bubble<small>Incoming tint</small></span>
      <input type="color" class="color-swatch-input" id="m-theirs-color" value="${esc(t.theirsBg || '#ffffff')}">
    </div>
    <div class="settings-row">
      <span>Chat canvas<small>Background color</small></span>
      <input type="color" class="color-swatch-input" id="m-canvas-color" value="${esc(t.chatBg || '#f7f9f8')}">
    </div>
    <div class="settings-row">
      <span>Wallpaper<small id="m-bg-status">${t.bgImage ? 'Custom photo active' : 'Optional chat background'}</small></span>
      <div style="display:flex;gap:8px;flex:none">
        <input type="file" id="m-bg-file" accept="image/*" hidden>
        <button type="button" class="secondary-btn" id="m-bg-upload">Choose photo</button>
        <button type="button" class="secondary-btn ${t.bgImage ? '' : 'hidden'}" id="m-bg-clear">Remove</button>
      </div>
    </div>
    <div class="settings-row">
      <span>Wallpaper dim<small>Keep text crisp</small></span>
      <input type="range" id="m-bg-dim" min="0" max="75" value="${Math.round((t.bgDim ?? 0.22) * 100)}" style="width:110px">
    </div>
    <div class="modal-actions">
      ${!chat.isImported && onShareTheme ? '<button class="secondary-btn" type="button" id="m-theme-share-btn">Share current theme in chat</button>' : ''}
      <button class="secondary-btn" type="button" id="m-theme-reset">Use global default</button>
      <button class="primary-btn" value="cancel">Done</button>
    </div>
  `, { mode: 'page', title: 'Chat theme' });

  const syncModalPreview = () => {
    const cur = getEffectiveChatTheme(chat.id);
    const prev = $('#m-ctp-preview');
    const dimEl = $('#m-ctp-dim');
    const mineEl = $('#m-ctp-mine');
    const theirsEl = $('#m-ctp-theirs');
    const safeBg = safeImageUrl(cur.bgImage);
    if (prev) {
      prev.style.backgroundImage = safeBg ? `url("${safeBg}")` : '';
      prev.style.backgroundColor = safeBg ? '' : (cur.chatBg || '');
      prev.classList.toggle('has-bg', Boolean(safeBg));
    }
    if (dimEl) dimEl.style.opacity = cur.bgImage ? String(cur.bgDim ?? 0.22) : '0';
    if (mineEl) {
      mineEl.style.background = cur.mineBg || '';
      mineEl.style.color = cur.mineText || '';
    }
    if (theirsEl) {
      theirsEl.style.background = cur.theirsBg || '';
      theirsEl.style.color = cur.theirsText || '';
    }
    const mineInput = $('#m-mine-color');
    const theirsInput = $('#m-theirs-color');
    const canvasInput = $('#m-canvas-color');
    if (mineInput) mineInput.value = cur.mineBg || '#70a993';
    if (theirsInput) theirsInput.value = cur.theirsBg || '#ffffff';
    if (canvasInput) canvasInput.value = cur.chatBg || '#f7f9f8';
    const bgStatus = $('#m-bg-status');
    const bgClear = $('#m-bg-clear');
    if (bgStatus) bgStatus.textContent = cur.bgImage ? 'Custom photo active' : 'Optional chat background';
    if (bgClear) bgClear.classList.toggle('hidden', !cur.bgImage);
    document.querySelectorAll('[data-m-preset]').forEach((pill) => {
      const p = CHAT_THEME_PRESETS.find((x) => x.id === pill.dataset.mPreset);
      pill.classList.toggle(
        'active',
        Boolean(p && (cur.mineBg || '') === p.mineBg && (cur.theirsBg || '') === p.theirsBg && (cur.chatBg || '') === (p.chatBg || '')),
      );
    });
    onThemeChange?.();
  };

  syncModalPreview();

  document.querySelectorAll('[data-m-preset]').forEach((pill) => {
    pill.onclick = () => {
      const p = CHAT_THEME_PRESETS.find((x) => x.id === pill.dataset.mPreset);
      if (!p) return;
      setPerChatTheme(chat.id, { mineBg: p.mineBg, theirsBg: p.theirsBg, chatBg: p.chatBg || '' });
      syncModalPreview();
    };
  });

  $('#m-mine-color').oninput = (e) => {
    setPerChatTheme(chat.id, { mineBg: e.target.value });
    syncModalPreview();
  };
  $('#m-theirs-color').oninput = (e) => {
    setPerChatTheme(chat.id, { theirsBg: e.target.value });
    syncModalPreview();
  };
  $('#m-canvas-color').oninput = (e) => {
    setPerChatTheme(chat.id, { chatBg: e.target.value });
    syncModalPreview();
  };
  $('#m-bg-upload').onclick = () => $('#m-bg-file')?.click();
  $('#m-bg-file').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressWallpaperImage(file);
      setPerChatTheme(chat.id, { bgImage: dataUrl });
      syncModalPreview();
      showToast('Chat wallpaper updated');
    } catch (error) {
      showToast(error.message || 'Could not apply wallpaper');
    }
    e.target.value = '';
  };
  $('#m-bg-clear').onclick = () => {
    setPerChatTheme(chat.id, { bgImage: '' });
    syncModalPreview();
    showToast('Chat wallpaper removed');
  };
  $('#m-bg-dim').oninput = (e) => {
    setPerChatTheme(chat.id, { bgDim: Number(e.target.value) / 100 });
    syncModalPreview();
  };
  $('#m-theme-share-btn')?.addEventListener('click', async () => {
    const btn = $('#m-theme-share-btn');
    if (!btn || !onShareTheme) return;
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = 'Sharing…';
    try {
      await onShareTheme(chat, getEffectiveChatTheme(chat.id));
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.textContent = prev;
      }
    }
  });
  $('#m-theme-reset').onclick = () => {
    resetPerChatTheme(chat.id);
    syncModalPreview();
    showToast('Restored default chat theme');
  };
}

export function isSettingsPageOpen() {
  return getActiveWorkspacePanel() === 'settings';
}

function renderNotificationSettingsInner() {
  if (isNativeAndroid()) {
    const caps = getNativeCapabilities() || {};
    const granted = Boolean(caps.notificationsGranted);
    return `
      <span>Android notifications<small id="android-notif-status">${granted ? 'Native Android notifications & Quick Reply enabled' : 'Notification permission required for alerts'}</small></span>
      <div style="display:flex;gap:8px;flex:none">
        <button class="secondary-btn" type="button" id="notify-enable">${granted ? 'Manage' : 'Enable'}</button>
        ${granted ? '<button class="secondary-btn" type="button" id="notify-test-btn">Test</button>' : ''}
      </div>
    `;
  }
  if (isNativeWindows()) {
    return `
      <span>Windows notifications<small>Native Windows Toast alerts with Quick Reply</small></span>
      <button class="secondary-btn" type="button" id="notify-test-btn">Test toast</button>
    `;
  }
  return `
    <span>Desktop &amp; push notifications<small>Alerts when Whisper is in the background</small></span>
    <button class="secondary-btn" type="button" id="notify-enable">Enable</button>
  `;
}

function renderPlatformExtraSettings() {
  if (isNativeAndroid()) {
    const caps = getNativeCapabilities() || {};
    const bgOn = Boolean(caps.backgroundSyncEnabled);
    const batteryOptimized = Boolean(caps.batteryOptimized);
    const bubblesOn = caps.bubblesEnabled !== false;
    return `
      <div class="settings-row">
        <span>Floating chat bubbles<small id="android-bubbles-status">${bubblesOn ? 'Android floating chat bubbles allowed' : 'Enable bubbles in Android system settings'}</small></span>
        <button class="secondary-btn" type="button" id="android-bubbles-btn">Manage</button>
      </div>
      <div class="settings-row">
        <span>Instant background socket<small>Keep a persistent connection (shows in Active apps). Periodic silent checks always run.</small></span>
        <input type="checkbox" id="android-bg-toggle" ${bgOn ? 'checked' : ''}>
      </div>
      <div class="settings-row">
        <span>Battery optimization<small id="android-battery-status">${batteryOptimized ? 'Battery saver may delay background alerts' : 'Unrestricted background delivery enabled'}</small></span>
        <button class="secondary-btn" type="button" id="android-battery-btn">${batteryOptimized ? 'Allow background' : 'Settings'}</button>
      </div>
    `;
  }
  if (isNativeWindows()) {
    const caps = getNativeCapabilities() || {};
    return `
      <div class="settings-row">
        <span>Launch on Windows startup<small>Start Whisper automatically when you sign into Windows</small></span>
        <input type="checkbox" id="win-startup-toggle" ${caps.launchOnStartup ? 'checked' : ''}>
      </div>
      <div class="settings-row">
        <span>Keep running in system tray<small>Closing the window keeps Whisper listening in the tray</small></span>
        <input type="checkbox" id="win-tray-toggle" ${caps.minimizeToTray !== false ? 'checked' : ''}>
      </div>
    `;
  }
  return '';
}

export function closeSettingsPage(fromPop = false) {
  closeWorkspacePanel(fromPop);
}

function compressWallpaperImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const maxEdge = 1280;
        const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || 1) * scale));
        const h = Math.max(1, Math.round((img.height || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function getThemeMeta(themeId) {
  const id = String(themeId || 'aero');
  if (id.startsWith('custom:')) {
    const c = (state.customThemes || []).find((x) => `custom:${x.id}` === id);
    if (c) {
      return {
        id,
        label: c.name,
        tagline: 'Custom palette',
        swatches: [c.appBg || '#121817', c.panelBg || '#1b2422', c.accent || '#5d9b84'],
      };
    }
  }
  const all = [...BUILT_IN_THEMES.standard, ...BUILT_IN_THEMES.overhauls];
  return all.find((t) => t.id === id) || BUILT_IN_THEMES.standard[0];
}

function swatchesHtml(swatches = ['#e9f2f5', '#ffffff', '#66a7aa']) {
  return `<span class="theme-swatch-trio" aria-hidden="true">${swatches.slice(0, 3).map((hex) => `<i style="background:${esc(hex)}"></i>`).join('')}</span>`;
}

function openThemePickerModal(onPick) {
  const activeId = String(state.user.theme || 'aero');
  const renderOption = (item) => {
    const active = item.id === activeId;
    return `
      <button type="button" class="theme-picker-option ${active ? 'active' : ''}" data-pick-theme="${esc(item.id)}">
        ${swatchesHtml(item.swatches)}
        <span class="theme-picker-opt-meta">
          <strong>${esc(item.label)}</strong>
          ${item.tagline ? `<small>${esc(item.tagline)}</small>` : ''}
        </span>
        ${active ? '<svg class="theme-picker-check" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
      </button>
    `;
  };
  const customItems = (state.customThemes || []).map((c) => ({
    id: `custom:${c.id}`,
    label: c.name,
    tagline: c.isDark ? 'Custom dark theme' : 'Custom light theme',
    swatches: [c.appBg || '#121817', c.panelBg || '#1b2422', c.accent || '#5d9b84'],
  }));

  openModal(`
    <h2>Choose theme</h2>
    <p>Pick a color scheme or a complete layout overhaul.</p>
    <div class="theme-picker-list">
      <div class="theme-picker-group-label">Complete overhauls</div>
      ${BUILT_IN_THEMES.overhauls.map(renderOption).join('')}
      <div class="theme-picker-group-label">Standard themes</div>
      ${BUILT_IN_THEMES.standard.map(renderOption).join('')}
      ${customItems.length ? `<div class="theme-picker-group-label">Custom themes</div>${customItems.map(renderOption).join('')}` : ''}
    </div>
    <div class="modal-actions">
      <button type="button" class="secondary-btn" id="theme-picker-close">Close</button>
    </div>
  `);
  $('#theme-picker-close').onclick = () => closeModal();
  document.querySelectorAll('[data-pick-theme]').forEach((btn) => {
    btn.onclick = () => {
      const val = btn.dataset.pickTheme;
      closeModal();
      onPick?.(val);
    };
  });
}

export async function renderSettingsContent({ onThemeChange, onChatThemeChange, onSignOut, onFeatureFlagChange } = {}) {
  if (onThemeChange || onChatThemeChange || onSignOut || onFeatureFlagChange) {
    settingsHandlersCache = { onThemeChange, onChatThemeChange, onSignOut, onFeatureFlagChange };
  }
  const handlers = settingsHandlersCache || {};
  onThemeChange = handlers.onThemeChange;
  onChatThemeChange = handlers.onChatThemeChange;
  onSignOut = handlers.onSignOut;

  const page = $('#settings-page');
  if (!page) return;
  settingsPanelRendered = true;

  const palette = state.reactionPalette?.length ? state.reactionPalette : [...DEFAULT_REACTION_PALETTE];
  const doubleTap = state.doubleTapEmoji || DEFAULT_DOUBLE_TAP_EMOJI;
  const ct = state.chatTheme || {};

  page.innerHTML = `
    <div class="settings-page-inner">
      <div class="settings-page-head">
        <button type="button" class="settings-back-btn" id="settings-back-btn" aria-label="Back to chats">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
        </button>
        <div>
          <h2>Settings</h2>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-title">Account</div>
        <div class="settings-row">
          <div class="account-row-user">
            <button type="button" class="avatar-click-btn" id="settings-own-avatar" aria-label="View your profile photo">
              ${avatarMarkup(state.user)}
            </button>
            <span>${esc(state.user.name || state.user.username)}<small>@${esc(state.user.username)}</small></span>
          </div>
          <button class="secondary-btn" type="button" id="sign-out">Sign out</button>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-title">Appearance</div>
        <div class="settings-row">
          <span>Theme</span>
          <button type="button" class="theme-picker-trigger" id="theme-picker-btn" aria-label="Choose app theme">
            ${swatchesHtml(getThemeMeta(state.user.theme).swatches)}
            <span id="theme-picker-label">${esc(getThemeMeta(state.user.theme).label)}</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
          </button>
        </div>
        <div class="settings-row">
          <span>Frosted glass<small>Frostpane blur and specular edge on bars and menus</small></span>
          <input type="checkbox" role="switch" id="frosted-toggle" ${state.frostedGlass ? 'checked' : ''}>
        </div>
        <div class="settings-row">
          <span>Liquid glass<small>Optical refraction lens on bars and floating controls</small></span>
          <input type="checkbox" role="switch" id="liquid-glass-toggle" ${state.liquidGlass ? 'checked' : ''}>
        </div>
        <div class="settings-row">
          <span>Custom theme<small>Create or delete a custom palette</small></span>
          <div style="display:flex;gap:6px;flex:none">
            <button type="button" class="secondary-btn ${String(state.user.theme || '').startsWith('custom:') ? '' : 'hidden'}" id="custom-theme-delete-btn">Delete</button>
            <button type="button" class="secondary-btn" id="custom-theme-create-btn">Create</button>
          </div>
        </div>
        <details class="settings-disclosure" id="chat-theme-disclosure">
          <summary>Chat bubbles and wallpaper</summary>
          <div class="chat-theme-preview" id="chat-theme-preview">
            <div class="chat-theme-preview-dim" id="chat-theme-preview-dim"></div>
            <div class="ctp-bubble theirs" id="ctp-theirs">Hey, how does this look?</div>
            <div class="ctp-bubble mine" id="ctp-mine">Much cleaner.</div>
          </div>
          <div class="theme-presets" id="chat-theme-presets">
            ${CHAT_THEME_PRESETS.map((p) => {
              const active = (ct.mineBg || '') === p.mineBg && (ct.theirsBg || '') === p.theirsBg && (ct.chatBg || '') === (p.chatBg || '');
              return `<button type="button" class="theme-preset-pill ${active ? 'active' : ''}" data-theme-preset="${esc(p.id)}">${esc(p.label)}</button>`;
            }).join('')}
          </div>
          <div class="settings-row">
            <span>Your bubble color</span>
            <input type="color" class="color-swatch-input" id="chat-mine-color" value="${esc(ct.mineBg || '#70a993')}">
          </div>
          <div class="settings-row">
            <span>Their bubble color</span>
            <input type="color" class="color-swatch-input" id="chat-theirs-color" value="${esc(ct.theirsBg || '#ffffff')}">
          </div>
          <div class="settings-row">
            <span>Chat background color</span>
            <input type="color" class="color-swatch-input" id="chat-canvas-color" value="${esc(ct.chatBg || '#f7f9f8')}">
          </div>
          <div class="settings-row">
            <span>Chat wallpaper<small id="chat-bg-status">${ct.bgImage ? 'Custom photo set' : 'None'}</small></span>
            <div style="display:flex;gap:8px;flex:none">
              <input type="file" id="chat-bg-file" accept="image/*" hidden>
              <button type="button" class="secondary-btn" id="chat-bg-upload">Choose photo</button>
              <button type="button" class="secondary-btn ${ct.bgImage ? '' : 'hidden'}" id="chat-bg-clear">Remove</button>
            </div>
          </div>
          <div class="settings-row">
            <span>Wallpaper dim<small>Darken wallpaper behind messages</small></span>
            <input type="range" id="chat-bg-dim" min="0" max="75" value="${Math.round((ct.bgDim ?? 0.22) * 100)}" style="width:120px">
          </div>
          <div class="settings-row">
            <span>Reset chat theme</span>
            <button type="button" class="secondary-btn" id="reset-chat-theme-btn">Reset</button>
          </div>
        </details>
      </div>

      <div class="settings-card">
        <div class="settings-card-title">Notifications &amp; device</div>
        <div class="settings-row" id="notify-settings-block">
          ${renderNotificationSettingsInner()}
        </div>
        ${renderPlatformExtraSettings()}
        <div class="settings-row">
          <span>Sound alerts<small>Play a tone for new messages</small></span>
          <input type="checkbox" role="switch" id="sound-toggle" ${state.soundEnabled ? 'checked' : ''}>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-title">Reactions</div>
        <div class="settings-row">
          <span>Double-tap reaction</span>
          <button type="button" class="reaction-slot-btn" id="double-tap-emoji-btn" aria-label="Customize double-tap reaction">${esc(doubleTap)}</button>
        </div>
        <div class="settings-row settings-row-stack">
          <div class="settings-row-head">
            <span>Press and hold bar<small>Tap a slot to swap its emoji</small></span>
            <button type="button" class="secondary-btn" id="reset-reactions-btn">Reset</button>
          </div>
          <div class="reaction-slots" id="reaction-slots">
            ${palette.map((emoji, idx) => `<button type="button" class="reaction-slot-btn" data-palette-slot="${idx}" aria-label="Reaction slot ${idx + 1}">${esc(emoji)}</button>`).join('')}
          </div>
          <div class="settings-emoji-picker hidden" id="settings-emoji-picker">
            <div class="settings-emoji-picker-head">
              <span id="settings-emoji-target-label">Pick an emoji</span>
              <button type="button" class="secondary-btn" id="settings-emoji-close">Close</button>
            </div>
            <div class="settings-emoji-custom-row">
              <input id="settings-emoji-search" class="field" type="search" placeholder="Search or paste any emoji…" autocomplete="off">
              <button type="button" class="primary-btn" id="settings-emoji-use">Use</button>
            </div>
            <div class="emoji-grid settings-emoji-grid" id="settings-emoji-grid"></div>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="flag-phase-head">
          <div class="settings-card-title" style="margin:0">Features</div>
          <button type="button" class="secondary-btn" id="reset-feature-flags-btn">Reset</button>
        </div>
        ${FEATURE_FLAG_PHASES.map((phase) => {
          const flags = FEATURE_FLAGS.filter((f) => f.phase === phase.id);
          const isLivePhase = phase.status === 'live';
          return `
            <details class="settings-disclosure flag-phase-group" ${phase.id === 1 ? 'open' : ''}>
              <summary>
                <span>Phase ${phase.id}: ${esc(phase.title)}</span>
                <span class="flag-phase-badge ${isLivePhase ? 'is-live' : 'is-planned'}">${isLivePhase ? 'Live' : 'Planned'}</span>
              </summary>
              ${flags.map((flag) => {
                const live = flag.status === 'live';
                const checked = live && isFlagEnabled(flag.id);
                return `
                  <div class="settings-row ${live ? '' : 'flag-planned-row'}">
                    <span>${esc(flag.label)}<small>${esc(flag.description)}</small></span>
                    ${live
                      ? `<input type="checkbox" role="switch" data-feature-flag="${esc(flag.id)}" ${checked ? 'checked' : ''}>`
                      : `<input type="checkbox" role="switch" disabled aria-disabled="true" title="Planned">`
                    }
                  </div>
                `;
              }).join('')}
            </details>
          `;
        }).join('')}
        <div class="flag-quick-actions" id="flag-quick-actions"></div>
      </div>

      <div class="settings-card">
        <div class="settings-card-title">Privacy &amp; security</div>
        <div class="settings-row">
          <span>End-to-end encryption<small id="e2ee-status-text">Checking…</small></span>
          <button class="secondary-btn" type="button" id="e2ee-backup-btn">…</button>
        </div>
        <div class="settings-row">
          <span>Link another device<small>Transfer keys &amp; history with a QR code</small></span>
          <button class="secondary-btn" type="button" id="e2ee-qr-link-btn">Link via QR</button>
        </div>
        <details class="settings-disclosure">
          <summary>Advanced encryption</summary>
          <div class="settings-row">
            <span>Device key<small id="e2ee-fp-text">Checking…</small></span>
            <button class="secondary-btn hidden" type="button" id="e2ee-sync-btn">Sync from backup</button>
          </div>
          <div class="settings-row">
            <span>Encrypt older messages<small>Lock messages sent before encryption was enabled</small></span>
            <button class="secondary-btn" type="button" id="e2ee-migrate-btn">Encrypt old chats</button>
          </div>
          <div class="settings-row">
            <span>Reset encryption key<small>Generate a new key for this device</small></span>
            <button class="secondary-btn" type="button" id="e2ee-reset-btn">Reset key</button>
          </div>
        </details>
        <div class="settings-row">
          <span>Two-factor authentication<small id="mfa-status-text">Checking…</small></span>
          <button class="secondary-btn" type="button" id="mfa-toggle-btn" disabled>…</button>
        </div>
        <div id="mfa-enroll-area" class="hidden"></div>
        <div class="settings-row">
          <span>Backup recovery codes<small id="backup-status-text">Checking…</small></span>
          <button class="secondary-btn" type="button" id="backup-gen-btn" disabled>Generate</button>
        </div>
        <div id="backup-codes-area" class="hidden"></div>
      </div>

      <div class="settings-card">
        <div class="settings-card-title">Developer options</div>
        <div class="settings-row">
          <span>Enable developer options<small>Tools for testing experimental features</small></span>
          <input type="checkbox" role="switch" id="dev-mode-toggle" ${state.devOptions?.enabled ? 'checked' : ''}>
        </div>
        <div id="dev-options-list" class="${state.devOptions?.enabled ? '' : 'hidden'}">
          <div class="settings-row">
            <span>Test 11 PM streak reminder<small>Preview the cold-streak notification now</small></span>
            <button type="button" class="secondary-btn" id="dev-test-streak-reminder">Trigger</button>
          </div>
          <div class="settings-row">
            <span>Preview 5-day streak pet<small>Show Stage 1 pet card inside any streak menu</small></span>
            <input type="checkbox" role="switch" id="dev-preview-pet-toggle" ${state.devOptions?.previewStreakPet ? 'checked' : ''}>
          </div>
          <div class="settings-row">
            <span>Realtime &amp; cache inspector<small>Show sync latency and connection status</small></span>
            <input type="checkbox" role="switch" id="dev-inspector-toggle" ${state.devOptions?.showInspector ? 'checked' : ''}>
          </div>
          <div class="settings-row">
            <span>View event triggers<small>Show hidden trigger and diagnostic messages in chat</small></span>
            <input type="checkbox" role="switch" id="dev-event-triggers-toggle" ${state.devOptions?.showEventTriggers ? 'checked' : ''}>
          </div>
          <div class="settings-row">
            <span>Glass opacity<small>Bar &amp; card tint (<strong id="dev-glass-opacity-val">${state.devOptions?.glassOpacity ?? 26}%</strong>)</small></span>
            <input type="range" id="dev-glass-opacity" min="8" max="75" value="${state.devOptions?.glassOpacity ?? 26}">
          </div>
          <div class="settings-row">
            <span>Glass blur<small>Backdrop blur radius (<strong id="dev-glass-blur-val">${state.devOptions?.glassBlur ?? 18}px</strong>)</small></span>
            <input type="range" id="dev-glass-blur" min="4" max="36" value="${state.devOptions?.glassBlur ?? 18}">
          </div>
          <div class="settings-row">
            <span>Liquid refraction<small>Displacement distortion (<strong id="dev-liquid-refract-val">${state.devOptions?.liquidRefraction ?? 22}</strong>)</small></span>
            <input type="range" id="dev-liquid-refract" min="0" max="48" value="${state.devOptions?.liquidRefraction ?? 22}">
          </div>
          <div class="settings-row">
            <span>Reset glass tuning<small>Restore default opacity, blur, and refraction</small></span>
            <button type="button" class="secondary-btn" id="dev-glass-reset">Reset</button>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-title">About</div>
        <div class="settings-row">
          <span>App version<small id="settings-app-version">v${esc(getNativeAppVersion() || window.WHISPER_VERSION || '')}</small></span>
          <button class="secondary-btn" type="button" id="settings-check-update-btn">Check for updates</button>
        </div>
        ${isNativeAndroid() ? `
          <div class="settings-row" id="settings-shizuku-row">
            <span>Shizuku silent updates<small id="settings-shizuku-sub">Checking Shizuku…</small></span>
            <div class="settings-row-actions">
              <button class="secondary-btn hidden" type="button" id="settings-shizuku-perm-btn">Grant access</button>
              <label class="toggle-switch hidden" id="settings-shizuku-toggle-wrap">
                <input type="checkbox" id="settings-shizuku-toggle">
                <span class="toggle-track"></span>
              </label>
            </div>
          </div>
        ` : ''}
      </div>
    </div>
  `;

  const renderFlagQuickActions = () => {
    const box = $('#flag-quick-actions', page);
    if (!box) return;
    const btns = [];
    if (isFlagEnabled('starredMessages')) {
      btns.push('<button type="button" class="secondary-btn" id="ff-starred-btn">Starred messages</button>');
    }
    if (isFlagEnabled('chatFolders')) {
      btns.push('<button type="button" class="secondary-btn" id="ff-folders-btn">Manage folders</button>');
    }
    if (isFlagEnabled('chatImport')) {
      btns.push('<button type="button" class="secondary-btn" id="ff-import-btn">Import chat</button>');
    }
    if (isFlagEnabled('appLockBiometric')) {
      btns.push(`<button type="button" class="secondary-btn" id="ff-applock-btn">${hasAppLockPin() ? 'App lock settings' : 'Set up App lock'}</button>`);
    }
    box.innerHTML = btns.join('');
    box.classList.toggle('hidden', btns.length === 0);
    $('#ff-starred-btn', box)?.addEventListener('click', () => {
      openStarredMessagesModal((cid) => {
        closeSettingsPage();
        if (cid) selectChat(cid);
      });
    });
    $('#ff-folders-btn', box)?.addEventListener('click', () => {
      openFoldersManagerModal(state.chats, () => renderChats());
    });
    $('#ff-import-btn', box)?.addEventListener('click', () => {
      openImportChatModal({
        activeChat: state.chats.find((c) => c.id === state.activeChatId) || null,
        onImported: ({ chat }) => {
          renderChats();
          if (chat?.id) {
            closeSettingsPage();
            selectChat(chat.id);
          }
        },
      });
    });
    $('#ff-applock-btn', box)?.addEventListener('click', () => {
      openAppLockSetupModal(() => renderFlagQuickActions());
    });
  };
  renderFlagQuickActions();

  $('#settings-back-btn', page).onclick = () => closeSettingsPage();
  page.querySelectorAll('[data-feature-flag]').forEach((cb) => {
    cb.onchange = () => {
      const id = cb.dataset.featureFlag;
      const next = setFeatureFlag(id, cb.checked);
      cb.checked = next;
      renderFlagQuickActions();
      settingsHandlersCache?.onFeatureFlagChange?.(id, next);
    };
  });
  $('#reset-feature-flags-btn', page)?.addEventListener('click', () => {
    resetFeatureFlags();
    page.querySelectorAll('[data-feature-flag]').forEach((cb) => {
      cb.checked = isFlagEnabled(cb.dataset.featureFlag);
    });
    renderFlagQuickActions();
    settingsHandlersCache?.onFeatureFlagChange?.('*', null);
    showToast('Feature flags reset');
  });
  $('#settings-own-avatar', page)?.addEventListener('click', () => openAvatarLightbox(state.user));
  $('#settings-check-update-btn', page)?.addEventListener('click', async () => {
    const btn = $('#settings-check-update-btn', page);
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Checking…';
    }
    try {
      await window.WhisperCheckAppUpdate?.(true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Check for updates';
      }
    }
  });

  if (isNativeAndroid()) {
    const renderShizukuRow = (overrideStatus = null) => {
      const st = overrideStatus || getNativeShizukuStatus();
      const sub = $('#settings-shizuku-sub', page);
      const permBtn = $('#settings-shizuku-perm-btn', page);
      const toggleWrap = $('#settings-shizuku-toggle-wrap', page);
      const toggleEl = $('#settings-shizuku-toggle', page);
      if (!sub || !permBtn || !toggleWrap || !toggleEl) return;

      if (!st.installed) {
        sub.textContent = 'Install Shizuku app to update silently without installer prompts';
        permBtn.classList.add('hidden');
        toggleWrap.classList.add('hidden');
      } else if (!st.running) {
        sub.textContent = 'Shizuku is installed but not running — start it in Shizuku app';
        permBtn.classList.remove('hidden');
        permBtn.textContent = 'Refresh';
        toggleWrap.classList.add('hidden');
      } else if (!st.granted) {
        sub.textContent = 'Grant Shizuku permission for silent APK updates';
        permBtn.classList.remove('hidden');
        permBtn.textContent = 'Grant access';
        toggleWrap.classList.add('hidden');
      } else {
        sub.textContent = st.enabled
          ? 'Enabled · APK updates install silently without prompts'
          : 'Ready · Enable to skip Android package installer prompts';
        permBtn.classList.add('hidden');
        toggleWrap.classList.remove('hidden');
        toggleEl.checked = Boolean(st.enabled);
      }
    };

    renderShizukuRow();
    window.WhisperOnShizukuStatusChanged = (raw) => {
      try {
        renderShizukuRow(typeof raw === 'string' ? JSON.parse(raw) : raw);
      } catch {
        renderShizukuRow();
      }
    };

    $('#settings-shizuku-perm-btn', page)?.addEventListener('click', () => {
      const st = getNativeShizukuStatus();
      if (!st.running) {
        renderShizukuRow();
        if (!getNativeShizukuStatus().running) showToast('Start Shizuku service first');
        return;
      }
      requestNativeShizukuPermission();
    });

    $('#settings-shizuku-toggle', page)?.addEventListener('change', (e) => {
      const next = setNativeShizukuUpdateEnabled(e.target.checked);
      renderShizukuRow(next);
      showToast(next.enabled ? 'Shizuku silent updates enabled' : 'Shizuku silent updates disabled');
    });
  }

  const themePickerBtn = $('#theme-picker-btn', page);
  const customDeleteBtn = $('#custom-theme-delete-btn', page);
  if (themePickerBtn) {
    themePickerBtn.onclick = () => {
      openThemePickerModal((val) => {
        onThemeChange?.(val);
        const meta = getThemeMeta(val);
        const labelEl = $('#theme-picker-label', page);
        const trioEl = themePickerBtn.querySelector('.theme-swatch-trio');
        if (labelEl) labelEl.textContent = meta.label;
        if (trioEl) {
          trioEl.innerHTML = (meta.swatches || []).slice(0, 3).map((hex) => `<i style="background:${esc(hex)}"></i>`).join('');
        }
        customDeleteBtn?.classList.toggle('hidden', !String(val || '').startsWith('custom:'));
      });
    };
  }

  $('#frosted-toggle', page)?.addEventListener('change', (e) => {
    const enabled = setFrostedGlass(e.target.checked);
    document.body.classList.toggle('frosted-bars', enabled);
    if (enabled) {
      document.body.classList.remove('liquid-glass');
      const lq = $('#liquid-glass-toggle', page);
      if (lq) lq.checked = false;
    }
  });

  $('#liquid-glass-toggle', page)?.addEventListener('change', (e) => {
    const enabled = setLiquidGlass(e.target.checked);
    document.body.classList.toggle('liquid-glass', enabled);
    if (enabled) {
      document.body.classList.remove('frosted-bars');
      const fr = $('#frosted-toggle', page);
      if (fr) fr.checked = false;
    }
  });

  $('#custom-theme-create-btn', page)?.addEventListener('click', () => {
    openCustomThemeStudioModal((created) => {
      onThemeChange?.(`custom:${created.id}`);
      renderSettingsContent();
    });
  });

  customDeleteBtn?.addEventListener('click', () => {
    const active = String(state.user.theme || '');
    if (!active.startsWith('custom:')) return;
    if (!window.confirm('Delete this custom theme?')) return;
    deleteCustomTheme(active);
    onThemeChange?.('aero');
    renderSettingsContent();
    showToast('Custom theme deleted');
  });

  $('#sound-toggle', page).onchange = (e) => {
    state.soundEnabled = e.target.checked;
    localStorage.setItem('whisper-sound', state.soundEnabled ? 'true' : 'false');
    renderChats();
  };

  const devModeToggle = $('#dev-mode-toggle', page);
  const devList = $('#dev-options-list', page);
  devModeToggle?.addEventListener('change', (e) => {
    const next = setDevOption('enabled', e.target.checked);
    devList?.classList.toggle('hidden', !next.enabled);
    window.WhisperUpdateDevInspector?.();
  });
  $('#dev-preview-pet-toggle', page)?.addEventListener('change', (e) => {
    setDevOption('previewStreakPet', e.target.checked);
  });
  $('#dev-inspector-toggle', page)?.addEventListener('change', (e) => {
    setDevOption('showInspector', e.target.checked);
    window.WhisperUpdateDevInspector?.();
  });
  $('#dev-event-triggers-toggle', page)?.addEventListener('change', (e) => {
    setDevOption('showEventTriggers', e.target.checked);
    window.WhisperReloadActiveChatForDebug?.();
  });
  $('#dev-test-streak-reminder', page)?.addEventListener('click', () => {
    window.WhisperTriggerColdStreakReminderTest?.();
  });

  const opacitySlider = $('#dev-glass-opacity', page);
  const blurSlider = $('#dev-glass-blur', page);
  const refractSlider = $('#dev-liquid-refract', page);
  opacitySlider?.addEventListener('input', (e) => {
    const next = setDevNumberOption('glassOpacity', e.target.value, 8, 75);
    const valEl = $('#dev-glass-opacity-val', page);
    if (valEl) valEl.textContent = `${next.glassOpacity}%`;
    window.WhisperApplyGlassTuning?.();
  });
  blurSlider?.addEventListener('input', (e) => {
    const next = setDevNumberOption('glassBlur', e.target.value, 4, 36);
    const valEl = $('#dev-glass-blur-val', page);
    if (valEl) valEl.textContent = `${next.glassBlur}px`;
    window.WhisperApplyGlassTuning?.();
  });
  refractSlider?.addEventListener('input', (e) => {
    const next = setDevNumberOption('liquidRefraction', e.target.value, 0, 48);
    const valEl = $('#dev-liquid-refract-val', page);
    if (valEl) valEl.textContent = `${next.liquidRefraction}`;
    window.WhisperApplyGlassTuning?.();
  });
  $('#dev-glass-reset', page)?.addEventListener('click', () => {
    const next = resetDevGlassOptions();
    if (opacitySlider) opacitySlider.value = String(next.glassOpacity);
    if (blurSlider) blurSlider.value = String(next.glassBlur);
    if (refractSlider) refractSlider.value = String(next.liquidRefraction);
    const oVal = $('#dev-glass-opacity-val', page);
    const bVal = $('#dev-glass-blur-val', page);
    const rVal = $('#dev-liquid-refract-val', page);
    if (oVal) oVal.textContent = `${next.glassOpacity}%`;
    if (bVal) bVal.textContent = `${next.glassBlur}px`;
    if (rVal) rVal.textContent = `${next.liquidRefraction}`;
    window.WhisperApplyGlassTuning?.();
    showToast('Glass tuning reset');
  });

  const wirePlatformSettings = () => {
    const notifyBtn = $('#notify-enable', page);
    if (notifyBtn) {
      notifyBtn.onclick = async () => {
        if (isNativeAndroid()) {
          const caps = getNativeCapabilities() || {};
          if (caps.notificationsGranted) {
            openNativeNotificationSettings();
          } else {
            requestNativeNotifications();
          }
          return;
        }
        if (!('Notification' in window)) {
          showToast('Notifications are not supported in this browser');
          return;
        }
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          const pushed = await api.registerWebPush().catch(() => false);
          showToast(pushed ? 'Background push notifications enabled' : 'Browser notifications enabled');
        } else {
          showToast('Permission was not granted');
        }
      };
    }

    const testBtn = $('#notify-test-btn', page);
    if (testBtn) {
      testBtn.onclick = () => {
        sendNativeTestNotification();
        showToast('Test notification sent');
      };
    }

    const bgToggle = $('#android-bg-toggle', page);
    if (bgToggle) {
      bgToggle.onchange = (e) => {
        setNativeBackgroundSync(e.target.checked);
        showToast(e.target.checked ? 'Background sync on' : 'Background sync paused');
      };
    }

    const batteryBtn = $('#android-battery-btn', page);
    if (batteryBtn) {
      batteryBtn.onclick = () => requestIgnoreBatteryOptimizations();
    }

    const bubblesBtn = $('#android-bubbles-btn', page);
    if (bubblesBtn) {
      bubblesBtn.onclick = () => openNativeBubbleSettings();
    }

    const winStartupToggle = $('#win-startup-toggle', page);
    if (winStartupToggle) {
      winStartupToggle.onchange = (e) => {
        setWindowsStartup(e.target.checked);
        showToast(e.target.checked ? 'Will launch on Windows startup' : 'Removed from Windows startup');
      };
    }

    const winTrayToggle = $('#win-tray-toggle', page);
    if (winTrayToggle) {
      winTrayToggle.onchange = (e) => {
        setWindowsMinimizeToTray(e.target.checked);
        showToast(e.target.checked ? 'Window closes to system tray' : 'Closing window exits Whisper');
      };
    }
  };

  wirePlatformSettings();
  window.WhisperOnNativeCapsChanged = () => {
    if (!isSettingsPageOpen()) return;
    const block = $('#notify-settings-block', page);
    if (block) block.innerHTML = renderNotificationSettingsInner();
    const caps = getNativeCapabilities() || {};
    const bgToggle = $('#android-bg-toggle', page);
    if (bgToggle) bgToggle.checked = Boolean(caps.backgroundSyncEnabled);
    const batStatus = $('#android-battery-status', page);
    const batBtn = $('#android-battery-btn', page);
    if (batStatus && batBtn) {
      batStatus.textContent = caps.batteryOptimized
        ? 'Battery saver may delay background alerts'
        : 'Unrestricted background delivery enabled';
      batBtn.textContent = caps.batteryOptimized ? 'Allow background' : 'Settings';
    }
    const bubStatus = $('#android-bubbles-status', page);
    if (bubStatus) {
      bubStatus.textContent = caps.bubblesEnabled !== false
        ? 'Android floating chat bubbles allowed'
        : 'Enable bubbles in Android system settings';
    }
    const winStartupToggle = $('#win-startup-toggle', page);
    if (winStartupToggle) winStartupToggle.checked = Boolean(caps.launchOnStartup);
    const winTrayToggle = $('#win-tray-toggle', page);
    if (winTrayToggle) winTrayToggle.checked = caps.minimizeToTray !== false;
    wirePlatformSettings();
  };

  // Custom Chat Theme wiring
  const syncThemePreview = () => {
    const t = state.chatTheme || {};
    const prev = $('#chat-theme-preview', page);
    const dimEl = $('#chat-theme-preview-dim', page);
    const mineEl = $('#ctp-mine', page);
    const theirsEl = $('#ctp-theirs', page);
    const safeBg = safeImageUrl(t.bgImage);
    if (prev) {
      prev.style.backgroundImage = safeBg ? `url("${safeBg}")` : '';
      prev.style.backgroundColor = safeBg ? '' : (t.chatBg || '');
      prev.classList.toggle('has-bg', Boolean(safeBg));
    }
    if (dimEl) {
      dimEl.style.opacity = t.bgImage ? String(t.bgDim ?? 0.22) : '0';
    }
    if (mineEl) {
      mineEl.style.background = t.mineBg || '';
      mineEl.style.color = t.mineText || '';
    }
    if (theirsEl) {
      theirsEl.style.background = t.theirsBg || '';
      theirsEl.style.color = t.theirsText || '';
    }
    const mineInput = $('#chat-mine-color', page);
    const theirsInput = $('#chat-theirs-color', page);
    const canvasInput = $('#chat-canvas-color', page);
    if (mineInput) mineInput.value = t.mineBg || '#70a993';
    if (theirsInput) theirsInput.value = t.theirsBg || '#ffffff';
    if (canvasInput) canvasInput.value = t.chatBg || '#f7f9f8';
    const bgStatus = $('#chat-bg-status', page);
    const bgClear = $('#chat-bg-clear', page);
    if (bgStatus) bgStatus.textContent = t.bgImage ? 'Custom background photo active' : 'Optional image behind conversations';
    if (bgClear) bgClear.classList.toggle('hidden', !t.bgImage);
    page.querySelectorAll('[data-theme-preset]').forEach((pill) => {
      const p = CHAT_THEME_PRESETS.find((x) => x.id === pill.dataset.themePreset);
      pill.classList.toggle(
        'active',
        Boolean(p && (t.mineBg || '') === p.mineBg && (t.theirsBg || '') === p.theirsBg && (t.chatBg || '') === (p.chatBg || '')),
      );
    });
    onChatThemeChange?.();
  };

  syncThemePreview();

  page.querySelectorAll('[data-theme-preset]').forEach((pill) => {
    pill.onclick = () => {
      const p = CHAT_THEME_PRESETS.find((x) => x.id === pill.dataset.themePreset);
      if (!p) return;
      setChatTheme({ mineBg: p.mineBg, theirsBg: p.theirsBg, chatBg: p.chatBg || '' });
      syncThemePreview();
    };
  });

  $('#chat-mine-color', page).oninput = (e) => {
    setChatTheme({ mineBg: e.target.value });
    syncThemePreview();
  };

  $('#chat-theirs-color', page).oninput = (e) => {
    setChatTheme({ theirsBg: e.target.value });
    syncThemePreview();
  };

  $('#chat-canvas-color', page).oninput = (e) => {
    setChatTheme({ chatBg: e.target.value });
    syncThemePreview();
  };

  $('#chat-bg-upload', page).onclick = () => $('#chat-bg-file', page)?.click();
  $('#chat-bg-file', page).onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressWallpaperImage(file);
      setChatTheme({ bgImage: dataUrl });
      syncThemePreview();
      showToast('Chat wallpaper updated');
    } catch (error) {
      showToast(error.message || 'Could not apply wallpaper');
    }
    e.target.value = '';
  };

  $('#chat-bg-clear', page).onclick = () => {
    setChatTheme({ bgImage: '' });
    syncThemePreview();
    showToast('Chat wallpaper removed');
  };

  $('#chat-bg-dim', page).oninput = (e) => {
    setChatTheme({ bgDim: Number(e.target.value) / 100 });
    syncThemePreview();
  };

  $('#reset-chat-theme-btn', page).onclick = () => {
    resetChatTheme();
    const mineInput = $('#chat-mine-color', page);
    const theirsInput = $('#chat-theirs-color', page);
    const canvasInput = $('#chat-canvas-color', page);
    const dimInput = $('#chat-bg-dim', page);
    if (mineInput) mineInput.value = '#70a993';
    if (theirsInput) theirsInput.value = '#ffffff';
    if (canvasInput) canvasInput.value = '#f7f9f8';
    if (dimInput) dimInput.value = '22';
    syncThemePreview();
    showToast('Chat theme reset to default');
  };

  // Reaction customization
  let activeTarget = null; // { kind: 'double' } | { kind: 'slot', index: number }
  const pickerEl = $('#settings-emoji-picker', page);
  const pickerLabelEl = $('#settings-emoji-target-label', page);
  const pickerSearchEl = $('#settings-emoji-search', page);
  const pickerGridEl = $('#settings-emoji-grid', page);
  const doubleBtn = $('#double-tap-emoji-btn', page);

  const clearEditingHighlight = () => {
    doubleBtn?.classList.remove('editing');
    page.querySelectorAll('[data-palette-slot]').forEach((b) => b.classList.remove('editing'));
  };

  const closeReactionPicker = () => {
    activeTarget = null;
    pickerEl?.classList.add('hidden');
    clearEditingHighlight();
  };

  const applyEmojiChoice = (chosen) => {
    const emoji = String(chosen || '').trim();
    if (!emoji || !activeTarget) return;
    if (activeTarget.kind === 'double') {
      const saved = setDoubleTapEmoji(emoji);
      if (doubleBtn) doubleBtn.textContent = saved;
      showToast('Double-tap reaction updated');
    } else {
      const next = [...(state.reactionPalette?.length ? state.reactionPalette : DEFAULT_REACTION_PALETTE)];
      next[activeTarget.index] = emoji;
      const saved = setReactionPalette(next);
      const slotBtn = page.querySelector(`[data-palette-slot="${activeTarget.index}"]`);
      if (slotBtn) slotBtn.textContent = saved[activeTarget.index] || emoji;
      showToast('Reaction bar updated');
    }
    closeReactionPicker();
  };

  const renderSettingsEmojiGrid = (query = '') => {
    if (!pickerGridEl) return;
    const matches = searchEmojis(query);
    pickerGridEl.innerHTML = matches.length
      ? matches
          .map(
            (item) =>
              `<button type="button" class="emoji-cell" data-settings-emoji="${esc(item.emoji)}" title=":${esc(item.name)}:">${item.emoji}</button>`,
          )
          .join('')
      : '<div class="people-empty">No matching emojis — paste any emoji above and tap Use.</div>';
    pickerGridEl.querySelectorAll('[data-settings-emoji]').forEach((cell) => {
      cell.onclick = () => applyEmojiChoice(cell.dataset.settingsEmoji);
    });
  };

  const openReactionPicker = (target, triggerBtn) => {
    const isSame =
      activeTarget &&
      activeTarget.kind === target.kind &&
      (target.kind === 'double' || activeTarget.index === target.index);
    if (isSame && !pickerEl.classList.contains('hidden')) {
      closeReactionPicker();
      return;
    }
    activeTarget = target;
    clearEditingHighlight();
    triggerBtn?.classList.add('editing');
    pickerLabelEl.textContent =
      target.kind === 'double'
        ? 'Pick emoji for double-tap'
        : `Pick emoji for bar slot ${target.index + 1}`;
    pickerSearchEl.value = '';
    renderSettingsEmojiGrid('');
    pickerEl.classList.remove('hidden');
  };

  doubleBtn.onclick = () => openReactionPicker({ kind: 'double' }, doubleBtn);
  page.querySelectorAll('[data-palette-slot]').forEach((btn) => {
    btn.onclick = () =>
      openReactionPicker({ kind: 'slot', index: Number(btn.dataset.paletteSlot) }, btn);
  });

  pickerSearchEl.oninput = (e) => renderSettingsEmojiGrid(e.target.value);
  $('#settings-emoji-use', page).onclick = () => {
    const raw = pickerSearchEl.value.trim();
    if (!raw) {
      showToast('Type or paste an emoji first');
      return;
    }
    const matches = searchEmojis(raw);
    const chosen = /^\p{Extended_Pictographic}/u.test(raw) ? raw : matches[0]?.emoji || raw;
    applyEmojiChoice(chosen);
  };
  $('#settings-emoji-close', page).onclick = closeReactionPicker;

  $('#reset-reactions-btn', page).onclick = () => {
    const defDouble = setDoubleTapEmoji(DEFAULT_DOUBLE_TAP_EMOJI);
    const defPalette = setReactionPalette(DEFAULT_REACTION_PALETTE);
    if (doubleBtn) doubleBtn.textContent = defDouble;
    page.querySelectorAll('[data-palette-slot]').forEach((btn) => {
      const idx = Number(btn.dataset.paletteSlot);
      if (defPalette[idx]) btn.textContent = defPalette[idx];
    });
    closeReactionPicker();
    showToast('Reactions reset to defaults');
  };

  $('#sign-out', page).onclick = async () => {
    closeSettingsPage(true);
    await onSignOut?.();
  };

  const renderBackupCodesBox = (codes, noticeText = 'Save these single-use codes somewhere safe. They work for 2FA recovery and instant password reset (no email needed).') => {
    const area = $('#backup-codes-area', page);
    if (!area) return;
    area.classList.remove('hidden');
    area.innerHTML = `
      <div class="mfa-enroll-box">
        <p style="margin:0 0 8px;text-align:left">${esc(noticeText)}</p>
        <div class="backup-codes-grid">
          ${codes.map((c) => `<div class="backup-code-chip">${esc(c)}</div>`).join('')}
        </div>
        <div class="backup-actions">
          <button type="button" class="secondary-btn" id="backup-copy-btn">Copy all</button>
          <button type="button" class="secondary-btn" id="backup-dl-btn">Download .txt</button>
        </div>
      </div>
    `;
    const textPayload = `Whisper Aero Backup Recovery Codes (@${state.user.username})\nEach code can be used once for 2FA or password reset.\n\n${codes.join('\n')}\n`;
    $('#backup-copy-btn', area).onclick = async () => {
      try {
        await navigator.clipboard.writeText(textPayload);
        showToast('Backup codes copied');
      } catch {
        showToast('Copy unavailable — use Download .txt');
      }
    };
    $('#backup-dl-btn', area).onclick = () => {
      const blob = new Blob([textPayload], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `whisper-backup-codes-${state.user.username || 'account'}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };
  };

  let currentRemaining = 0;

  const refreshSecurityState = async () => {
    const e2eeText = $('#e2ee-status-text', page);
    const e2eeFpText = $('#e2ee-fp-text', page);
    const e2eeBtn = $('#e2ee-backup-btn', page);
    const e2eeSyncBtn = $('#e2ee-sync-btn', page);
    const e2eeResetBtn = $('#e2ee-reset-btn', page);
    const e2eeQrBtn = $('#e2ee-qr-link-btn', page);
    const migrateBtn = $('#e2ee-migrate-btn', page);
    const reloadAfterE2ee = async () => {
      await refreshSecurityState();
      await window.WhisperReloadChatsAfterE2ee?.();
    };
    if (e2eeQrBtn) {
      e2eeQrBtn.onclick = () => openDeviceLinkModal({ openModal, closeModal, onKeysLinked: reloadAfterE2ee });
    }
    if (e2eeText && e2eeBtn) {
      const st = getE2eeStatus();
      e2eeSyncBtn?.classList.toggle('hidden', !st.hasCloudBackup);
      if (e2eeSyncBtn) {
        e2eeSyncBtn.onclick = () => openE2eeUnlockModal(reloadAfterE2ee, { isMismatch: st.keyMismatch });
      }
      if (e2eeFpText) {
        e2eeFpText.textContent = st.fingerprint ? `Key ID: ${st.fingerprint}` : 'P-256 device key';
      }
      if (st.needsUnlock) {
        if (!st.hasCloudBackup) {
          e2eeText.textContent = 'Key is on another device. Set a passphrase there, or reset below.';
          e2eeBtn.textContent = 'Sync / Reset';
        } else {
          e2eeText.textContent = st.keyMismatch
            ? 'Key mismatch. Tap Sync from backup and enter your passphrase.'
            : 'Locked on this device. Enter your passphrase to read chats.';
          e2eeBtn.textContent = 'Unlock key';
        }
        e2eeBtn.onclick = () => openE2eeUnlockModal(reloadAfterE2ee, { isMismatch: st.keyMismatch });
      } else if (st.ready) {
        e2eeText.textContent = st.hasCloudBackup
          ? 'Active & backed up'
          : 'Active on this device';
        e2eeBtn.textContent = st.hasCloudBackup ? 'Change passphrase' : 'Back up key';
        e2eeBtn.onclick = () => openE2eePassphraseModal(reloadAfterE2ee);
      } else {
        e2eeText.textContent = 'Unavailable in this browser';
        e2eeBtn.disabled = true;
      }
    }
    if (e2eeResetBtn) {
      e2eeResetBtn.onclick = async () => {
        if (!window.confirm('Generate a brand new encryption key? Old encrypted messages from your previous key will remain unreadable, and you can set a new passphrase.')) {
          return;
        }
        e2eeResetBtn.disabled = true;
        e2eeResetBtn.textContent = 'Resetting…';
        try {
          await resetE2eeKeys();
          showToast('New encryption key generated');
          await reloadAfterE2ee();
          openE2eePassphraseModal(reloadAfterE2ee);
        } catch (err) {
          showToast(err.message || 'Could not reset key');
        } finally {
          e2eeResetBtn.disabled = false;
          e2eeResetBtn.textContent = 'Reset key';
        }
      };
    }
    if (migrateBtn) {
      migrateBtn.onclick = async () => {
        if (getE2eeStatus().needsUnlock) {
          openE2eeUnlockModal(refreshSecurityState);
          return;
        }
        migrateBtn.disabled = true;
        migrateBtn.textContent = 'Encrypting…';
        try {
          const { encryptedCount, skippedChats } = await api.encryptLegacyMessagesForUser(state.user.id, state.chats);
          if (encryptedCount > 0) {
            showToast(`Encrypted ${encryptedCount} past message${encryptedCount === 1 ? '' : 's'}!`);
          } else if (skippedChats > 0) {
            showToast('Contacts must open Whisper once to exchange encryption keys first');
          } else {
            showToast('All your sent messages are already encrypted');
          }
        } catch (err) {
          showToast(err.message || 'Could not encrypt past messages');
        } finally {
          migrateBtn.disabled = false;
          migrateBtn.textContent = 'Encrypt old chats';
        }
      };
    }

    const mfaText = $('#mfa-status-text', page);
    const mfaBtn = $('#mfa-toggle-btn', page);
    const backupText = $('#backup-status-text', page);
    const backupBtn = $('#backup-gen-btn', page);
    if (!mfaText || !mfaBtn || !backupText || !backupBtn) return;

    try {
      const [mfa, codesStatus] = await Promise.all([
        api.getMfaStatus(),
        api.getBackupCodesStatus().catch(() => ({ remaining: 0 })),
      ]);

      currentRemaining = codesStatus?.remaining || 0;
      backupText.textContent = currentRemaining > 0
        ? `${currentRemaining} unused code${currentRemaining === 1 ? '' : 's'} remaining`
        : 'Not set up (recommended for password reset)';
      backupBtn.textContent = currentRemaining > 0 ? 'Regenerate' : 'Generate';
      backupBtn.disabled = false;

      if (mfa.enabled) {
        const factor = mfa.totpFactors[0];
        mfaText.textContent = 'Enabled (Authenticator app)';
        mfaBtn.textContent = 'Disable';
        mfaBtn.disabled = false;
        mfaBtn.onclick = async () => {
          mfaBtn.disabled = true;
          try {
            await api.unenrollTotp(factor.id);
            showToast('2FA disabled');
            await refreshSecurityState();
          } catch (error) {
            mfaBtn.disabled = false;
            showToast(error.message || 'Could not disable 2FA');
          }
        };
      } else {
        mfaText.textContent = 'Optional · Not enabled';
        mfaBtn.textContent = 'Enable 2FA';
        mfaBtn.disabled = false;
        mfaBtn.onclick = async () => {
          mfaBtn.disabled = true;
          try {
            const enrolled = await api.enrollTotp();
            const area = $('#mfa-enroll-area', page);
            area.classList.remove('hidden');
            area.innerHTML = `
              <div class="mfa-enroll-box">
                <div class="mfa-qr-wrap"><img src="${esc(enrolled.totp.qr_code)}" alt="Scan QR code in your authenticator app"></div>
                <p style="margin:0 0 6px">Scan with Google Authenticator, Authy, or 1Password, or enter key manually:</p>
                <div class="mfa-secret">${esc(enrolled.totp.secret)}</div>
                <input class="field auth-code-input" id="mfa-verify-input" inputmode="numeric" maxlength="8" placeholder="6-digit code">
                <div class="backup-actions" style="margin-top:10px">
                  <button type="button" class="secondary-btn" id="mfa-cancel-btn">Cancel</button>
                  <button type="button" class="primary-btn" id="mfa-confirm-btn">Verify &amp; enable</button>
                </div>
              </div>
            `;
            $('#mfa-cancel-btn', area).onclick = () => {
              area.classList.add('hidden');
              area.innerHTML = '';
              mfaBtn.disabled = false;
            };
            $('#mfa-confirm-btn', area).onclick = async () => {
              const code = $('#mfa-verify-input', area).value.trim();
              if (!/^\d{6}$/.test(code)) {
                showToast('Enter the 6-digit code from your app');
                return;
              }
              $('#mfa-confirm-btn', area).disabled = true;
              try {
                await api.verifyTotp(enrolled.id, code);
                area.classList.add('hidden');
                area.innerHTML = '';
                showToast('2FA enabled!');
                if (currentRemaining === 0) {
                  const generated = await api.generateBackupCodes();
                  renderBackupCodesBox(generated.codes, '2FA enabled! Save these single-use backup codes in case you lose your authenticator app or forget your password:');
                }
                await refreshSecurityState();
              } catch (error) {
                $('#mfa-confirm-btn', area).disabled = false;
                showToast(error.message || 'Invalid verification code');
              }
            };
          } catch (error) {
            mfaBtn.disabled = false;
            showToast(error.message || 'Could not start 2FA setup');
          }
        };
      }

      backupBtn.onclick = async () => {
        backupBtn.disabled = true;
        try {
          const generated = await api.generateBackupCodes();
          renderBackupCodesBox(generated.codes);
          await refreshSecurityState();
          showToast('New backup codes generated');
        } catch (error) {
          backupBtn.disabled = false;
          showToast(error.message || 'Could not generate backup codes');
        }
      };
    } catch {
      mfaText.textContent = 'Unavailable';
      backupText.textContent = 'Unavailable';
    }
  };

  refreshSecurityState();
}

export async function openSettingsPage(handlers = {}) {
  if (!settingsPanelRendered) {
    await renderSettingsContent(handlers);
  } else if (handlers.onThemeChange || handlers.onChatThemeChange || handlers.onSignOut || handlers.onFeatureFlagChange) {
    settingsHandlersCache = handlers;
  }
  activateWorkspacePanel('settings');
}

export function preloadHomePanels({ onRefreshInbox, onThemeChange, onChatThemeChange, onSignOut, onFeatureFlagChange } = {}) {
  if (onRefreshInbox) lastRefreshCb = onRefreshInbox;
  renderRequestsContent(lastRequestsTab, onRefreshInbox);
  renderPeopleContent(onRefreshInbox);
  renderSettingsContent({ onThemeChange, onChatThemeChange, onSignOut, onFeatureFlagChange });
  syncHomePagerTrack(activeHomeTab);
}

export function openCustomThemeStudioModal(onSaved) {
  let draftBgImage = '';
  openModal(`
    <h2>Create custom theme</h2>
    <p>Pick colors and an optional background image.</p>
    <label class="field-label" for="ct-name">Theme name</label>
    <input class="field" id="ct-name" maxlength="32" placeholder="Midnight Mint">
    <div class="settings-row" style="margin-top:8px">
      <span>Dark base</span>
      <input type="checkbox" id="ct-is-dark" checked>
    </div>
    <div class="settings-row">
      <span>App background</span>
      <input type="color" class="color-swatch-input" id="ct-app-bg" value="#121817">
    </div>
    <div class="settings-row">
      <span>Sidebar &amp; cards</span>
      <input type="color" class="color-swatch-input" id="ct-panel-bg" value="#1b2422">
    </div>
    <div class="settings-row">
      <span>Accent color</span>
      <input type="color" class="color-swatch-input" id="ct-accent" value="#5d9b84">
    </div>
    <div class="settings-row">
      <span>Your bubbles</span>
      <input type="color" class="color-swatch-input" id="ct-mine-bg" value="#4c8c77">
    </div>
    <div class="settings-row">
      <span>Their bubbles</span>
      <input type="color" class="color-swatch-input" id="ct-theirs-bg" value="#24312e">
    </div>
    <div class="settings-row">
      <span>Wallpaper image<small id="ct-bg-status">Optional</small></span>
      <div style="display:flex;gap:6px">
        <input type="file" id="ct-bg-file" accept="image/*" hidden>
        <button type="button" class="secondary-btn" id="ct-bg-upload">Choose</button>
        <button type="button" class="secondary-btn hidden" id="ct-bg-clear">Clear</button>
      </div>
    </div>
    <div class="settings-row">
      <span>Wallpaper dim</span>
      <input type="range" id="ct-bg-dim" min="0" max="75" value="22" style="width:120px">
    </div>
    <div class="modal-actions">
      <button class="secondary-btn" value="cancel">Cancel</button>
      <button class="primary-btn" type="button" id="ct-save-btn">Save theme</button>
    </div>
  `, { mode: 'page', title: 'Custom theme' });

  const darkBox = $('#ct-is-dark');
  darkBox.onchange = () => {
    if (darkBox.checked) {
      $('#ct-app-bg').value = '#121817';
      $('#ct-panel-bg').value = '#1b2422';
      $('#ct-theirs-bg').value = '#24312e';
    } else {
      $('#ct-app-bg').value = '#eef5f4';
      $('#ct-panel-bg').value = '#ffffff';
      $('#ct-theirs-bg').value = '#ffffff';
    }
  };

  $('#ct-bg-upload').onclick = () => $('#ct-bg-file').click();
  $('#ct-bg-file').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      draftBgImage = await compressWallpaperImage(file);
      $('#ct-bg-status').textContent = 'Image selected';
      $('#ct-bg-clear').classList.remove('hidden');
    } catch (err) {
      showToast(err.message || 'Could not load image');
    } finally {
      e.target.value = '';
    }
  };
  $('#ct-bg-clear').onclick = () => {
    draftBgImage = '';
    $('#ct-bg-status').textContent = 'Optional';
    $('#ct-bg-clear').classList.add('hidden');
  };

  $('#ct-save-btn').onclick = () => {
    const name = $('#ct-name').value.trim();
    if (!name) {
      showToast('Enter a theme name');
      return;
    }
    try {
      const created = saveCustomTheme({
        name,
        isDark: darkBox.checked,
        appBg: $('#ct-app-bg').value,
        panelBg: $('#ct-panel-bg').value,
        accent: $('#ct-accent').value,
        mineBg: $('#ct-mine-bg').value,
        theirsBg: $('#ct-theirs-bg').value,
        bgImage: draftBgImage,
        bgDim: Number($('#ct-bg-dim').value) / 100,
      });
      closeModal();
      showToast(`Saved "${created.name}"`);
      onSaved?.(created);
    } catch (err) {
      showToast(err.message || 'Could not save theme');
    }
  };
}

export function openE2eePassphraseModal(onSaved) {
  openModal(`
    <h2>Secret chat passphrase</h2>
    <p>Encrypts your private key before saving it to Supabase so you can unlock encrypted chats on another phone or browser. Even Whisper/Supabase cannot read this passphrase.</p>
    <label class="field-label" for="e2ee-pass-1">Passphrase (6+ characters)</label>
    <input class="field" id="e2ee-pass-1" type="password" autocomplete="new-password" minlength="6" maxlength="128" placeholder="Enter a memorable passphrase">
    <label class="field-label" for="e2ee-pass-2">Confirm passphrase</label>
    <input class="field" id="e2ee-pass-2" type="password" autocomplete="new-password" minlength="6" maxlength="128" placeholder="Re-enter passphrase">
    <div class="modal-actions">
      <button class="secondary-btn" value="cancel">Cancel</button>
      <button class="primary-btn" type="button" id="e2ee-pass-save">Save encrypted backup</button>
    </div>
  `);
  $('#e2ee-pass-save').onclick = async () => {
    const p1 = $('#e2ee-pass-1').value;
    const p2 = $('#e2ee-pass-2').value;
    if (p1.length < 6) {
      showToast('Passphrase must be at least 6 characters');
      return;
    }
    if (p1 !== p2) {
      showToast('Passphrases do not match');
      return;
    }
    $('#e2ee-pass-save').disabled = true;
    $('#e2ee-pass-save').textContent = 'Encrypting…';
    try {
      await saveEncryptedKeyBackup(p1);
      closeModal();
      showToast('Encrypted key backup saved');
      onSaved?.();
    } catch (error) {
      $('#e2ee-pass-save').disabled = false;
      $('#e2ee-pass-save').textContent = 'Save encrypted backup';
      showToast(error.message || 'Could not save backup');
    }
  };
}

export function openE2eeUnlockModal(onUnlocked, { isMismatch = false } = {}) {
  const hasBackup = getE2eeStatus().hasCloudBackup;
  const heading = !hasBackup
    ? 'Encryption key on another device'
    : isMismatch
      ? 'Sync encryption key'
      : 'Unlock encrypted chats';
  const desc = !hasBackup
    ? 'Your encryption key is stored on another device without a passphrase backup yet. Set a Secret Chat Passphrase on your other device first, then tap Unlock here — or tap Reset key below to start fresh.'
    : isMismatch
      ? 'This device has a different encryption key than your account backup. Enter your Secret Chat Passphrase to sync the matching key.'
      : 'Enter your Secret Chat Passphrase to decrypt your messages on this device.';
  openModal(`
    <h2>${heading}</h2>
    <p>${desc}</p>
    <label class="field-label" for="e2ee-unlock-input">Secret passphrase</label>
    <input class="field" id="e2ee-unlock-input" type="password" autocomplete="current-password" maxlength="128" placeholder="Enter your secret passphrase">
    <div class="modal-actions" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
      <button class="secondary-btn" type="button" id="e2ee-forgot-reset-btn">Forgot passphrase? Reset key</button>
      <div style="display:flex;gap:8px">
        <button class="secondary-btn" value="cancel">Later</button>
        <button class="primary-btn" type="button" id="e2ee-unlock-btn">Unlock</button>
      </div>
    </div>
  `);
  $('#e2ee-forgot-reset-btn').onclick = async () => {
    if (!window.confirm('Forgot your passphrase? Resetting generates a new key for your account and clears the old passphrase backup. Old encrypted messages cannot be recovered without the old passphrase. Continue?')) {
      return;
    }
    const btn = $('#e2ee-forgot-reset-btn');
    btn.disabled = true;
    btn.textContent = 'Resetting…';
    try {
      await resetE2eeKeys();
      closeModal();
      showToast('New encryption key ready. Set a passphrase to back it up.');
      await onUnlocked?.();
      openE2eePassphraseModal(onUnlocked);
    } catch (error) {
      btn.disabled = false;
      btn.textContent = 'Forgot passphrase? Reset key';
      showToast(error.message || 'Could not reset key');
    }
  };
  $('#e2ee-unlock-btn').onclick = async () => {
    const pass = $('#e2ee-unlock-input').value;
    if (!pass) {
      showToast('Enter your passphrase');
      return;
    }
    $('#e2ee-unlock-btn').disabled = true;
    $('#e2ee-unlock-btn').textContent = 'Unlocking…';
    try {
      await unlockWithPassphrase(pass);
      closeModal();
      showToast('Encrypted chats unlocked');
      await onUnlocked?.();
    } catch (error) {
      $('#e2ee-unlock-btn').disabled = false;
      $('#e2ee-unlock-btn').textContent = 'Unlock';
      showToast(error.message || 'Incorrect passphrase');
    }
  };
}
