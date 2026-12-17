import * as api from '../api.js?v=66';
import { supabase } from '../config.js?v=66';
import {
  PET_ACCESSORIES,
  PET_BACKDROPS,
  PET_TYPES,
  PET_VARIANTS,
  getPetTypeDef,
  isPetCosmeticUnlocked,
  loadPetCatalog,
  renderPetSpriteHtml,
} from '../pet-sprites.js?v=66';
import { state } from '../state.js?v=66';
import { $, closeModal, esc, haptic, openModal, showToast } from '../utils.js?v=66';

const PET_HAPTICS_KEY = 'whisper-pet-haptics';
const PET_TABS = [
  { id: 'care', label: 'Care' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'type', label: 'Pet Type' },
  { id: 'name', label: 'Name' },
  { id: 'options', label: 'Options' },
];
const NAME_CHIPS = ['Ember', 'Mochi', 'Pebble', 'Cinder', 'Pip'];

function getPetHapticsEnabled() {
  return localStorage.getItem(PET_HAPTICS_KEY) !== 'false';
}

function pulsePetHaptic(ms = 14) {
  if (getPetHapticsEnabled()) haptic(ms);
}

function formatActionLine(pet) {
  if (!pet || pet.is_removed) return 'Adopt a shared pet to start caring together.';
  const actor = String(pet.last_action_by_name || '').trim();
  const act = String(pet.last_action || 'idle');
  const name = pet.pet_name || getPetTypeDef(pet.pet_type).name;
  const verbs = {
    feed: 'fed',
    shower: 'washed',
    sleep: 'tucked in',
    wake: 'woke up',
    pat: 'patted',
    rename: 'renamed',
    type: 'chose',
    style: 'styled',
    reset: 'reset',
    adopt: 'adopted',
    pause: 'updated settings for',
  };
  if (actor && verbs[act]) return `${actor} ${verbs[act]} ${name}`;
  if (pet.is_paused) return 'Vacation mode active · stats paused';
  if (pet.is_sleeping) return `${name} is resting and recharging`;
  return `Shared sanctuary · tap ${name} to pat`;
}

function getMoodLabel(pet, stats) {
  if (pet?.is_removed) return 'Empty';
  if (pet?.is_paused) return 'Paused';
  if (pet?.is_sleeping) return 'Sleeping';
  const minStat = Math.min(stats.hunger, stats.cleanliness, stats.energy);
  if (minStat < 25) return 'Needs care';
  if (stats.hunger >= 75 && stats.cleanliness >= 75 && stats.energy >= 75) return 'Thriving';
  return 'Cozy';
}

export function openStreakPetPage(chat, { onBack } = {}) {
  if (!chat?.id) return;

  let pet = api.getCachedPetState(chat.id);
  let activeTab = 'care';
  let transientAction = '';
  let transientTimer = 0;
  let partnerCount = 0;
  let petChannel = null;
  let pollTimer = 0;
  let confirmAction = '';

  const streakCount = Number(chat.streak?.count || 0);
  const myName = state.user?.name || state.user?.username || 'You';
  const myId = state.user?.id || null;

  const cleanup = () => {
    if (transientTimer) {
      clearTimeout(transientTimer);
      transientTimer = 0;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = 0;
    }
    if (petChannel && supabase) {
      supabase.removeChannel(petChannel).catch(() => {});
      petChannel = null;
    }
    $('#modal-content')?.classList.remove('pet-page-modal');
  };

  const getStageAction = () => {
    if (transientAction) return transientAction;
    if (pet.is_sleeping) return 'sleep';
    return 'idle';
  };

  const triggerTransient = (act, durationMs = 2500) => {
    transientAction = act;
    if (transientTimer) clearTimeout(transientTimer);
    transientTimer = setTimeout(() => {
      transientAction = '';
      if ($('#pet-stage-actor')) renderStage();
    }, durationMs);
  };

  const renderStage = () => {
    const stageEl = $('#pet-stage-half');
    if (!stageEl) return;
    const stats = api.computeEffectivePetStats(pet);
    const stageNum = api.computePetStage(streakCount, pet.care_xp);
    const curAction = getStageAction();
    const displayName = pet.pet_name || getPetTypeDef(pet.pet_type).name;
    const mood = getMoodLabel(pet, stats);
    const syncText = partnerCount > 0 ? 'Partner is here' : 'Synced live';

    const backdropDef = PET_BACKDROPS.find((b) => b.id === (pet.backdrop || 'hearth')) || PET_BACKDROPS[0];
    const isPixelBg = Boolean(backdropDef?.imageUrl && backdropDef.pixelated !== false);
    stageEl.className = `pet-stage-half backdrop-${esc(pet.backdrop || 'hearth')}${pet.is_sleeping ? ' is-sleeping' : ''}${isPixelBg ? ' is-pixel-bg' : ''}`;
    if (backdropDef?.imageUrl) {
      stageEl.style.backgroundImage = `url("${backdropDef.imageUrl}")`;
      stageEl.style.backgroundRepeat = 'no-repeat';
      stageEl.style.backgroundSize = 'cover';
      stageEl.style.backgroundPosition = 'center';
      stageEl.style.imageRendering = isPixelBg ? 'pixelated' : 'auto';
    } else {
      stageEl.style.backgroundImage = '';
      stageEl.style.backgroundRepeat = '';
      stageEl.style.backgroundSize = '';
      stageEl.style.backgroundPosition = '';
      stageEl.style.imageRendering = '';
    }
    stageEl.innerHTML = `
      <div class="pet-stage-hud">
        <span class="pet-hud-pill">${esc(displayName)} · Stage ${stageNum}</span>
        <div class="pet-hud-right">
          <span class="pet-hud-pill ${partnerCount > 0 ? 'is-partner-live' : ''}" id="pet-sync-pill">${partnerCount > 0 ? '<span class="pet-live-dot" aria-hidden="true"></span>' : ''}${esc(syncText)}</span>
          <span class="pet-hud-pill" id="pet-mood-pill">${esc(mood)}</span>
        </div>
      </div>
      ${pet.is_removed ? `
        <div class="pet-empty-stage">
          <p>No active pet right now</p>
          <button type="button" class="primary-btn" id="pet-adopt-btn">Adopt a pet</button>
        </div>
      ` : `
        <button type="button" class="pet-stage-actor" id="pet-stage-actor" aria-label="Pat ${esc(displayName)}">
          ${renderPetSpriteHtml({
            petType: pet.pet_type,
            colorVariant: pet.color_variant,
            accessory: pet.accessory,
            action: curAction,
            size: 112,
          })}
        </button>
      `}
      <p class="pet-last-activity" id="pet-last-activity">${esc(formatActionLine(pet))}</p>
      <div class="pet-meters">
        <div class="pet-meter">
          <div class="pet-meter-head"><span>Fullness</span><strong>${stats.hunger}%</strong></div>
          <div class="pet-meter-bar"><span style="width:${stats.hunger}%"></span></div>
        </div>
        <div class="pet-meter">
          <div class="pet-meter-head"><span>Clean</span><strong>${stats.cleanliness}%</strong></div>
          <div class="pet-meter-bar"><span style="width:${stats.cleanliness}%"></span></div>
        </div>
        <div class="pet-meter">
          <div class="pet-meter-head"><span>Energy</span><strong>${stats.energy}%</strong></div>
          <div class="pet-meter-bar"><span style="width:${stats.energy}%"></span></div>
        </div>
      </div>
    `;

    $('#pet-stage-actor', stageEl)?.addEventListener('click', () => {
      pulsePetHaptic(12);
      triggerTransient('happy', 1800);
      renderStage();
      void commitPatch({ last_action: 'pat', care_xp: Number(pet.care_xp || 0) + 2 }, 'happy');
    });

    $('#pet-adopt-btn', stageEl)?.addEventListener('click', () => {
      pulsePetHaptic(16);
      triggerTransient('happy', 2200);
      void commitPatch({
        is_removed: false,
        hunger: 82,
        cleanliness: 86,
        energy: 88,
        is_sleeping: false,
        last_action: 'adopt',
      }, 'happy');
    });
  };

  const renderTabBody = () => {
    const bodyEl = $('#pet-tab-body');
    if (!bodyEl) return;

    if (activeTab === 'care') {
      bodyEl.innerHTML = `
        <div class="pet-care-section">
          <div class="pet-section-label">Food</div>
          <div class="pet-action-grid three">
            <button type="button" class="pet-care-btn" data-care-food="Berry Tart"><strong>Berry Tart</strong><small>+35 Fullness</small></button>
            <button type="button" class="pet-care-btn" data-care-food="Crisp Apple"><strong>Crisp Apple</strong><small>+35 Fullness</small></button>
            <button type="button" class="pet-care-btn" data-care-food="Honey Bun"><strong>Honey Bun</strong><small>+35 Fullness</small></button>
          </div>
        </div>
        <div class="pet-care-section">
          <div class="pet-section-label">Shower</div>
          <div class="pet-action-grid two">
            <button type="button" class="pet-care-btn" data-care-wash="Warm Shower"><strong>Warm Shower</strong><small>+45 Clean</small></button>
            <button type="button" class="pet-care-btn" data-care-wash="Bubble Scrub"><strong>Bubble Scrub</strong><small>+45 Clean</small></button>
          </div>
        </div>
        <div class="pet-care-section">
          <div class="pet-section-label">Sleep</div>
          <button type="button" class="pet-care-btn wide" id="pet-sleep-toggle-btn">
            <strong>${pet.is_sleeping ? 'Wake up' : 'Tuck in to sleep'}</strong>
            <small>${pet.is_sleeping ? 'Return to active play' : '+15 Energy now & steady recharge'}</small>
          </button>
        </div>
      `;

      bodyEl.querySelectorAll('[data-care-food]').forEach((btn) => {
        btn.onclick = () => {
          const eff = api.computeEffectivePetStats(pet);
          pulsePetHaptic(14);
          triggerTransient('eat', 2600);
          void commitPatch({
            is_removed: false,
            is_sleeping: false,
            hunger: Math.min(100, eff.hunger + 35),
            care_xp: Number(pet.care_xp || 0) + 10,
            last_action: 'feed',
          }, 'eat');
        };
      });

      bodyEl.querySelectorAll('[data-care-wash]').forEach((btn) => {
        btn.onclick = () => {
          const eff = api.computeEffectivePetStats(pet);
          pulsePetHaptic(14);
          triggerTransient('shower', 2600);
          void commitPatch({
            is_removed: false,
            is_sleeping: false,
            cleanliness: Math.min(100, eff.cleanliness + 45),
            care_xp: Number(pet.care_xp || 0) + 10,
            last_action: 'shower',
          }, 'shower');
        };
      });

      $('#pet-sleep-toggle-btn', bodyEl)?.addEventListener('click', () => {
        const eff = api.computeEffectivePetStats(pet);
        const nextSleep = !pet.is_sleeping;
        pulsePetHaptic(14);
        transientAction = nextSleep ? 'sleep' : 'happy';
        if (!nextSleep) triggerTransient('happy', 1600);
        void commitPatch({
          is_removed: false,
          is_sleeping: nextSleep,
          energy: nextSleep ? Math.min(100, eff.energy + 15) : eff.energy,
          last_action: nextSleep ? 'sleep' : 'wake',
        }, nextSleep ? 'sleep' : 'happy');
      });
      return;
    }

    if (activeTab === 'appearance') {
      const streakDays = Number(chat?.streak?.count || 0);
      const careXp = Number(pet?.care_xp || 0);
      const devPreview = Boolean(state.devOptions?.previewStreakPet);
      bodyEl.innerHTML = `
        <div class="pet-care-section">
          <div class="pet-section-label">Color</div>
          <div class="pet-swatch-row">
            ${PET_VARIANTS.map((v) => `
              <button type="button" class="pet-swatch-btn ${pet.color_variant === v.id ? 'active' : ''}" data-pet-variant="${esc(v.id)}" title="${esc(v.label)}">
                <span class="pet-swatch-dot" style="background:${esc(v.swatch)}"></span>
                <span>${esc(v.label)}</span>
              </button>
            `).join('')}
          </div>
        </div>
        <div class="pet-care-section">
          <div class="pet-section-label">Accessory</div>
          <div class="pet-pill-row">
            ${PET_ACCESSORIES.map((a) => {
              const unlocked = isPetCosmeticUnlocked(a, streakDays, careXp, devPreview);
              const reqText = a.minXp ? `${a.minStreak}d / ${a.minXp} XP` : `${a.minStreak}d`;
              return `
                <button type="button" class="pet-pill-btn pet-item-btn ${pet.accessory === a.id ? 'active' : ''} ${unlocked ? '' : 'locked'}" data-pet-acc="${esc(a.id)}" ${unlocked ? '' : `data-locked-msg="Unlocks at ${esc(reqText)}"`}>
                  ${esc(a.label)}${unlocked ? '' : ` <span class="pet-lock-pill">${esc(reqText)}</span>`}
                </button>
              `;
            }).join('')}
          </div>
        </div>
        <div class="pet-care-section">
          <div class="pet-section-label">Backdrop</div>
          <div class="pet-action-grid two">
            ${PET_BACKDROPS.map((b) => {
              const unlocked = isPetCosmeticUnlocked(b, streakDays, careXp, devPreview);
              const reqText = b.minXp ? `${b.minStreak}d / ${b.minXp} XP` : `${b.minStreak}d`;
              return `
                <button type="button" class="pet-backdrop-btn pet-item-btn ${pet.backdrop === b.id ? 'active' : ''} ${unlocked ? '' : 'locked'}" data-pet-bg="${esc(b.id)}" ${unlocked ? '' : `data-locked-msg="Unlocks at ${esc(reqText)}"`}>
                  <span class="pet-backdrop-chip" style="background:${b.preview}"></span>
                  <strong>${esc(b.label)}</strong>
                  ${unlocked ? '' : `<span class="pet-lock-pill">${esc(reqText)}</span>`}
                </button>
              `;
            }).join('')}
          </div>
        </div>
      `;

      bodyEl.querySelectorAll('[data-pet-variant]').forEach((btn) => {
        btn.onclick = () => {
          pulsePetHaptic(10);
          void commitPatch({ color_variant: btn.dataset.petVariant, last_action: 'style' });
        };
      });
      bodyEl.querySelectorAll('[data-pet-acc]').forEach((btn) => {
        btn.onclick = () => {
          if (btn.dataset.lockedMsg) {
            showToast(btn.dataset.lockedMsg);
            return;
          }
          pulsePetHaptic(10);
          void commitPatch({ accessory: btn.dataset.petAcc, last_action: 'style' });
        };
      });
      bodyEl.querySelectorAll('[data-pet-bg]').forEach((btn) => {
        btn.onclick = () => {
          if (btn.dataset.lockedMsg) {
            showToast(btn.dataset.lockedMsg);
            return;
          }
          pulsePetHaptic(10);
          void commitPatch({ backdrop: btn.dataset.petBg, last_action: 'style' });
        };
      });
      return;
    }

    if (activeTab === 'type') {
      bodyEl.innerHTML = `
        <div class="pet-type-grid">
          ${PET_TYPES.map((t) => `
            <button type="button" class="pet-type-card ${pet.pet_type === t.id && !pet.is_removed ? 'active' : ''}" data-pet-type="${esc(t.id)}">
              <div class="pet-type-thumb">${renderPetSpriteHtml({ petType: t.id, colorVariant: pet.color_variant, size: 44 })}</div>
              <div class="pet-type-meta">
                <strong>${esc(t.name)}</strong>
                <small>${esc(t.tagline)}</small>
              </div>
            </button>
          `).join('')}
        </div>
      `;

      bodyEl.querySelectorAll('[data-pet-type]').forEach((btn) => {
        btn.onclick = () => {
          const nextType = btn.dataset.petType;
          const prevDefaultName = getPetTypeDef(pet.pet_type).name;
          const nextDefaultName = getPetTypeDef(nextType).name;
          const shouldAutoRename = !pet.pet_name || pet.pet_name === prevDefaultName;
          pulsePetHaptic(14);
          triggerTransient('happy', 2000);
          void commitPatch({
            pet_type: nextType,
            pet_name: shouldAutoRename ? nextDefaultName : pet.pet_name,
            is_removed: false,
            last_action: 'type',
          }, 'happy');
        };
      });
      return;
    }

    if (activeTab === 'name') {
      bodyEl.innerHTML = `
        <div class="pet-name-form" id="pet-name-form">
          <label class="field-label" for="pet-name-input">Pet name</label>
          <div class="pet-name-row">
            <input class="field" id="pet-name-input" maxlength="24" value="${esc(pet.pet_name || '')}" placeholder="Name your pet">
            <button type="button" class="primary-btn" id="pet-name-save-btn">Save name</button>
          </div>
          <div class="pet-pill-row" style="margin-top:10px">
            ${NAME_CHIPS.map((n) => `<button type="button" class="pet-pill-btn" data-name-chip="${esc(n)}">${esc(n)}</button>`).join('')}
          </div>
        </div>
      `;

      const input = $('#pet-name-input', bodyEl);
      const saveName = () => {
        const clean = String(input?.value || '').trim().slice(0, 24);
        if (!clean) {
          showToast('Enter a pet name');
          return;
        }
        pulsePetHaptic(12);
        void commitPatch({ pet_name: clean, last_action: 'rename' });
        showToast(`Renamed pet to ${clean}`);
      };
      bodyEl.querySelectorAll('[data-name-chip]').forEach((chip) => {
        chip.onclick = () => {
          if (input) input.value = chip.dataset.nameChip;
        };
      });
      $('#pet-name-save-btn', bodyEl)?.addEventListener('click', saveName);
      input?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveName();
        }
      });
      return;
    }

    const hapticsOn = getPetHapticsEnabled();
    bodyEl.innerHTML = `
      <div class="pet-options-list">
        <div class="settings-row">
          <span>Vacation mode<small>Pause hunger, clean, and energy decay for both of you</small></span>
          <input type="checkbox" role="switch" id="pet-opt-pause" ${pet.is_paused ? 'checked' : ''}>
        </div>
        <div class="settings-row">
          <span>Partner care alerts<small>Show toast when your partner cares for the pet</small></span>
          <input type="checkbox" role="switch" id="pet-opt-notify" ${pet.notify_care !== false ? 'checked' : ''}>
        </div>
        <div class="settings-row">
          <span>Touch haptics<small>Subtle vibration on pet pats and care</small></span>
          <input type="checkbox" role="switch" id="pet-opt-haptics" ${hapticsOn ? 'checked' : ''}>
        </div>
        <div class="settings-row">
          <span>Reset pet<small>Restore stats, XP, and appearance back to Stage 1 defaults</small></span>
          <button type="button" class="secondary-btn" id="pet-opt-reset">${confirmAction === 'reset' ? 'Confirm reset' : 'Reset pet'}</button>
        </div>
        <div class="settings-row">
          <span>${pet.is_removed ? 'Adopt pet' : 'Remove pet'}<small>${pet.is_removed ? 'Bring a shared pet back to this chat' : 'Clear the active pet from this chat'}</small></span>
          <button type="button" class="${pet.is_removed ? 'primary-btn' : 'secondary-btn danger-btn'}" id="pet-opt-remove">${pet.is_removed ? 'Adopt pet' : (confirmAction === 'remove' ? 'Confirm remove' : 'Remove pet')}</button>
        </div>
      </div>
    `;

    $('#pet-opt-pause', bodyEl)?.addEventListener('change', (e) => {
      void commitPatch({ is_paused: e.target.checked, last_action: 'pause' });
    });
    $('#pet-opt-notify', bodyEl)?.addEventListener('change', (e) => {
      void commitPatch({ notify_care: e.target.checked, last_action: 'pause' });
    });
    $('#pet-opt-haptics', bodyEl)?.addEventListener('change', (e) => {
      localStorage.setItem(PET_HAPTICS_KEY, e.target.checked ? 'true' : 'false');
    });
    $('#pet-opt-reset', bodyEl)?.addEventListener('click', () => {
      if (confirmAction !== 'reset') {
        confirmAction = 'reset';
        renderTabBody();
        return;
      }
      confirmAction = '';
      const def = api.DEFAULT_PET_STATE(chat.id);
      pulsePetHaptic(18);
      void commitPatch({ ...def, last_action: 'reset' }, 'happy');
      showToast('Pet reset to defaults');
    });
    $('#pet-opt-remove', bodyEl)?.addEventListener('click', () => {
      if (pet.is_removed) {
        confirmAction = '';
        void commitPatch({ is_removed: false, hunger: 82, cleanliness: 86, energy: 88, is_sleeping: false, last_action: 'adopt' }, 'happy');
        return;
      }
      if (confirmAction !== 'remove') {
        confirmAction = 'remove';
        renderTabBody();
        return;
      }
      confirmAction = '';
      pulsePetHaptic(18);
      void commitPatch({ is_removed: true, last_action: 'pause' });
      showToast('Pet removed from this chat');
    });
  };

  const renderTabs = () => {
    const bar = $('#pet-tab-bar');
    if (!bar) return;
    bar.innerHTML = PET_TABS.map((t) => `
      <button type="button" class="pet-tab-btn ${activeTab === t.id ? 'active' : ''}" role="tab" aria-selected="${activeTab === t.id ? 'true' : 'false'}" data-pet-tab="${esc(t.id)}">${esc(t.label)}</button>
    `).join('');
    bar.querySelectorAll('[data-pet-tab]').forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.petTab;
        confirmAction = '';
        renderTabs();
        renderTabBody();
      };
    });
  };

  async function commitPatch(patch, broadcastAnim = '') {
    const nextPatch = {
      ...patch,
      last_action_by: myId,
      last_action_by_name: myName,
      last_action_at: new Date().toISOString(),
    };
    const eff = api.computeEffectivePetStats(pet);
    pet = {
      ...pet,
      hunger: eff.hunger,
      cleanliness: eff.cleanliness,
      energy: eff.energy,
      ...nextPatch,
    };
    api.saveCachedPetState(chat.id, pet);
    renderStage();
    renderTabBody();

    if (petChannel) {
      petChannel.send({
        type: 'broadcast',
        event: 'pet_sync',
        payload: {
          pet,
          transientAction: broadcastAnim,
          actorId: myId,
          actorName: myName,
        },
      }).catch(() => {});
    }
    const saved = await api.saveConversationPet(chat.id, nextPatch);
    if (saved) {
      pet = saved;
      renderStage();
    }
  }

  openModal(`
    <div class="pet-sanctuary-wrap">
      <div class="pet-stage-half" id="pet-stage-half"></div>
      <div class="pet-controls-half">
        <div class="pet-tab-bar" id="pet-tab-bar" role="tablist"></div>
        <div class="pet-tab-body" id="pet-tab-body"></div>
      </div>
    </div>
  `, { mode: 'page', title: 'Streak pet' });

  $('#modal-content')?.classList.add('pet-page-modal');
  renderStage();
  renderTabs();
  renderTabBody();
  void loadPetCatalog().then((cat) => {
    if (cat && $('#pet-stage-half')) {
      renderStage();
      renderTabBody();
    }
  });

  const modalEl = $('#modal');
  modalEl?.addEventListener('close', cleanup, { once: true });

  const backBtn = $('#modal [data-modal-page-back]');
  if (backBtn && onBack) {
    backBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      cleanup();
      if (typeof onBack === 'function') onBack();
      else closeModal();
    }, { capture: true, once: true });
  }

  // Initial server fetch + live two-device sync
  api.fetchConversationPet(chat.id).then((fresh) => {
    if (!$('#pet-stage-half')) return;
    pet = fresh;
    renderStage();
    renderTabBody();
  }).catch(() => {});

  if (supabase && myId) {
    petChannel = supabase
      .channel(`whisper-pet-${chat.id}`, { config: { presence: { key: myId } } })
      .on('presence', { event: 'sync' }, () => {
        const st = petChannel?.presenceState?.() || {};
        partnerCount = Object.keys(st).filter((uid) => uid !== myId).length;
        renderStage();
      })
      .on('broadcast', { event: 'pet_sync' }, ({ payload }) => {
        if (!payload || payload.actorId === myId) return;
        if (payload.pet) {
          pet = { ...pet, ...payload.pet };
          api.saveCachedPetState(chat.id, pet);
        }
        if (payload.transientAction) {
          triggerTransient(payload.transientAction, 2400);
        }
        renderStage();
        renderTabBody();
        if (pet.notify_care !== false && payload.actorName) {
          showToast(`${payload.actorName} cared for ${pet.pet_name || 'your pet'}`);
        }
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'conversation_streak_pets',
        filter: `conversation_id=eq.${chat.id}`,
      }, (payload) => {
        if (payload?.new && payload.new.last_action_by !== myId) {
          pet = { ...pet, ...payload.new };
          api.saveCachedPetState(chat.id, pet);
          renderStage();
          renderTabBody();
        }
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await petChannel?.track?.({ userId: myId, name: myName }).catch(() => {});
        }
      });

    pollTimer = setInterval(() => {
      if (!$('#pet-stage-half')) {
        cleanup();
        return;
      }
      api.fetchConversationPet(chat.id).then((fresh) => {
        if (!$('#pet-stage-half')) return;
        if (fresh?.updated_at && fresh.updated_at !== pet.updated_at) {
          pet = fresh;
          renderStage();
          renderTabBody();
        }
      }).catch(() => {});
    }, 10000);
  }
}
