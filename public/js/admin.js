function adminText(source, replacements = {}) {
  if (typeof window.adminTranslate === 'function') return window.adminTranslate(source, replacements);

  return Object.entries(replacements).reduce((text, [name, value]) => text.replaceAll(':' + name, String(value)), source);
}
function hasStaffPermission(permission) {
  return !Array.isArray(window.PERSONNEL_PERMISSIONS) || window.PERSONNEL_PERMISSIONS.includes(permission);
}
function applyStaffActionVisibility(root = document) {
  root.querySelectorAll('[data-action-permission]').forEach(element => {
    const allowed = element.dataset.actionPermission.split('|').some(hasStaffPermission);
    element.hidden = !allowed;
    if (!allowed) element.style.display = 'none';
  });
}
function toggleStaffAssignmentFields() {
  const section = document.getElementById('staff-assignment-fields');
  const editId = Number(document.getElementById('adduser-edit-id')?.value || 0);
  const editedUser = USERS.find(user => Number(user.id) === editId);
  const captainAccount = document.getElementById('adduser-role').value === 'captain';
  if (!section) return;
  section.hidden = document.getElementById('adduser-role').value !== 'staff' && !editedUser?.is_super_admin && !captainAccount;
  // A Captain already holds every other module, so only the VAWC/BPO boxes are shown for a Captain account.
  section.querySelectorAll('.staff-permission-module').forEach(module => { module.hidden = captainAccount && !module.querySelector('[data-staff-permission^="vawc."]'); });
  section.querySelectorAll('.staff-permission-group').forEach(group => { group.hidden = [...group.querySelectorAll('.staff-permission-module')].every(module => module.hidden); });
  section.querySelectorAll('.staff-preset-toolbar, .staff-preset-help').forEach(element => { element.hidden = captainAccount; });
  // Confidential case access is granted only by the Super Admin, and never on their own account (the server enforces this).
  const canChangeVawc = Boolean(window.AUTHENTICATED_USER?.is_super_admin) && Number(editedUser?.id) !== Number(window.AUTHENTICATED_USER?.id);
  section.querySelectorAll('[data-staff-permission^="vawc."]').forEach(input => { input.disabled = !canChangeVawc; });
  const lock = document.getElementById('vawc-permission-lock');
  if (lock) lock.hidden = canChangeVawc;
}
/** Presets and "Clear all" leave locked boxes (VAWC for non–Super Admins) as they are. */
function setStaffAssignments(keys) {
  document.querySelectorAll('[data-staff-permission]').forEach(input => { if (!input.disabled) input.checked = keys.includes(input.dataset.staffPermission); });
}
/** Tick a preset's checkboxes and say what it covers; the administrator still reviews every box before saving. */
function applyStaffPreset(name) {
  if (name && window.STAFF_PERMISSION_PRESETS?.[name]) setStaffAssignments(window.STAFF_PERMISSION_PRESETS[name]);
  showStaffPresetDescription(name);
}
function showStaffPresetDescription(name) {
  const help = document.getElementById('staff-preset-description');
  if (!help) return;
  const option = [...(document.getElementById('staff-access-preset')?.options || [])].find(item => item.value === name);
  const description = name && option?.dataset.description ? option.dataset.description : '';
  help.textContent = description ? `${adminText(description)} ${adminText('Adjust any selections before saving.')}` : adminText('Adjust any selections before saving.');
}
function changeStaffAssignment(input) {
  const [module, action] = input.dataset.staffPermission.split('.');
  if (input.checked && action !== 'view' && !['incidents.submit', 'vawc.submit'].includes(input.dataset.staffPermission)) {
    const view = document.querySelector(`[data-staff-permission="${module}.view"]`);
    if (view) view.checked = true;
  }
  if (!input.checked && action === 'view') {
    document.querySelectorAll(`[data-staff-permission^="${module}."]`).forEach(other => {
      if (!['incidents.submit', 'vawc.submit'].includes(other.dataset.staffPermission)) other.checked = false;
    });
  }
  document.getElementById('staff-access-preset').value = '';
  showStaffPresetDescription('');
}
'use strict';

// ── API Configuration ──
const API = '';
let dashboardActivityItems = [];
let dashboardActivityPage = 1;
let dashboardActionDestination = null;
let dashboardActionOrigin = false;
let dashboardRefreshInFlight = false;

function readCookie(name) {
  const prefix = `${encodeURIComponent(name)}=`;
  const cookie = document.cookie
    .split('; ')
    .find(value => value.startsWith(prefix));

  return cookie
    ? decodeURIComponent(cookie.slice(prefix.length))
    : null;
}

function csrfRequestHeaders() {
  const xsrfToken = readCookie('XSRF-TOKEN');

  if (xsrfToken) {
    return { 'X-XSRF-TOKEN': xsrfToken };
  }

  const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content;

  return csrfToken
    ? { 'X-CSRF-TOKEN': csrfToken }
    : {};
}
// ═══════════════════════════════════════
// SAMPLE DATA — DOB-based (no RFID in resident record, age computed)
// ═══════════════════════════════════════
const RESIDENTS = [];
let RESIDENT_TOTAL = 0;

const BASE_POPULATION = 0;
const BASE_RESIDENT_SAMPLE_COUNT = RESIDENTS.length;
const SPECIAL_GROUP_META = {
  'Senior Citizen': { icon: '', label: 'Senior Citizens', color: 'var(--senior-color)', bg: 'rgba(245,158,11,0.08)', border: 'rgba(245,158,11,0.2)', sub: '(60+)' },
  'PWD': { icon: '', label: 'Persons w/ Disability', color: '#A78BFA', bg: 'rgba(139,92,246,0.08)', border: 'rgba(139,92,246,0.2)', sub: 'PWD registered' },
  'Solo Parent': { icon: '', label: 'Solo Parents', color: '#2563eb', bg: 'rgba(42,126,211,0.08)', border: 'rgba(42,126,211,0.2)', sub: 'With solo parent ID' },
  'Indigenous People': { icon: '', label: 'Indigenous People', color: '#0f8a8a', bg: 'rgba(0,255,106,0.06)', border: 'rgba(0,255,106,0.15)', sub: 'Registered IP' },
  '4Ps Beneficiary': { icon: '', label: '4Ps Beneficiaries', color: '#EF4444', bg: 'rgba(239,68,68,0.07)', border: 'rgba(239,68,68,0.18)', sub: 'DSWD-registered' },
  'Teenage Mother': { icon: '', label: 'Teenage Mothers', color: '#F472B6', bg: 'rgba(244,114,182,0.07)', border: 'rgba(244,114,182,0.2)', sub: 'Ages 13-19' },
  'Out-of-School Youth': { icon: '', label: 'Out-of-School Youth', color: '#34D399', bg: 'rgba(52,211,153,0.07)', border: 'rgba(52,211,153,0.18)', sub: 'Ages 15-30' },
  'Unemployed Adult': { icon: '', label: 'Unemployed Adults', color: '#FB923C', bg: 'rgba(251,146,60,0.07)', border: 'rgba(251,146,60,0.18)', sub: 'Ages 18-60' },
  'Malnourished Child': { icon: '', label: 'Malnourished Children', color: '#65a30d', bg: 'rgba(248,113,113,0.07)', border: 'rgba(248,113,113,0.2)', sub: 'Under 13 years old' },
};

function totalPopulation() {
  return BASE_POPULATION + Math.max(0, RESIDENT_TOTAL - BASE_RESIDENT_SAMPLE_COUNT);
}

function getResidentGroups(r) {
  const groups = new Set(r.specialGroups || []);
  if (isSenior(r.dob)) groups.add('Senior Citizen');
  return [...groups];
}

function getCheckedSpecialGroups() {
  return [...document.querySelectorAll('.res-special-group:checked')].map(el => el.value);
}

function setCheckedSpecialGroups(groups = []) {
  document.querySelectorAll('.res-special-group').forEach(el => {
    el.checked = groups.includes(el.value);
  });
}

async function refreshDashboardStats({ background = false } = {}) {
  const liveContext = background ? { app: document.getElementById('app'), url: window.location.href } : null;
  if (!hasStaffPermission('dashboard.view') || dashboardRefreshInFlight) return false;
  dashboardRefreshInFlight = true;
  try {
    const response = await fetch('/staff/dashboard-summary', { signal: background ? window.SiteLiveUpdates?.signal : undefined, credentials: 'same-origin', headers: { 'Accept': 'application/json' } });
    handleWorkspaceLiveAccess(response, background, liveContext);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.message || 'Hindi ma-load ang dashboard summary.');
    // The staff member may have left the workspace (Livewire navigation) while this request was in flight.
    if (!document.getElementById('dash-sub-pending')) return false;
    if (!acceptWorkspaceSnapshot('dashboard', payload, background, liveContext)) return;
    const summary = payload.summary || {};
    const set = (id, value) => { const element = document.getElementById(id); if (element) element.textContent = Number(value || 0).toLocaleString(); };
    set('dash-stat-residents', summary.active_residents);
    set('dash-stat-issued', summary.issued_certificates);
    set('dash-stat-pending', summary.pending_requests);
    set('dash-stat-incidents', summary.open_incidents);
    // The number is already the headline; the subtitle says what it covers instead of repeating it.
    document.getElementById('dash-sub-pending').textContent = summary.pending_requests
      ? adminText('Not yet released')
      : adminText('No pending requests');
    document.getElementById('dash-sub-incidents').textContent = summary.open_incidents
      ? adminText('Open, under review or referred')
      : adminText('No open incident reports');

    const activity = payload.recent_activity || [];
    dashboardActivityItems = activity;
    if (!background) dashboardActivityPage = 1;
    renderDashboardActivity();
    renderDashboardCertificateChart(payload.certificate_requests || {});
    const previous = new Map(NOTIFICATIONS.map(item => [item.id, item.read]));
    const storedRead = readNotificationState();
    NOTIFICATIONS.splice(0, NOTIFICATIONS.length, ...activity.map((item, activityIndex) => {
      const id = notificationKey(`${item.type}|${item.record_id ?? ''}|${item.title}|${item.occurred_at}`);
      return {
        id, type: item.type, title: item.title, detail: item.detail, time: item.time,
        read: previous.get(id) || storedRead.has(id),
        screen: item.type === 'file_movement' ? 'rfid' : item.type === 'incident' ? 'incidents' : item.type === 'application' ? 'records' : 'certificates',
        activityIndex,
      };
    }));
    renderNotifications(); updateNotifBadge();
    return true;

  } catch (error) {
    if (background) return;
    console.error('Dashboard summary failed:', error);
    showToast(error.message || 'Hindi ma-load ang dashboard.', 'red');
    return false;
  } finally {
    dashboardRefreshInFlight = false;
  }
}

async function refreshDashboardFromButton(button) {
  if (!button || button.disabled) return;

  const originalLabel = button.textContent;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.classList.add('is-refreshing');
  button.textContent = 'Refreshing…';

  try {
    if (dashboardRefreshInFlight) {
      await new Promise(resolve => {
        const waitForCurrentRefresh = () => {
          if (dashboardRefreshInFlight) {
            window.setTimeout(waitForCurrentRefresh, 50);
            return;
          }

          resolve();
        };

        waitForCurrentRefresh();
      });
      return;
    }

    const refreshed = await refreshDashboardStats();
    if (refreshed) {
      showToast('Dashboard updated.', 'green');
    }
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.classList.remove('is-refreshing');
    button.textContent = originalLabel;
  }
}

function renderDashboardActivity() {
  const container = document.getElementById('dash-recent-activity');
  const pagination = document.getElementById('dash-activity-pagination');
  if (!container) return;
  const pageSize = 6;
  const pageCount = Math.max(1, Math.ceil(dashboardActivityItems.length / pageSize));
  dashboardActivityPage = Math.min(dashboardActivityPage, pageCount);
  const start = (dashboardActivityPage - 1) * pageSize;
  const pageItems = dashboardActivityItems.slice(start, start + pageSize);
  container.innerHTML = pageItems.length
    ? pageItems.map((item, offset) => {
      const index = start + offset;
      const identifier = item.reference || item.detail;
      return `<button type="button" class="dashboard-activity-item" title="${escapeText(identifier)}" onclick="openDashboardActivity(${index})">
        <span class="dashboard-activity-mark ${['incident', 'file_movement'].includes(item.type) ? 'incident' : 'document'}" aria-hidden="true">${['incident', 'file_movement'].includes(item.type) ? '!' : '▤'}</span>
        <span class="dashboard-activity-copy"><strong>${escapeText(item.title)}</strong><span>${escapeText(item.detail)}</span></span>
        <span class="dashboard-activity-time">${escapeText(item.time)}</span>
      </button>`;
    }).join('')
    : '<div class="dashboard-empty">No recent activity.</div>';
  if (pagination) {
    pagination.hidden = dashboardActivityItems.length <= pageSize;
    pagination.innerHTML = `<span>${start + 1}–${Math.min(start + pageSize, dashboardActivityItems.length)} of ${dashboardActivityItems.length}</span>
      <div><button type="button" class="btn btn-xs" ${dashboardActivityPage <= 1 ? 'disabled' : ''} onclick="changeDashboardActivityPage(-1)">Previous</button>
      <button type="button" class="btn btn-xs" ${dashboardActivityPage >= pageCount ? 'disabled' : ''} onclick="changeDashboardActivityPage(1)">Next</button></div>`;
  }
}

function changeDashboardActivityPage(direction) {
  const pageCount = Math.max(1, Math.ceil(dashboardActivityItems.length / 6));
  dashboardActivityPage = Math.max(1, Math.min(pageCount, dashboardActivityPage + direction));
  renderDashboardActivity();
}

function renderDashboardCertificateChart(counts) {
  const palette = ['#22c55e', '#3b82f6', '#f59e0b', '#a78bfa', '#fb923c', '#ef4444', '#60a5fa', '#34d399'];
  const entries = Object.entries(counts)
    .map(([label, value]) => [label, Number(value || 0)])
    .filter(([, count]) => count > 0)
    .sort(([firstLabel, firstCount], [secondLabel, secondCount]) => secondCount - firstCount || firstLabel.localeCompare(secondLabel, 'en'));
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  const container = document.getElementById('dash-chart');
  if (!container) return;
  const dataSignature = JSON.stringify(entries);
  if (dataSignature === dashboardPieDataSignature && container.querySelector('#dash-certificate-pie')) return;
  dashboardPieDataSignature = dataSignature;

  container.innerHTML = total
    ? `<div class="dashboard-pie-wrap">
        <canvas id="dash-certificate-pie" class="dashboard-pie" width="240" height="240" role="img" aria-label="Certificate requests pie chart. Hover or select a slice to see its count."></canvas>
        <div class="dashboard-pie-breakdown" role="list" aria-label="Request counts by certificate type">${entries.map(([label, count], index) => {
      const percent = Math.round((count / total) * 100);
      return `<div class="dashboard-pie-item" role="listitem">
        <span class="dashboard-pie-swatch" style="--pie-color:${palette[index % palette.length]}"></span><span class="dashboard-pie-label">${escapeText(label)}</span><strong>${count.toLocaleString()} (${percent}%)</strong>
      </div>`;
    }).join('')}</div></div>`
    : '<div class="dashboard-empty">No certificate requests recorded yet.</div>';
  const canvas = container.querySelector('#dash-certificate-pie');
  if (!canvas) return;
  mountDashboardPie(canvas, entries, total, palette, 'Certificate requests by type', 'Total requests');
}

function mountDashboardPie(canvas, entries, total, palette, chartLabel, totalLabel) {
  if (!canvas || total <= 0) return;
  const state = { canvas, entries, total, palette, chartLabel, totalLabel, selectedIndex: null, hoveredIndex: null };
  canvas._dashboardPieState = state;
  canvas.onpointermove = event => {
    const index = dashboardPieIndexAtPointer(event, state);
    if (index !== null) {
      setDashboardPieSelection(state, index, false);
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) * (canvas.width / rect.width);
    const y = (event.clientY - rect.top) * (canvas.height / rect.height);
    const center = canvas.width / 2;
    if (Math.hypot(x - center, y - center) > 98) {
      setDashboardPieSelection(state, null, false);
    }
  };
  canvas.onpointerleave = () => setDashboardPieSelection(state, null, false);
  canvas.onclick = event => {
    const index = dashboardPieIndexAtPointer(event, state);
    if (index !== null) setDashboardPieSelection(state, index, true);
  };
  canvas.setAttribute('aria-label', `${chartLabel} pie chart. Hover or select a slice to view its count.`);
  drawDashboardPie(state);
}

function refreshDashboardPieTheme() {
  document.querySelectorAll('canvas.dashboard-pie').forEach(canvas => {
    if (canvas._dashboardPieState) drawDashboardPie(canvas._dashboardPieState);
  });
}

let dashboardPieDataSignature = null;

function dashboardPieIndexAtPointer(event, state) {
  const { canvas, entries, total } = state;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * (canvas.width / rect.width);
  const y = (event.clientY - rect.top) * (canvas.height / rect.height);
  const center = canvas.width / 2;
  const radius = Math.hypot(x - center, y - center);
  if (radius < 58 || radius > 92) return null;
  const angle = (Math.atan2(y - center, x - center) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
  let accumulated = 0;
  const index = entries.findIndex(([, count]) => {
    accumulated += count / total * Math.PI * 2;
    return angle <= accumulated;
  });
  return index >= 0 ? index : entries.length - 1;
}

function setDashboardPieSelection(state, index, toggle = false) {
  if (toggle) {
    state.selectedIndex = state.selectedIndex === index ? null : index;
  } else {
    if (state.hoveredIndex === index) return;
    state.hoveredIndex = index;
  }
  drawDashboardPie(state);
}

function drawDashboardPie(state) {
  if (!state?.canvas) return;
  const { canvas, entries, total, palette, totalLabel, selectedIndex, hoveredIndex } = state;
  const context = canvas.getContext('2d');
  const center = canvas.width / 2;
  const activeIndex = hoveredIndex ?? selectedIndex;
  context.clearRect(0, 0, canvas.width, canvas.height);
  let startAngle = -Math.PI / 2;
  entries.forEach(([label, count], index) => {
    const slice = (count / total) * Math.PI * 2;
    const isActive = activeIndex === index;
    context.beginPath();
    context.arc(center, center, 92, startAngle, startAngle + slice);
    context.arc(center, center, 58, startAngle + slice, startAngle, true);
    context.closePath();
    context.globalAlpha = activeIndex === null || isActive ? 1 : 0.42;
    context.fillStyle = palette[index % palette.length];
    context.fill();
    context.globalAlpha = 1;
    if (isActive) {
      context.strokeStyle = getComputedStyle(document.body).getPropertyValue('--bg-card').trim() || '#fff';
      context.lineWidth = 3;
      context.stroke();
    }
    startAngle += slice;
  });

  const active = activeIndex === null ? null : entries[activeIndex];
  const activePercent = active ? Math.round(active[1] / total * 100) : 100;
  context.fillStyle = getComputedStyle(document.body).getPropertyValue('--text-primary').trim() || '#132238';
  context.font = '700 24px sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText((active ? active[1] : total).toLocaleString(), center, center - 7);
  context.fillStyle = getComputedStyle(document.body).getPropertyValue('--text-secondary').trim() || '#526273';
  context.font = '12px sans-serif';
  context.fillText(active ? `${activePercent}%` : totalLabel, center, center + 17);
  canvas.title = active ? `${active[0]}: ${active[1]} (${activePercent}%)` : `${total} ${totalLabel.toLowerCase()}`;
  canvas.setAttribute('aria-label', canvas.title + '. Hover or select a slice to view its count.');
}

async function openDashboardActivity(index) {
  const activity = dashboardActivityItems[index];
  if (!activity) return;
  if (activity.type === 'file_movement') {
    window.location.assign(activity.url);
    return;
  }
  if (activity.type === 'application') {
    const target = new URL(window.ADMIN_RESIDENT_APPLICATIONS_URL, window.location.origin);
    target.searchParams.set('application', String(activity.record_id));
    target.hash = `resident-application-${activity.record_id}`;
    window.location.assign(target.toString());
    return;
  }
  if (activity.type === 'incident') {
    const search = document.getElementById('incident-search');
    if (search) {
      search.value = activity.reference || activity.detail.split(' ')[0];
      incidentCurrentPage = 1;
    }
    await showScreen('incidents', findNavItem('incidents'));
    const incident = INCIDENTS.find(item => Number(item.id) === Number(activity.record_id))
      || INCIDENTS.find(item => item.incident_number === activity.reference);
    if (incident) openViewIncident(incident.id);
    return;
  }
  showScreen('certificates', findNavItem('certificates'));
  const search = document.getElementById('cert-search');
  if (search) {
    const reference = activity.reference || activity.detail.split(' ')[0];
    search.value = reference;
    await filterCertBoard(reference);
    openViewCertReq(reference);
  }
}

function refreshPopulationStats() {
  const total = totalPopulation();
  document.querySelectorAll('[data-target="4812"]').forEach(el => {
    el.dataset.target = total;
    el.textContent = total.toLocaleString();
  });
}

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).map(part => part[0]).join('').slice(0, 2).toUpperCase() || 'ST';
}

// ═══════════════════════════════════════
// AGE UTILITIES
// ═══════════════════════════════════════
function calcAge(dob) {
  const today = new Date();
  const birth = new Date(dob);
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--;
  return age;
}

function isSenior(dob) {
  return calcAge(dob) >= 60;
}

function getAgeGroup(dob) {
  const a = calcAge(dob);
  if (a <= 12)  return '0–12 (Bata)';
  if (a <= 17)  return '13–17 (Kabataan)';
  if (a <= 35)  return '18–35 (Kabataang Adulto)';
  if (a <= 59)  return '36–59 (Gitnang Gulang)';
  return '60+ (Senior Citizens)';
}

// ═══════════════════════════════════════
// PUROK DATA
// ═══════════════════════════════════════
// PUROK_DATA is loaded exclusively from the database via db-connector.js
const PUROK_DATA = [];
let DEMOGRAPHIC_SUMMARY = null;

const PUROK_FALLBACK_COLORS = ['var(--green-500)', 'var(--blue-400)', '#F59E0B', '#A78BFA', '#34D399', '#F472B6'];

function escapeText(value = '') {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function buildPurokKey(number, name) {
  // number param ignored — purok name lang ang ginagamit
  const cleanName = String(name || number || '').trim().replace(/\s+/g, ' ');
  return cleanName;
}

function buildPurokLabel(number, name) {
  // number param ignored — purok name lang ang ginagamit
  const cleanName = String(name || number || '').trim().replace(/\s+/g, ' ');
  return cleanName;
}

function addPurokToState(purok, persistLocal = true) {
  if (!purok?.key || PUROK_DATA.some(p => p.key.toLowerCase() === purok.key.toLowerCase())) return false;
  PUROK_DATA.push({
    key: purok.key,
    label: purok.label || purok.key,
    total: Number(purok.total || 0),
    color: purok.color || PUROK_FALLBACK_COLORS[PUROK_DATA.length % PUROK_FALLBACK_COLORS.length],
    pct: Number(purok.pct || 0),
  });
  if (persistLocal) persistCustomPuroks();
  syncPurokSelects();
  return true;
}

// persistCustomPuroks and loadCustomPuroks disabled — purok data comes from DB only
function persistCustomPuroks() { /* disabled — DB is source of truth */ }
function loadCustomPuroks() {
  // Clear any leftover localStorage puroks from old version
  try { localStorage.removeItem('smartbrgy_custom_puroks'); } catch(e) {}
}

function syncPurokSelects(selectedValue = '') {
  document.querySelectorAll('#res-purok').forEach(select => {
    const current = selectedValue || select.value;
    select.innerHTML = '';
    if (PUROK_DATA.length === 0) {
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = '— Walang purok. Mag-add muna sa Demographics. —';
      placeholder.disabled = true;
      select.appendChild(placeholder);
      return;
    }
    PUROK_DATA.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.key;
      opt.textContent = p.label || p.key;
      select.appendChild(opt);
    });
    if (current && PUROK_DATA.some(p => p.key === current)) select.value = current;
  });
}

function openAddPurok() {
  const modal = document.getElementById('modal-purok');
  if (modal) delete modal.dataset.editKey;
  const labelEl = document.getElementById('purok-label');
  const colorEl = document.getElementById('purok-color');
  if (labelEl) { labelEl.value = ''; labelEl.disabled = false; }
  if (colorEl) colorEl.value = '#22C55E';
  const title = modal?.querySelector('.modal-title');
  if (title) title.textContent = ' Add Purok';
  const saveBtn = modal?.querySelector('button.btn-green');
  if (saveBtn) saveBtn.textContent = ' Save Purok';
  openModal('modal-purok');
}

const submitLocks = new Set();

/**
 * Run a save once at a time: a second click while the request is in flight does nothing, and the button
 * shows it is busy. Prevents duplicate records from a double-click or a slow connection.
 */
async function runSubmitOnce(key, buttonId, task) {
  if (submitLocks.has(key)) return undefined;
  submitLocks.add(key);
  const button = document.getElementById(buttonId);
  if (button) { button.disabled = true; button.setAttribute?.('aria-busy', 'true'); }
  try {
    return await task();
  } finally {
    submitLocks.delete(key);
    if (button) { button.disabled = false; button.removeAttribute?.('aria-busy'); }
  }
}

async function savePurok() {
  return runSubmitOnce('purok', 'purok-save-button', savePurokRecord);
}

async function savePurokRecord() {
  const name = document.getElementById('purok-label')?.value.trim();
  const color = document.getElementById('purok-color')?.value || '#22C55E';
  if (!name) {
    window.FormFeedback?.showErrors({ 'purok-label': [adminText('Enter a purok display name.')] });
    return;
  }

  try {
    const response = await fetch('/staff/puroks', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', ...csrfRequestHeaders() },
      body: JSON.stringify({ name, color })
    });
    const payload = await response.json();
    if (!response.ok) {
      const message = payload?.errors ? Object.values(payload.errors).flat()[0] : payload?.message;
      throw new Error(message || 'Unable to add the purok.');
    }
    closeModal('modal-purok');
    showToast(payload.message, 'green');
    await loadPuroks();
  } catch (error) {
    showToast(error.message, 'red');
  }
}

/** 'loading' | 'loaded' | 'failed': lets purok panels tell "still loading" and "could not load" apart from "no data". */
let purokLoadState = 'loading';
let purokLoadError = null;

/**
 * Message for a panel that depends on the purok list, or null when the list has data to show.
 * Distinguishes loading, a failed load (with retry) and a barangay that has no puroks yet.
 */
function purokPanelState() {
  if (PUROK_DATA.length > 0) return null;
  if (purokLoadState === 'failed') return `<div class="dashboard-empty resident-table-error">${listErrorMarkup(purokLoadError, 'loadPuroks()', 'Purok data could not be loaded.')}</div>`;
  if (purokLoadState === 'loading') return `<div class="dashboard-empty" role="status">${escapeText(adminText('Loading purok data…'))}</div>`;
  return `<div class="dashboard-empty">${escapeText(adminText('No puroks have been added yet.'))}</div>`;
}

async function loadPuroks({ background = false } = {}) {
  const liveContext = background ? { app: document.getElementById('app'), url: window.location.href } : null;
  if (!background) purokLoadState = 'loading';
  try {
    const response = await fetch('/staff/puroks', {
      signal: background ? window.SiteLiveUpdates?.signal : undefined, credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    });
    handleWorkspaceLiveAccess(response, background, liveContext);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.message || 'Unable to load demographics.');

    if (!acceptWorkspaceSnapshot('puroks', payload, background, liveContext)) return;
    PUROK_DATA.splice(0, PUROK_DATA.length, ...payload.data.map(purok => ({
      databaseId: purok.id,
      key: purok.name,
      label: purok.name,
      color: purok.color,
      residentsCount: Number(purok.residents_count || 0),
      householdsCount: Number(purok.households_count || 0),
      seniorCount: Number(purok.senior_count || 0),
      pwdCount: Number(purok.pwd_count || 0),
      fourPsCount: Number(purok.four_ps_count || 0)
    })));
    DEMOGRAPHIC_SUMMARY = payload.demographics;
    purokLoadState = 'loaded';
    purokLoadError = null;
    syncPurokSelects();
    renderDemographics();
    renderDashPurokBreakdown();
    return true;
  } catch (error) {
    if (background) return;
    console.error('Purok loading failed:', error);
    purokLoadState = 'failed';
    purokLoadError = error;
    renderDashPurokBreakdown();
    renderPurokCards();
    if (PUROK_DATA.length === 0) {
      // Without puroks the required Purok field cannot be filled: say so in the field instead of leaving it blank.
      document.querySelectorAll('#res-purok').forEach(select => {
        select.innerHTML = '';
        const option = document.createElement('option');
        option.value = '';
        option.disabled = true;
        option.selected = true;
        option.textContent = adminText('Puroks could not be loaded. Close and reopen this form to try again.');
        select.appendChild(option);
      });
    }
    showToast(requestErrorMessage(error, 'Unable to load demographics.'), 'red');
    return false;
  }
}

/** The resident form needs the purok list; retry loading it when an earlier load failed. */
async function ensurePuroksLoaded(selected = '') {
  if (PUROK_DATA.length > 0) return true;
  const loaded = await loadPuroks();
  if (loaded) syncPurokSelects(selected);
  return loaded;
}

async function refreshDemographics() {
  const refreshed = await loadPuroks();

  if (refreshed) {
    showToast('Demographics data refreshed.', 'green');
  }
}

loadCustomPuroks();

// ═══════════════════════════════════════
// CERTIFICATE TYPES
// ═══════════════════════════════════════
// Fees are not listed here: they come from the server (App\CertificateType, window.CERTIFICATE_FEES).
const CERTIFICATE_TYPES = [
  { id: 'RVC',  label: 'Registered Voter Certification', icon: '', days: 'Confirm with barangay' },
  { id: 'BC',   label: 'Barangay Clearance',        icon: '', days: '1 day' },
  { id: 'CR',   label: 'Certificate of Residency',  icon: '', days: '1 day' },
  { id: 'CI',   label: 'Certificate of Indigency',  icon: '', days: '1 day' },
  { id: 'BID',  label: 'Barangay ID',               icon: '', days: '3-5 days' },
  { id: 'CTFJ', label: 'First Time Jobseeker',      icon: '', days: '1 day' },
  { id: 'BBC',  label: 'Business Clearance',        icon: '', days: '3-5 days' },
];

/** The entry for a certificate name in a server-provided map; tolerant of case, spacing and "Job Seeker". */
function certificateEntry(entries, type) {
  const normalize = text => String(text || '').trim().toLowerCase().replace(/\s+/g, ' ').replace('job seeker', 'jobseeker');
  const key = Object.keys(entries || {}).find(name => normalize(name) === normalize(type));
  return key ? entries[key] : null;
}

/** The server's fee entry for a certificate name. */
function certificateFee(type) {
  return certificateEntry(window.CERTIFICATE_FEES, type);
}

/**
 * Details staff confirm when issuing a certificate whose template prints them (App\CertificateType::staffEnteredDetails(),
 * passed as window.CERTIFICATE_STAFF_DETAILS), including verified residency and eligibility for First Time Jobseeker.
 */
function certificateStaffDetails(type) {
  return certificateEntry(window.CERTIFICATE_STAFF_DETAILS, type) || [];
}

/** Shows, and requires, only the detail fields the chosen certificate prints; hidden ones are cleared. */
function syncCertificateDetailFields(container, type) {
  const needed = certificateStaffDetails(type);
  (container?.querySelectorAll('[data-certificate-detail]') || []).forEach(group => {
    const shown = needed.includes(group.dataset.certificateDetail);
    const input = group.querySelector('input');
    group.hidden = !shown;
    if (!input) return;
    input.required = shown;
    if (!shown) {
      if (input.type === 'checkbox') input.checked = false;
      else input.value = '';
    }
  });
}

/** The visible detail fields as the issue endpoints expect them. */
function certificateDetailPayload(container) {
  const payload = {};
  (container?.querySelectorAll('[data-certificate-detail]:not([hidden]) input') || []).forEach(input => {
    const detail = input.closest('[data-certificate-detail]').dataset.certificateDetail;
    payload[detail] = input.type === 'checkbox' ? (input.checked ? 1 : 0) : (input.value === '' ? null : (input.type === 'number' ? Number(input.value) : input.value));
  });
  return payload;
}

/** The first visible detail field that is empty or invalid, so staff can complete it before issuing. */
function incompleteCertificateDetail(container) {
  return [...(container?.querySelectorAll('[data-certificate-detail]:not([hidden]) input') || [])]
    .find(input => (input.type === 'checkbox' ? !input.checked : input.value === '') || (typeof input.checkValidity === 'function' && !input.checkValidity())) || null;
}

/** "PHP 25.00", "Free", or for a fee the barangay has not confirmed "PHP 200.00 (not yet confirmed)". */
function certificateFeeText(type) {
  const fee = certificateFee(type);
  if (!fee) return '—';
  const amount = Number(fee.amount) === 0 ? 'Free' : `PHP ${Number(fee.amount).toFixed(2)}`;
  return fee.confirmed ? amount : `${amount} (${adminText('not yet confirmed')})`;
}

// ═══════════════════════════════════════
// RFID TAGS — DOCUMENT/FOLDER TRACKING (no rfid in resident record)
// ═══════════════════════════════════════
const INCIDENTS = [];
let incidentCurrentPage = 1;
let incidentLastPage = 1;
let incidentSearchTimer = null;

const CERT_REQUESTS = [];

const AUDIT_LOGS = [];

const USERS = [];

// ═══════════════════════════════════════
// RESIDENT STATUS
// ═══════════════════════════════════════
const RESIDENT_STATUS = {};

const REQUEST_RECORDS = [];

const ELIGIBILITY_RULES = {
  'RVC':  { label: 'Registered Voter Certification', needsGoodStanding: true, oneTimeOnly: false, requiresActive: true },
  'BC':   { label: 'Barangay Clearance',       needsGoodStanding: true,  oneTimeOnly: false, requiresActive: true },
  'CR':   { label: 'Certificate of Residency', needsGoodStanding: false, oneTimeOnly: false, requiresActive: true },
  'CI':   { label: 'Certificate of Indigency', needsGoodStanding: true, oneTimeOnly: false, requiresActive: true },
  'BID':  { label: 'Barangay ID',              needsGoodStanding: false, oneTimeOnly: false, requiresActive: true },
  'CTFJ': { label: 'First Time Jobseeker',     needsGoodStanding: false, oneTimeOnly: true,  requiresActive: true },
  'BBC':  { label: 'Business Clearance',       needsGoodStanding: true,  oneTimeOnly: false, requiresActive: true },
};

// ═══════════════════════════════════════
// THEME TOGGLE (Light / Dark Mode)
// ═══════════════════════════════════════
let isLightMode = document.body?.classList?.contains('light-mode') ?? true;

function toggleTheme() {
  if (window.PersonnelNavigation?.toggleTheme) {
    window.PersonnelNavigation.toggleTheme();
  } else {
    isLightMode = !isLightMode;
    document.documentElement.dataset.theme = isLightMode ? 'light' : 'dark';
    document.documentElement.classList.toggle('dark', !isLightMode);
    document.body.classList.toggle('light-mode', isLightMode);
    try { localStorage.setItem('smartbrgy_theme', isLightMode ? 'light' : 'dark'); } catch (_) {}
  }
  isLightMode = document.documentElement.dataset.theme !== 'dark';
  const label = document.getElementById('theme-label');
  const actionLabel = isLightMode ? 'Dark Mode' : 'Light Mode';
  const themeButton = document.getElementById('theme-toggle');
  if (label) label.textContent = actionLabel;
  if (themeButton) { themeButton.setAttribute('aria-label', actionLabel); themeButton.title = actionLabel; }
  refreshDashboardPieTheme();
  showToast(isLightMode ? 'Light mode is on.' : 'Dark mode is on.', 'green');
}

function changeFontSize(dir) {
  const current = parseFloat(getComputedStyle(document.body).fontSize);
  if (dir === 0) { document.body.style.fontSize = '13.5px'; showToast('Font size reset.', ''); return; }
  const newSize = Math.min(Math.max(current + dir * 1.5, 11), 18);
  document.body.style.fontSize = newSize + 'px';
  showToast(`Font size: ${newSize.toFixed(0)}px`, '');
}

// ── Current logged-in user access ──
let currentUserAccess = 'Full';
let currentUserRole   = 'Super Administrator';
let currentUserName   = '';

// ═══════════════════════════════════════
// NAVIGATION
// ═══════════════════════════════════════
function findNavItem(screenId) {
  return [...document.querySelectorAll('.nav-item')]
    .find(item => item.getAttribute('data-screen') === screenId || item.getAttribute('onclick')?.includes(`showScreen('${screenId}'`)) || null;
}

function showScreen(id, el, updateHistory = true) {
  // Role-based guard
  const screenPermMap = {
    'dashboard': 'Dashboard', 'demographics': 'Records',
    'records': 'Records', 'voters': 'Records', 'certificates': 'Certificates',
    'request-records': 'Requests', 'incidents': 'Incidents',
    'audit': 'Audit', 'users': 'Users', 'settings': 'Settings'
  };
  const needed = screenPermMap[id];
  const allowed = ACCESS_PERMS[currentUserAccess] || ACCESS_PERMS['View Only'];
  if (window.PERSONNEL_SCREEN_ACCESS ? !window.PERSONNEL_SCREEN_ACCESS[id] : (needed && !allowed.includes(needed))) {
    showToast(`${adminText('No access to')} "${needed}". ${adminText('Contact the Admin.')}`, 'red');
    return;
  }
  const screen = document.getElementById('screen-' + id);
  if (!screen) return;
  const screenUrl = window.ADMIN_SCREEN_ROUTES?.[id];
  if (updateHistory && screenUrl && window.history?.pushState) {
    const destination = new URL(screenUrl, window.location.href);
    if (destination.pathname !== window.location.pathname) window.history.pushState({ adminScreen: id }, '', screenUrl);
  }
  document.querySelectorAll('.content').forEach(c => c.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  screen.classList.add('active');
  const topbarScreenName = document.getElementById('topbar-screen-name');
  if (topbarScreenName) topbarScreenName.textContent = screen.querySelector?.('.page-header h1')?.textContent?.trim() || 'Dashboard';
  if (el) el.classList.add('active');
  try { localStorage.setItem('smartbrgy_active_screen', id); } catch (_) {}
  if (screen) { screen.setAttribute('tabindex', '-1'); screen.focus({ preventScroll: true }); }
  document.querySelectorAll('.nav-item').forEach(item => item.setAttribute('aria-current', item === el ? 'page' : 'false'));
  if (id === 'dashboard') {
    refreshDashboardStats();
    startDashboardLiveRefresh();
  }
  if (id === 'audit') {
    if (typeof reloadAuditLog === 'function') reloadAuditLog();
    else renderAuditLog();
  }
  if (id === 'users') void reloadUsers();
  toggleNavigation(false);
  if (id === 'request-records') void loadRequestRecords(1);
  if (id === 'request-records' && typeof loadRestrictions === 'function') void loadRestrictions(1);
  if (id === 'certificates') {
    renderCertKanban();
    void loadCertBoard({ poll: true });
    const badge = document.getElementById('cert-nav-badge');
    if (badge) { badge.textContent = '0'; badge.style.display = 'none'; }
  }
  if (id === 'demographics') void loadPuroks();
  if (id === 'voters') loadVoterRegistry(voterCurrentPage);
  if (id === 'records' && !hasStaffPermission('records.view') && hasStaffPermission('households.view')) openHouseholdManagement();
  if (id === 'incidents') return loadIncidents(incidentCurrentPage);
}

function openDashboardFeature(screen) {
  const details = {
    certificates: ['Open certificate requests', 'Go to Certificates & Clearances to review requests and issue the selected certificate.'],
  }[screen];
  if (!details) return;
  dashboardActionDestination = screen;
  document.getElementById('dashboard-action-title').textContent = details[0];
  document.getElementById('dashboard-action-message').textContent = details[1];
  document.getElementById('dashboard-action-confirm').textContent = 'Continue';
  openModal('modal-dashboard-action');
}

function offerDashboardFeature(screen, title, message) {
  dashboardActionDestination = screen;
  document.getElementById('dashboard-action-title').textContent = title;
  document.getElementById('dashboard-action-message').textContent = message;
  document.getElementById('dashboard-action-confirm').textContent = 'Open feature';
  openModal('modal-dashboard-action');
}

function confirmDashboardFeature() {
  const screen = dashboardActionDestination;
  dashboardActionDestination = null;
  closeModal('modal-dashboard-action');
  if (screen) showScreen(screen, findNavItem(screen));
}

function openDashboardResidentForm() {
  dashboardActionOrigin = true;
  openAddResident();
}

function openDashboardIncidentForm() {
  dashboardActionOrigin = true;
  void openAddIncident();
}

function applyAccessControl(access) {
  applyStaffActionVisibility();
  if (window.PERSONNEL_SCREEN_ACCESS) {
    document.querySelectorAll('.nav-item[data-screen]').forEach(item => { item.style.display = window.PERSONNEL_SCREEN_ACCESS[item.dataset.screen] ? '' : 'none'; });
    return;
  }
  currentUserAccess = access || 'Full';
  const allowed = ACCESS_PERMS[currentUserAccess] || ACCESS_PERMS['View Only'];
  document.querySelectorAll('.nav-item[data-perm]').forEach(item => {
    const perm = item.getAttribute('data-perm');
    if (perm && !allowed.includes(perm)) {
      item.style.display = 'none';
    } else {
      item.style.display = '';
    }
  });
}

// ═══════════════════════════════════════
// ═══════════════════════════════════════
// LOGIN — REAL-TIME CLOCK, PARTICLES, FACE SCAN
// ═══════════════════════════════════════

// ── Real-time login clock ──
function startLoginClock() {
  const tick = () => {
    const now = new Date();
    const c = document.getElementById('login-clock');
    const d = document.getElementById('login-date');
    if (c) c.textContent = now.toLocaleTimeString('en-PH', { hour12: false });
    if (d) d.textContent = now.toLocaleDateString('en-PH', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  };
  tick();
  setInterval(tick, 1000);
}

// ── Stat ticker ──
const TICKER_LINES = [
  'SmartBrgy staff workspace&ensp;|&ensp;RFID cabinet hardware integration pending',
  'Online Portal: <strong style="color:rgba(0,255,106,0.85);">Active</strong>&ensp;|&ensp;5 Active Puroks',
];
let tickerIdx = 0;
function startTicker() {
  const el = document.getElementById('login-ticker-text');
  if (!el) return;
  el.innerHTML = TICKER_LINES[0];
  setInterval(() => {
    tickerIdx = (tickerIdx + 1) % TICKER_LINES.length;
    el.style.opacity = '0';
    el.style.transform = 'translateY(5px)';
    setTimeout(() => {
      el.innerHTML = TICKER_LINES[tickerIdx];
      el.style.opacity = '1';
      el.style.transform = 'translateY(0)';
    }, 360);
  }, 3800);
}

// ── Floating particles ──
function initLoginParticles() {
  const c = document.getElementById('login-particles');
  if (!c) return;
  if (!document.getElementById('particle-kf')) {
    const s = document.createElement('style');
    s.id = 'particle-kf';
    s.textContent = '@keyframes floatUp{0%{transform:translateY(0) scale(1);opacity:0}8%{opacity:1}85%{opacity:.4}100%{transform:translateY(-100vh) scale(.3);opacity:0}}';
    document.head.appendChild(s);
  }
  for (let i = 0; i < 20; i++) {
    const p = document.createElement('div');
    const sz = Math.random() * 2.5 + 1;
    const op = 0.1 + Math.random() * 0.18;
    p.style.cssText = `position:absolute;width:${sz}px;height:${sz}px;border-radius:50%;left:${Math.random()*100}%;bottom:-8px;background:rgba(0,255,106,${op});box-shadow:0 0 ${sz*4}px rgba(0,255,106,.25);animation:floatUp ${12+Math.random()*14}s ${Math.random()*10}s infinite linear;pointer-events:none;`;
    c.appendChild(p);
  }
}


const VALID_CREDENTIALS = [];

function isStrongPassword(pw) {
  // min 8 chars, at least one uppercase, lowercase, digit, special char
  return pw.length >= 8
    && /[A-Z]/.test(pw)
    && /[a-z]/.test(pw)
    && /[0-9]/.test(pw)
    && /[^A-Za-z0-9]/.test(pw);
}

function fillSample() {
  showToast('Use your authorized Laravel staff account.', '');
}

async function doLoginCreds() {
  const empId = (document.getElementById('login-empid') || {}).value?.trim() || '';
  const uname = (document.getElementById('login-user') || {}).value?.trim() || '';
  const pw    = (document.getElementById('login-pass') || {}).value || '';

  if (!empId) { showToast('Please enter your Employee ID.', 'red'); return; }
  if (!uname) { showToast('Please enter your username.', 'red'); return; }
  if (!pw)    { showToast('Please enter your password.', 'red'); return; }

  // 1. Check hardcoded credentials first
  const match = VALID_CREDENTIALS.find(c =>
    c.empId === empId && c.username === uname && c.password === pw
  );
  if (match) { _doLoginSuccess(match.name, match.role); return; }

  // 2. Check database (para sa mga bagong nai-add na users)
  showToast('Invalid Employee ID, username, or password. Please check your credentials.', 'red');
}

function _doLoginSuccess(name, role) {
  const btn = document.getElementById('lp-login-btn');
  if (btn) { btn.textContent = 'AUTHENTICATING...'; btn.disabled = true; }
  setTimeout(() => {
    if (btn) { btn.textContent = 'SECURE LOGIN'; btn.disabled = false; }
    launchApp(name, role);
  }, 1000);
}

// Init on page load
window.addEventListener('DOMContentLoaded', () => {
  if (window.AUTHENTICATED_USER) return;

  startLoginClock();
  startTicker();
  initLoginParticles();
});


function legacyLaunchApp(name, role) {
  currentUserName = name || 'Staff';
  currentUserRole = role || 'Staff';
  // Map role → access level
  const user = USERS.find(u => u.name === name) || VALID_CREDENTIALS.find(c => c.name === name);
  const dbUser = USERS.find(u => u.name === name);
  currentUserAccess = dbUser?.access || (() => {
    const roleAccessMap = {
      'Super Administrator': 'Full Access',
      'Barangay Captain':    'Full Access',
      'Barangay Secretary':  'Full Access',
      'Records Officer':     'Records & Certificates',
      'Barangay Clerk':      'Certificates Only',
      'Tanod Captain':       'Incidents Only',
      'Data Encoder':        'View Only',
    };
    return roleAccessMap[role] || 'View Only';
  })();

  document.getElementById('login-screen').style.display = 'none';
  const app = document.getElementById('app');
  app.classList.add('visible');

// Apply nav access control
applyAccessControl(currentUserAccess);

// Update user display in sidebar if element exists
const userNameEl = document.getElementById('sidebar-user-name');

if (userNameEl) userNameEl.textContent = name || 'Staff';

startClock();

showScreen(window.ADMIN_ACTIVE_SCREEN || 'dashboard', findNavItem(window.ADMIN_ACTIVE_SCREEN || 'dashboard'), false);

}
let logoutPending = false;

function doLogout() {
  const dialog = document.getElementById('logout-dialog');
  if (!dialog || dialog.open) return;
  document.getElementById('logout-error').hidden = true;
  dialog.showModal();
}

function cancelLogout() {
  if (!logoutPending) document.getElementById('logout-dialog').close();
}

async function confirmLogout() {
  const dialog = document.getElementById('logout-dialog');
  if (!dialog?.open || logoutPending) return;
  const error = document.getElementById('logout-error');
  const confirmButton = document.getElementById('logout-confirm');
  logoutPending = true;
  error.hidden = true;
  dialog.setAttribute('aria-busy', 'true');
  dialog.querySelectorAll('button').forEach(button => button.disabled = true);
  confirmButton.textContent = 'Logging out...';

  try {
    const response = await fetch(dialog.dataset.logoutUrl, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json', ...csrfRequestHeaders() }
    });
    if (!response.ok) {
      throw new Error(response.status === 419
        ? 'Your session has expired. Refresh this page and try again.'
        : 'Unable to log out. Please try again.');
    }
    try { localStorage.removeItem('smartbrgy_active_screen'); } catch (_) {}
    window.location.href = dialog.dataset.loginUrl;
  } catch (failure) {
    error.textContent = failure instanceof TypeError
      ? 'Unable to connect. Check your connection and try again.'
      : failure.message || 'Unable to log out. Please try again.';
    error.hidden = false;
  } finally {
    logoutPending = false;
    dialog.removeAttribute('aria-busy');
    dialog.querySelectorAll('button').forEach(button => button.disabled = false);
    confirmButton.textContent = 'Log out';
  }
}

// ═══════════════════════════════════════
// CLOCK
// ═══════════════════════════════════════
let clockTimer = null;

function startClock() {
  function tick() {
    const el = document.getElementById('clock-display');
    if (el) el.textContent = new Date().toLocaleTimeString('en-PH', { hour12: false });
  }
  tick();
  if (clockTimer === null) clockTimer = setInterval(tick, 1000);
}

// ═══════════════════════════════════════
// COUNTERS
// ═══════════════════════════════════════
function runCounters() {
  document.querySelectorAll('.counter').forEach(el => {
    const target = parseInt(el.dataset.target);
    let cur = 0;
    const step = Math.ceil(target / 60);
    const iv = setInterval(() => {
      cur = Math.min(cur + step, target);
      el.textContent = cur.toLocaleString();
      if (cur >= target) clearInterval(iv);
    }, 18);
  });
}

// ═══════════════════════════════════════
// DASHBOARD PUROK BREAKDOWN
// ═══════════════════════════════════════
let dashboardPurokDataSignature = null;

function renderDashPurokBreakdown() {
  const container = document.getElementById('dash-purok-breakdown');
  if (!container) return;
  const panelState = purokPanelState();
  if (panelState) {
    container.innerHTML = panelState;
    dashboardPurokDataSignature = null;
    return;
  }
  syncPurokSelects();
  const countByPurok = {};
  RESIDENTS.forEach(r => { countByPurok[r.purok] = (countByPurok[r.purok] || 0) + 1; });
  const total = Number(DEMOGRAPHIC_SUMMARY?.total ?? RESIDENTS.length);
  const entries = PUROK_DATA.map(p => [p.label, Math.max(0, Number(p.residentsCount ?? countByPurok[p.key] ?? 0))]);
  const chartTotal = entries.reduce((sum, [, count]) => sum + count, 0);
  const palette = ['#22c55e', '#3b82f6', '#f59e0b', '#a78bfa', '#fb923c', '#ef4444', '#60a5fa', '#34d399'];
  const dataSignature = JSON.stringify(entries);

  const hasRenderedPurokContent = chartTotal
    ? Boolean(container.querySelector('#dash-purok-pie'))
    : Boolean(container.querySelector('.dashboard-empty'));

  if (dataSignature !== dashboardPurokDataSignature || !hasRenderedPurokContent) {
    dashboardPurokDataSignature = dataSignature;
    container.innerHTML = chartTotal
      ? `<div class="dashboard-purok-chart-wrap">
          <canvas id="dash-purok-pie" class="dashboard-pie" width="240" height="240" role="img" aria-label="Residents by purok pie chart. Hover or select a slice to see its count."></canvas>
          <div class="dashboard-pie-breakdown" role="list" aria-label="Resident counts by purok">${entries.map(([label, count], index) => {
        const percent = Math.round((count / chartTotal) * 100);
        return `<div class="dashboard-pie-item" role="listitem">
          <span class="dashboard-pie-swatch" style="--pie-color:${palette[index % palette.length]}"></span><span class="dashboard-pie-label">${escapeText(label)}</span><strong>${count.toLocaleString()} (${percent}%)</strong>
        </div>`;
      }).join('')}</div>
        </div>`
      : `<div class="dashboard-empty">No resident counts available by purok.</div><div class="dashboard-pie-breakdown" role="list" aria-label="Resident counts by purok">${entries.map(([label], index) => `<div class="dashboard-pie-item" role="listitem"><span class="dashboard-pie-swatch" style="--pie-color:${palette[index % palette.length]}"></span><span class="dashboard-pie-label">${escapeText(label)}</span><strong>0 (0%)</strong></div>`).join('')}</div>`;

    const canvas = container.querySelector('#dash-purok-pie');
    if (canvas) mountDashboardPie(canvas, entries, chartTotal, palette, 'Residents by purok', 'Total residents');
  }

  let highest = null;
  PUROK_DATA.forEach(p => {
    const count = Number(p.residentsCount ?? countByPurok[p.key] ?? 0);
    if (!highest || count > highest.count) highest = { label: p.label, count };
  });
  const interpretation = document.getElementById('dash-purok-interpretation');
  if (interpretation) {
    interpretation.textContent = highest && total > 0
      ? adminText(':purok has the largest registered population: :count of :total residents (:percent%).', { purok: highest.label, count: highest.count.toLocaleString(), total: total.toLocaleString(), percent: Math.round(highest.count / total * 100) })
      : adminText('Purok interpretation will appear when resident records are available.');
  }
}

// ═══════════════════════════════════════
// DEMOGRAPHICS
// ═══════════════════════════════════════
function legacyRenderDemographics() {
  renderPurokCards();
  renderAgeDistribution();
  renderSeniorList();
}

function legacyRenderPurokCards() {
  const grid = document.getElementById('demo-purok-grid');
  if (!grid) return;
  syncPurokSelects();
  grid.innerHTML = '';
  const countByPurok = {};
  const seniorByPurok = {};
  RESIDENTS.forEach(r => {
    countByPurok[r.purok] = (countByPurok[r.purok] || 0) + 1;
    if (isSenior(r.dob)) seniorByPurok[r.purok] = (seniorByPurok[r.purok] || 0) + 1;
  });
  const total = RESIDENTS.length;
  PUROK_DATA.forEach(p => {
    const count = countByPurok[p.key] || 0;
    const pct = total > 0 ? ((count / total) * 100).toFixed(1) : '0.0';
    const barPct = total > 0 ? (count / total * 100) : 0;
    const seniorCount = seniorByPurok[p.key] || 0;
    grid.innerHTML += `
      <div class="demo-purok-card">
        <div class="demo-purok-name"> ${escapeText(p.label)}</div>
        <div class="demo-purok-pop">${count.toLocaleString()}</div>
        <div class="demo-purok-pct">${pct}% ${adminText('of total population')}</div>
        ${seniorCount > 0 ? `<div class="demo-purok-senior"> ${seniorCount} Senior Citizen${seniorCount > 1 ? 's' : ''}</div>` : ''}
        <div class="demo-purok-bar">
          <div class="progress-bar"><div class="progress-fill" style="width:${barPct}%;background:${p.color}"></div></div>
        </div>
      </div>`;
  });
}

function legacyRenderAgeDistribution() {
  const list = document.getElementById('age-distribution-list');
  if (!list) return;
  const groups = [
    { label: '0–12 (Bata)',             color: '#60A5FA',             min: 0,  max: 12  },
    { label: '13–17 (Kabataan)',         color: 'var(--green-500)',    min: 13, max: 17  },
    { label: '18–35 (Kabataang Adulto)', color: 'var(--green-500)',    min: 18, max: 35  },
    { label: '36–59 (Gitnang Gulang)',   color: 'var(--blue-400)',     min: 36, max: 59  },
    { label: '60+ (Senior Citizens)',    color: 'var(--senior-color)', min: 60, max: 999 },
  ];
  const counts = groups.map(g => ({ ...g, count: 0 }));
  RESIDENTS.forEach(r => {
    const age = calcAge(r.dob);
    const g = counts.find(x => age >= x.min && age <= x.max);
    if (g) g.count++;
  });
  const total = RESIDENTS.length;
  list.innerHTML = '';
  counts.forEach(g => {
    const pct = total > 0 ? ((g.count / total) * 100).toFixed(1) : '0.0';
    const barPct = total > 0 ? (g.count / total * 100 * 2.8) : 0;
    list.innerHTML += `
      <div>
        <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;">
          <span style="color:var(--text-secondary)">${g.label}</span>
          <span style="color:var(--text-primary);font-weight:600">${g.count.toLocaleString()} (${pct}%)</span>
        </div>
        <div class="progress-bar"><div class="progress-fill" style="width:${barPct}%;background:${g.color}"></div></div>
      </div>`;
  });
}

function legacyRenderSeniorList() {
  const container = document.getElementById('senior-citizens-list');
  if (!container) return;
  const seniors = RESIDENTS.filter(r => isSenior(r.dob));
  // Update count
  const countEl = document.getElementById('demo-senior-count');
  if (countEl) countEl.textContent = seniors.length;

  if (seniors.length === 0) {
    container.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:20px;">Walang senior citizen sa sample data.</div>';
    return;
  }
  container.innerHTML = `
    <table class="tbl" data-num-cols="3">
      <thead><tr><th>Resident ID</th><th>Pangalan</th><th>Edad</th><th>Kaarawan</th><th>Purok</th><th>Status</th><th>Senior Badge</th></tr></thead>
      <tbody>${seniors.map(r => {
        const age = calcAge(r.dob);
        return `<tr>
          <td><span style="font-family:var(--font-mono);font-size:10.5px;color:var(--blue-400);">${r.id}</span></td>
          <td><strong style="color:var(--text-primary);">${r.name}</strong></td>
          <td><span style="font-weight:700;color:var(--senior-color);font-size:14px;">${age}</span></td>
          <td style="font-size:11.5px;">${r.dob}</td>
          <td>${r.purok}</td>
          <td><span class="badge ${r.status === 'Active' ? 'badge-green' : 'badge-red'}">${r.status}</span></td>
          <td><span class="badge badge-senior"> Senior Citizen</span></td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
}

// ═══════════════════════════════════════
// RESIDENTS TABLE
// ═══════════════════════════════════════
function legacyRenderResidentsTable(filter = '', statusFilter = '') {
  const tbody = document.getElementById('records-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';
  RESIDENTS
    .filter(r => {
      const matchText = !filter || r.name.toLowerCase().includes(filter.toLowerCase()) || r.id.toLowerCase().includes(filter.toLowerCase()) || r.purok.toLowerCase().includes(filter.toLowerCase());
      const senior = isSenior(r.dob);
      const matchStatus = !statusFilter
        || (statusFilter === 'Senior' && senior)
        || (statusFilter !== 'Senior' && r.status === statusFilter);
      return matchText && matchStatus;
    })
    .forEach(r => {
      const age = calcAge(r.dob);
      const senior = age >= 60;
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><span style="font-family:var(--font-mono);font-size:10.5px;color:var(--blue-400);">${r.id}</span></td>
        <td>
          <strong style="color:var(--text-primary);">${r.name}</strong>
          ${senior ? '<span class="badge badge-senior" style="margin-left:5px;font-size:9px;"> Senior</span>' : ''}
        </td>
        <td><span style="font-weight:700;color:${senior ? 'var(--senior-color)' : 'var(--text-primary)'};">${age}</span></td>
        <td>${r.purok}</td>
        <td>${r.gender}</td>
        <td>${r.civil}</td>
        <td><span class="badge ${r.status === 'Active' ? 'badge-green' : 'badge-red'}">${r.status}</span></td>
        <td>
          <button class="btn btn-xs btn-primary" onclick="openViewResident('${r.id}')"> View</button>
          <button data-action-permission="records.update" class="btn btn-xs" onclick="openEditResident('${r.id}')"> Edit</button>
          <button data-action-permission="records.archive" class="btn btn-xs btn-danger" style="margin-left:8px;" onclick="deleteResident('${r.id}')"> Delete</button>
        </td>`;
      tbody.appendChild(tr);
    });
}

function legacyBrowserFilterResidents() {
  const q = document.getElementById('residents-search')?.value || '';
  renderResidentsTable(q);
}

async function legacyDeleteResident(id) {
  if (!(await confirmAction('Sigurado ka bang tanggalin ang resident record na ito? Hindi na ito mababawi.', { title: 'Delete resident record', confirmLabel: 'Delete', danger: true }))) return;
  const idx = RESIDENTS.findIndex(r => r.id === id);
  if (idx === -1) return;
  const name = RESIDENTS[idx].name;
  RESIDENTS.splice(idx, 1);
  delete RESIDENT_STATUS[id];
  for (let i = REQUEST_RECORDS.length - 1; i >= 0; i--) {
    if (REQUEST_RECORDS[i].residentId === id) REQUEST_RECORDS.splice(i, 1);
  }
  addLiveAuditEntry('', 'record', 'Resident Record Deleted', `${id} — ${name}`, currentUserName || 'Staff');
  showToast(`Resident record ni ${name} ay natanggal.`, '');
  renderResidentsTable();
  renderDashPurokBreakdown();
  refreshPopulationStats();
}

function legacyFilterResidentStatus(val, el) {
  document.querySelectorAll('#screen-records .status-pill').forEach(p => p.classList.remove('active'));
  if (el) el.classList.add('active');
  renderResidentsTable('', val);
}

function legacyOpenEditResident(id) {
  const r = RESIDENTS.find(x => x.id === id);
  if (!r) { showToast('Resident not found.', 'red'); return; }
  syncPurokSelects(r.purok);

  // Set modal title
  const titleEl = document.getElementById('modal-resident-title');
  if (titleEl) titleEl.innerHTML = ' <span>I-edit ang Resident Record</span>';

  // Populate fields
  const nameParts = r.name.split(' ');
  const lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : '';
  const firstName = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : r.name;

  const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
  setVal('res-lastname', lastName);
  setVal('res-name', firstName);
  setVal('res-dob', r.dob);
  setVal('res-contact', r.contact);
  setVal('res-address', r.address || '');
  setVal('res-edit-id', r.id);

  // Dropdowns
  const setSelect = (id, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    for (let opt of el.options) { if (opt.value === val || opt.text === val) { el.value = opt.value; break; } }
  };
  setSelect('res-gender', r.gender);
  setSelect('res-civil', r.civil);
  setSelect('res-purok', r.purok);
  setSelect('res-type', r.type);
  setCheckedSpecialGroups(r.specialGroups || []);

  openModal('modal-resident');
}

function legacyBrowserOpenAddResident() {
  syncPurokSelects();
  // Reset title and fields for adding a new resident
  const titleEl = document.getElementById('modal-resident-title');
  if (titleEl) titleEl.innerHTML = ' <span>I-register ang Bagong Resident</span>';
  ['res-lastname','res-name','res-dob','res-contact','res-address','res-edit-id'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  setCheckedSpecialGroups([]);
  openModal('modal-resident');
}

function legacySaveResident() {
  const name = document.getElementById('res-name')?.value?.trim();
  const lastName = document.getElementById('res-lastname')?.value?.trim();
  const dob = document.getElementById('res-dob')?.value;
  const editId = document.getElementById('res-edit-id')?.value;
  if (!name) { showToast('Please fill in the required fields.', 'red'); return; }

  const fullName = (name + (lastName ? ' ' + lastName : '')).trim();
  const contact = document.getElementById('res-contact')?.value || '';
  const gender = document.getElementById('res-gender')?.value || 'Male';
  const civil = document.getElementById('res-civil')?.value || 'Single';
  const purok = document.getElementById('res-purok')?.value || 'Purok 1 - Sampaguita';
  const type = document.getElementById('res-type')?.value || 'Homeowner';

  if (editId) {
    // EDIT existing
    const idx = RESIDENTS.findIndex(x => x.id === editId);
    if (idx >= 0) {
      RESIDENTS[idx].name = fullName;
      if (dob) RESIDENTS[idx].dob = dob;
      RESIDENTS[idx].contact = contact;
      RESIDENTS[idx].gender = gender;
      RESIDENTS[idx].civil = civil;
      RESIDENTS[idx].purok = purok;
      RESIDENTS[idx].type = type;
      showToast(' Record updated successfully: ' + fullName, 'green');
      renderResidentsTable();
    }
  } else {
    // ADD new
    const newId = 'ANB-IG-' + String(RESIDENTS.length + 1).padStart(4, '0');
    RESIDENTS.push({ id: newId, name: fullName, purok, dob: dob || '2000-01-01', gender, civil, contact, status: 'Active', household: 'HH-NEW', type });
    RESIDENT_STATUS[newId] = { blotter: false, blotterDetails: [], goodStanding: true, notes: '' };
    showToast(' Resident registered: ' + fullName + ' (' + newId + ')', 'green');
    renderResidentsTable();
  }
  closeModal('modal-resident');
}

// ═══════════════════════════════════════
// VIEW RESIDENT
// ═══════════════════════════════════════
let currentViewResidentId = null;
function legacyOpenViewResident(id) {
  currentViewResidentId = id;
  const r = RESIDENTS.find(x => x.id === id);
  if (!r) return;
  const rs = RESIDENT_STATUS[id];
  const age = calcAge(r.dob);
  const senior = age >= 60;
  const blotterHtml = rs?.blotter
    ? `<div style="grid-column:1/-1;background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.3);border-radius:var(--radius-sm);padding:10px 12px;font-size:12px;"><strong style="color:#FCA5A5;"> Blotter Record:</strong><div style="color:var(--text-muted);margin-top:4px;">${rs.blotterDetails.join('<br>')}</div></div>`
    : `<div style="grid-column:1/-1;background:var(--green-dim);border:1px solid var(--border-green);border-radius:var(--radius-sm);padding:8px 12px;font-size:12px;color:var(--green-500);"> Walang blotter — Good Standing</div>`;
  document.getElementById('view-resident-content').innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
      <div class="form-group"><div class="form-label">Resident ID</div><div style="font-family:var(--font-mono);color:var(--blue-400);">${r.id}</div></div>
      <div class="form-group"><div class="form-label">Status</div>
        <span class="badge ${r.status === 'Active' ? 'badge-green' : 'badge-red'}">${r.status}</span>
        ${senior ? '<span class="badge badge-senior" style="margin-left:5px;"> Senior Citizen</span>' : ''}
      </div>
      <div class="form-group"><div class="form-label">Full Name</div><div style="color:var(--text-primary);font-weight:600;">${r.name}</div></div>
      <div class="form-group"><div class="form-label">Date of Birth</div><div>${r.dob}</div></div>
      <div class="form-group"><div class="form-label">Edad</div><div style="font-size:18px;font-weight:800;color:${senior ? 'var(--senior-color)' : 'var(--text-primary)'};">${age} taong gulang</div></div>
      <div class="form-group"><div class="form-label">Kasarian</div><div>${r.gender}</div></div>
      <div class="form-group"><div class="form-label">Civil Status</div><div>${r.civil}</div></div>
      <div class="form-group"><div class="form-label">Purok</div><div>${r.purok}</div></div>
      <div class="form-group"><div class="form-label">Household</div><div>${r.household}</div></div>
      <div class="form-group"><div class="form-label">Contact</div><div>${r.contact}</div></div>
      <div class="form-group"><div class="form-label">Uri ng Paninirahan</div><div>${r.type}</div></div>
      ${blotterHtml}
    </div>`;
  openModal('modal-view-resident');
}

// ═══════════════════════════════════════
// CERTIFICATES
// ═══════════════════════════════════════
function printCert(code) {
  const req = CERT_REQUESTS.find(r => r.code === code);
  if (!req) return;

  document.getElementById('print-document-request-id').value = req.id || '';
  document.getElementById('print-certificate-type').value = req.type || '';
  document.getElementById('print-resident-name').value = req.name || '';
  document.getElementById('print-purpose').value = req.purpose || '';
  document.getElementById('print-amount-paid').value = certificateFeeText(req.type);
  const modal = document.getElementById('modal-print-release');
  (modal?.querySelectorAll('[data-certificate-detail] input') || []).forEach(input => { input.value = ''; });
  syncCertificateDetailFields(modal, req.type);

  openModal('modal-print-release');
  void refreshReleaseReadiness();
}

/** The open Print & Release request's checklist, as the server last reported it. */
let releaseReadiness = null;
let releaseReadinessVersion = 0;

/** Resident record fields the checklist can send staff to, by the server's detail key. */
const RELEASE_RESIDENT_FIELDS = {
  full_name: 'res-name', address: 'res-address', date_of_birth: 'res-dob', gender: 'res-gender',
  civil_status: 'res-civil', nationality: 'res-nationality', photo: 'res-photo', is_verified_indigent: 'res-verified-indigent'
};

/**
 * Ask the server what the selected request still needs before it can be issued: missing record details, staff
 * verifications and disqualifications, each with where authorized staff complete it. Only informs: issuing checks
 * every rule again, and nothing here verifies or fills in a detail.
 */
async function refreshReleaseReadiness() {
  const requestId = document.getElementById('print-document-request-id')?.value;
  const panel = document.getElementById('print-release-readiness');
  if (!requestId || !panel) return;
  const version = ++releaseReadinessVersion;
  releaseReadiness = null;
  panel.hidden = false;
  panel.dataset.state = 'loading';
  panel.innerHTML = `<p class="release-readiness-status" role="status">${escapeText(adminText('Checking what this certificate needs...'))}</p>`;
  setReleaseSubmitBlocked(false);
  try {
    const response = await fetch(`/staff/document-requests/${encodeURIComponent(requestId)}/certificate-readiness`, { credentials: 'same-origin', headers: { 'Accept': 'application/json' } });
    const readiness = await response.json().catch(() => null);
    if (version !== releaseReadinessVersion) return;
    if (!response.ok || !readiness || !Array.isArray(readiness.items)) throw new Error(readiness?.message || 'Unable to check this request.');
    renderReleaseReadiness(readiness);
  } catch (error) {
    if (version !== releaseReadinessVersion) return;
    panel.dataset.state = 'error';
    panel.innerHTML = `<p class="release-readiness-status">${escapeText(adminText('Could not check this request. Issue & Print still checks every requirement.'))}</p>`;
  }
}

function setReleaseSubmitBlocked(blocked) {
  const submit = document.getElementById('print-release-submit');
  if (!submit) return;
  submit.disabled = blocked;
  if (blocked) submit.setAttribute('aria-describedby', 'print-release-readiness-title');
  else submit.removeAttribute?.('aria-describedby');
}

function releaseReadinessAction(item) {
  if (item.action === 'resident' || item.action === 'indigency') {
    if (!hasStaffPermission('records.update')) return `<span class="release-readiness-note">${escapeText(adminText('Staff who may update Resident Records complete this.'))}</span>`;
    const label = item.action === 'indigency' ? 'Verify in Resident Records' : 'Complete missing information';
    return `<button type="button" class="btn btn-xs btn-primary release-readiness-action" data-readiness-field="${escapeText(item.field || '')}">${escapeText(adminText(label))}</button>`;
  }
  if (item.action === 'voters') {
    if (!hasStaffPermission('voters.update') && !hasStaffPermission('voters.create')) return `<span class="release-readiness-note">${escapeText(adminText('Staff who manage voters complete this.'))}</span>`;
    return `<a class="btn btn-xs release-readiness-action" href="/staff/voters" target="_blank" rel="noopener">${escapeText(adminText('Open Voters'))}</a>`;
  }
  return '';
}

function renderReleaseReadiness(readiness) {
  const panel = document.getElementById('print-release-readiness');
  if (!panel) return;
  releaseReadiness = readiness;
  // Redrawing removes the control that had focus (e.g. after returning from the resident form): keep focus in the
  // dialog, on Issue & Print once everything is complete, otherwise on the first remaining action.
  const focusWasLost = typeof document.activeElement === 'undefined' || !document.activeElement || document.activeElement === document.body || panel.contains?.(document.activeElement);
  const dialogOnTop = modalStack.at(-1)?.id === 'modal-print-release';
  if (readiness.ready) {
    panel.dataset.state = 'ready';
    panel.innerHTML = `<p class="release-readiness-status">${escapeText(adminText('Every required detail and verification is complete.'))}</p>`;
    setReleaseSubmitBlocked(false);
    if (focusWasLost && dialogOnTop) document.getElementById('print-release-submit')?.focus?.();
    return;
  }
  const kinds = { missing: 'Missing information', verification: 'Needs staff verification', blocked: 'Cannot be issued' };
  const items = readiness.items.map(item => {
    const text = item.kind === 'missing'
      ? `${escapeText(adminText('Missing from the resident record:'))} <strong>${escapeText(adminText(item.message))}</strong>`
      : escapeText(item.message);
    return `<li class="release-readiness-item" data-kind="${escapeText(item.kind)}"><span class="release-readiness-kind">${escapeText(adminText(kinds[item.kind] || kinds.blocked))}</span><span class="release-readiness-text">${text}</span>${releaseReadinessAction(item)}</li>`;
  }).join('');
  panel.dataset.state = 'blocked';
  panel.innerHTML = `<h3 class="release-readiness-title" id="print-release-readiness-title">${escapeText(adminText('Complete before issuing'))}</h3>
    <ul class="release-readiness-list">${items}</ul>
    <div class="release-readiness-footer"><span>${escapeText(adminText('Issue & Print stays off until everything above is complete. The preview remains available.'))}</span><button type="button" class="btn btn-xs" data-readiness-recheck>${escapeText(adminText('Check again'))}</button></div>`;
  panel.querySelectorAll('[data-readiness-field]').forEach(button => button.addEventListener('click', () => openResidentForCertificate(button.dataset.readinessField)));
  panel.querySelector('[data-readiness-recheck]')?.addEventListener('click', () => refreshReleaseReadiness());
  setReleaseSubmitBlocked(true);
  if (focusWasLost && dialogOnTop) panel.querySelector('button, a')?.focus?.();
}

/**
 * Open the request's resident in the Resident Records edit form on top of Print & Release, at the field to complete.
 * The record is loaded from the Resident Records list, so the form starts from the saved record (household
 * included); saving re-checks the request in the dialog underneath.
 */
async function openResidentForCertificate(field) {
  return openResidentRecordForm(releaseReadiness?.resident, field);
}

/** Open a resident ({ id, resident_number }) in the Resident Records edit form at a field, from any workspace screen. */
async function openResidentRecordForm(target, field) {
  if (!target) return;
  try {
    const query = new URLSearchParams({ search: target.resident_number, per_page: '15' });
    const response = await fetch(`/staff/residents?${query}`, { credentials: 'same-origin', headers: { 'Accept': 'application/json' } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.message || 'Unable to open the resident record.');
    const row = (payload.data || []).find(item => item.id === target.id);
    if (!row) throw new Error('The resident record could not be found.');
    const resident = residentFromApi(row);
    const index = RESIDENTS.findIndex(item => item.databaseId === resident.databaseId);
    if (index >= 0) RESIDENTS[index] = resident;
    else RESIDENTS.push(resident);
    fillResidentForm(resident);
    openModal('modal-resident');
    const control = document.getElementById(RELEASE_RESIDENT_FIELDS[field] || '');
    if (control) {
      control.scrollIntoView?.({ block: 'center' });
      control.focus?.();
    }
  } catch (error) {
    showToast(requestErrorMessage(error, 'Unable to open the resident record.'), 'red');
  }
}

function updateManualCertificateFee() {
  const type = document.getElementById('manual-certificate-type')?.value;
  const feeInput = document.getElementById('manual-certificate-fee');
  if (feeInput) feeInput.value = certificateFeeText(type);
  syncCertificateDetailFields(document.getElementById('manual-certificate-form'), type);
}

async function issueManualCertificate(event) {
  event.preventDefault();

  const submitButton = document.getElementById('manual-certificate-submit');
  const printWindow = window.open('about:blank', '_blank');

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.dataset.originalText = submitButton.innerHTML;
    submitButton.innerHTML = 'Issuing...';
  }

  try {
    const response = await fetch('/staff/issued-certificates', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        ...csrfRequestHeaders()
      },
      body: JSON.stringify({
        certificate_type: document.getElementById('manual-certificate-type')?.value,
        resident_id: Number(document.getElementById('manual-resident-id')?.value) || null,
        resident_name: document.getElementById('manual-resident-name')?.value.trim(),
        address: document.getElementById('manual-resident-address')?.value.trim() || null,
        purpose: document.getElementById('manual-certificate-purpose')?.value.trim() || null,
        ...certificateDetailPayload(document.getElementById('manual-certificate-form'))
      })
    });
    const data = await response.json();

    if (!response.ok) {
      const validationMessage = data?.errors
        ? Object.values(data.errors).flat()[0]
        : null;

      throw new Error(validationMessage || data?.message || 'Certificate issuance failed.');
    }

    closeModal('modal-cert-issue');
    document.getElementById('manual-certificate-form')?.reset();
    updateManualCertificateFee();
    await refreshIssuedCertificates();
    showToast(' Certificate issued successfully.', 'green');

    if (data.print_url) {
      if (printWindow) {
        printWindow.location.href = data.print_url;
      } else {
        window.location.href = data.print_url;
      }
    } else if (printWindow) {
      printWindow.close();
    }
  } catch (error) {
    if (printWindow) printWindow.close();
    showToast(error.message || 'Certificate issuance failed.', 'red');
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.innerHTML = submitButton.dataset.originalText || ' Issue & Print';
    }
  }
}

let issuedCertificatesPage = 1;
let issuedCertificatesSearchTimer = null;
let issuedCertificatesRequestVersion = 0;

function issuedCertificateFilters() {
  const value = id => document.getElementById(id)?.value?.trim() || '';
  return {
    search: value('issued-search'),
    certificate_type: value('issued-type-filter'),
    status: value('issued-status-filter'),
    source: value('issued-source-filter'),
    date_from: value('issued-date-from'),
    date_to: value('issued-date-to'),
  };
}

function filterIssuedCertificates() {
  clearTimeout(issuedCertificatesSearchTimer);
  issuedCertificatesSearchTimer = setTimeout(() => refreshIssuedCertificates(1), 250);
}

/**
 * Error text for a failed list or panel load. A network failure surfaces in the browser as a bare
 * "Failed to fetch" TypeError, which means nothing to staff; server messages (validation, permission) are kept.
 */
function requestErrorMessage(error, fallback = 'The records could not be loaded. Please try again.') {
  if (error instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(String(error?.message || ''))) {
    return adminText('Could not reach the server. Check your connection, then try again.');
  }
  return adminText(error?.message || fallback);
}

/** After a failed load, show "—" instead of a 0 the server never reported (counts already loaded are kept). */
function markStatsUnavailable(ids) {
  ids.forEach(id => {
    const element = document.getElementById(id);
    if (element && (element.textContent.trim() === '0' || element.textContent.trim() === '')) {
      element.textContent = '—';
      element.setAttribute?.('aria-label', adminText('Not available'));
    }
  });
}

/** A list error message with a Retry button that re-runs the given loader call (a trusted, fixed string). */
function listErrorMarkup(error, retryCall, fallback) {
  return `<span>${escapeText(requestErrorMessage(error, fallback))}</span> <button type="button" class="btn btn-sm list-retry" onclick="${retryCall}">${escapeText(adminText('Try again'))}</button>`;
}

/*
 * Shared list rendering for the workspace modules (records, voters, certificates, incidents, audit, users).
 * Each helper escapes the text it receives, so callers pass raw values and never pre-built HTML, and badge
 * tones come from a fixed list. Loading and empty messages are announced politely; load errors use an alert.
 */
const WORKSPACE_BADGE_TONES = ['green', 'red', 'amber', 'blue', 'purple', 'gray', 'senior'];

/** A status badge. Unknown tones fall back to gray. */
function workspaceBadge(label, tone = 'gray') {
  const safeTone = WORKSPACE_BADGE_TONES.includes(tone) ? tone : 'gray';
  return `<span class="badge badge-${safeTone}">${escapeText(label)}</span>`;
}

/** A loading or empty message for a list that is not a table. */
function workspaceState(message, state = 'empty') {
  const kind = state === 'loading' ? 'loading' : 'empty';
  const busy = kind === 'loading' ? ' aria-busy="true"' : '';
  return `<div class="resident-table-message workspace-state" data-state="${kind}"><span role="status"${busy}>${escapeText(adminText(message))}</span></div>`;
}

/** The same message as a full-width table row. */
function workspaceStateRow(colspan, message, state = 'empty') {
  const kind = state === 'loading' ? 'loading' : 'empty';
  const busy = kind === 'loading' ? ' aria-busy="true"' : '';
  return `<tr class="workspace-state-row"><td colspan="${Math.max(1, Number(colspan) || 1)}" class="resident-table-message workspace-state" data-state="${kind}"><span role="status"${busy}>${escapeText(adminText(message))}</span></td></tr>`;
}

/** A load error with a Try again button (retryCall is a trusted, fixed loader call, as in listErrorMarkup). */
function workspaceErrorRow(colspan, error, retryCall, fallback) {
  return `<tr class="workspace-state-row"><td colspan="${Math.max(1, Number(colspan) || 1)}" class="resident-table-message resident-table-error workspace-state" data-state="error"><span role="alert">${listErrorMarkup(error, retryCall, fallback)}</span></td></tr>`;
}

/** workspaceErrorRow for a list that is not a table. */
function workspaceError(error, retryCall, fallback) {
  return `<div class="resident-table-message resident-table-error workspace-state" data-state="error"><span role="alert">${listErrorMarkup(error, retryCall, fallback)}</span></div>`;
}

/** Document request status badge; the same labels and tones as the x-staff.request-status Blade component. */
function documentRequestStatusBadge(status) {
  const [label, tone] = ({
    pending: ['Pending', 'amber'],
    processing: ['Processing', 'blue'],
    approved: ['Approved', 'green'],
    ready_for_release: ['Ready for release', 'green'],
    released: ['Released', 'gray'],
    rejected: ['Rejected', 'red'],
  })[status] || [String(status || '').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase()), 'gray'];
  return workspaceBadge(label, tone).replace('<span ', `<span data-request-status="${escapeText(status)}" `);
}

/** Number of header cells in a list's table, so state rows always span the visible columns. */
function workspaceColumnCount(tbody, fallback) {
  return tbody?.closest?.('table')?.querySelectorAll?.('thead th')?.length || fallback;
}

async function refreshIssuedCertificates(page = issuedCertificatesPage, { background = false } = {}) {
  const liveContext = background ? { app: document.getElementById('app'), url: window.location.href } : null;
  if (!hasStaffPermission('documents.view')) return;
  const tbody = document.getElementById('issued-certificates-tbody');
  if (!tbody) return;
  const version = ++issuedCertificatesRequestVersion;
  const query = new URLSearchParams({ page: String(page), per_page: '10' });
  Object.entries(issuedCertificateFilters()).forEach(([key, value]) => { if (value) query.set(key, value); });

  try {
    const response = await fetch(`/staff/issued-certificates?${query}`, {
      signal: background ? window.SiteLiveUpdates?.signal : undefined, headers: { 'Accept': 'application/json' }
    });
    handleWorkspaceLiveAccess(response, background, liveContext);
    const payload = await response.json().catch(() => ({}));
    if (version !== issuedCertificatesRequestVersion) return;

    if (!response.ok) {
      throw new Error(payload?.errors ? Object.values(payload.errors).flat()[0] : 'Unable to load issued certificates.');
    }

    if (!acceptWorkspaceSnapshot('issued', payload, background, liveContext)) return;
    issuedCertificatesPage = Number(payload.current_page) || 1;
    renderIssuedCertificates(payload.data, payload);
  } catch (error) {
    if (background) return;
    if (version !== issuedCertificatesRequestVersion) return;
    tbody.innerHTML = workspaceErrorRow(8, error, 'refreshIssuedCertificates()', 'Unable to load issued certificates.');
  }
}

/**
 * Render the shared list pager: a "Showing a–b of N items" summary and Previous/Next buttons that call
 * the named global page loader. Empty lists render nothing; single-page lists keep only the summary.
 */
function renderPager(containerId, { page = 1, lastPage = 1, total = 0, perPage = 15, noun = ['record', 'records'], loader }) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const count = Number(total) || 0;
  const last = Math.max(1, Number(lastPage) || 1);
  const current = Math.min(Math.max(1, Number(page) || 1), last);
  container.setAttribute?.('role', 'navigation');
  container.setAttribute?.('aria-label', 'Pagination');
  if (count === 0) {
    container.innerHTML = '';
    return;
  }
  const from = (current - 1) * perPage + 1;
  const to = Math.min(current * perPage, count);
  const summary = `<span class="resident-page-summary">Showing ${from.toLocaleString()}–${to.toLocaleString()} of ${count.toLocaleString()} <span>${count === 1 ? noun[0] : noun[1]}</span></span>`;
  if (last <= 1) {
    container.innerHTML = summary;
    return;
  }
  container.innerHTML = `${summary}
    <span class="list-pager-controls">
      <button class="btn btn-xs" type="button" ${current <= 1 ? 'disabled' : ''} onclick="${loader}(${current - 1})">Previous</button>
      <span class="list-pager-status" aria-live="polite">Page ${current} of ${last}</span>
      <button class="btn btn-xs" type="button" ${current >= last ? 'disabled' : ''} onclick="${loader}(${current + 1})">Next</button>
    </span>`;
}

function renderIssuedCertificatesPagination(meta) {
  renderPager('issued-certificates-pagination', { page: meta?.current_page, lastPage: meta?.last_page, total: meta?.total, perPage: Number(meta?.per_page) || 10, noun: ['certificate', 'certificates'], loader: 'refreshIssuedCertificates' });
}

function renderIssuedCertificates(certificates, meta = null) {
  const tbody = document.getElementById('issued-certificates-tbody');
  if (!tbody) return;

  tbody.innerHTML = '';
  renderIssuedCertificatesPagination(meta ?? { total: Array.isArray(certificates) ? certificates.length : 0, current_page: 1, last_page: 1 });

  if (!Array.isArray(certificates) || certificates.length === 0) {
    const filtered = Object.values(issuedCertificateFilters()).some(Boolean);
    tbody.innerHTML = workspaceStateRow(8, filtered ? 'No issued certificates match these filters.' : 'No certificates have been issued yet.');
    return;
  }

  certificates.forEach(certificate => {
    const issuedAt = certificate.issued_at ? new Date(certificate.issued_at) : null;
    const issuedDate = issuedAt ? issuedAt.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
    const issuedTime = issuedAt ? issuedAt.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : '';
    const fee = Number(certificate.amount_paid) > 0
      ? `PHP ${Number(certificate.amount_paid).toFixed(2)}`
      : 'Free';
    const online = String(certificate.source || 'onsite').toLowerCase() === 'online';
    const revoked = Boolean(certificate.revoked_at);
    const row = document.createElement('tr');

    row.innerHTML = `
      <td><span class="workspace-reference" data-no-admin-translate>${escapeText(certificate.certificate_number)}</span></td>
      <td><strong class="workspace-primary-text" data-no-admin-translate>${escapeText(certificate.resident_name)}</strong></td>
      <td>${escapeText(certificate.certificate_type)}${revoked ? ` ${workspaceBadge('Revoked', 'red')}` : (certificate.status === 'expired' ? ` ${workspaceBadge('Expired', 'gray')}` : '')}</td>
      <td>${workspaceBadge(online ? 'Online' : 'Walk-in', online ? 'purple' : 'gray')}</td>
      <td>${escapeText(fee)}</td>
      <td class="issued-date">${escapeText(issuedDate)}<small>${escapeText(issuedTime)}</small></td>
      <td>${certificate.issued_by ? `<span data-no-admin-translate>${escapeText(certificate.issued_by)}</span>` : escapeText('Barangay Staff')}</td>
      <td><div class="resident-actions">${revoked ? '' : '<button type="button" data-action-permission="documents.print" class="btn btn-xs issued-reprint">Reprint</button>'}<button type="button" class="btn btn-xs issued-verify">Verify</button>${revoked ? '' : '<button type="button" data-action-permission="documents.revoke" class="btn btn-xs issued-revoke">Revoke</button>'}</div></td>`;

    row.querySelector('.issued-reprint')?.addEventListener('click', () => {
      window.open(certificate.print_url, '_blank');
    });
    row.querySelector('.issued-verify')?.addEventListener('click', () => {
      window.open(certificate.verification_url, '_blank');
    });
    row.querySelector('.issued-revoke')?.addEventListener('click', () => openRevokeCertificate(certificate));
    applyStaffActionVisibility(row);
    tbody.appendChild(row);
  });
}

let revokeCertificateTarget = null;

/** Opens the reason step for revoking an issued certificate (documents.revoke). */
function openRevokeCertificate(certificate) {
  revokeCertificateTarget = certificate;
  const number = document.getElementById('revoke-certificate-number');
  if (number) number.textContent = certificate.certificate_number || '';
  const reason = document.getElementById('revoke-certificate-reason');
  if (reason) reason.value = '';
  const error = document.getElementById('revoke-certificate-reason-error');
  if (error) { error.hidden = true; error.textContent = ''; }
  openModal('modal-revoke-certificate');
}

/**
 * Revokes the chosen certificate after a reason of at least 10 characters and the active Barangay Captain or Super
 * Admin password. The certificate stays on record; the history list then marks it Revoked.
 */
async function submitRevokeCertificate(event) {
  event?.preventDefault?.();
  const certificate = revokeCertificateTarget;
  if (!certificate) return;
  const reasonInput = document.getElementById('revoke-certificate-reason');
  const error = document.getElementById('revoke-certificate-reason-error');
  const reason = String(reasonInput?.value || '').trim();
  if (reason.length < 10) {
    if (error) { error.textContent = adminText('Give the reason in at least 10 characters.'); error.hidden = false; }
    reasonInput?.focus?.();
    return;
  }
  if (error) { error.hidden = true; error.textContent = ''; }

  const supervisorPassword = await confirmDestructiveAction(`Revoke ${certificate.certificate_number}? This cannot be undone.`, { title: 'Revoke certificate', confirmLabel: 'Confirm revoke', danger: true });
  if (!supervisorPassword) return;

  try {
    const response = await fetch(`/staff/issued-certificates/${encodeURIComponent(certificate.id)}/revoke`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', ...csrfRequestHeaders() },
      body: JSON.stringify({ reason, super_admin_password: supervisorPassword }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload?.errors ? Object.values(payload.errors).flat()[0] : (payload?.message || 'Unable to revoke the certificate.'));
    }
    revokeCertificateTarget = null;
    closeModal('modal-revoke-certificate');
    showToast(payload.message || 'Certificate revoked.', 'green');
    await refreshIssuedCertificates();
  } catch (requestError) {
    showToast(requestError.message || 'Unable to revoke the certificate.', 'red');
  }
}

function legacyRenderAuditLog() {
  const container = document.getElementById('audit-log-list');
  if (!container) return;
  container.innerHTML = '';
  AUDIT_LOGS.forEach(log => {
    const div = document.createElement('div');
    div.className = 'log-item';
    div.innerHTML = `<div class="log-icon-box">${escapeText(log.icon)}</div><div style="flex:1;"><div class="log-action">${escapeText(log.action)}</div><div class="log-detail">${escapeText(log.detail)}</div><div class="log-time"> ${escapeText(log.time)}</div></div>`;
    container.appendChild(div);
  });
}

// ═══════════════════════════════════════
// USER MANAGEMENT
// ═══════════════════════════════════════
function legacyRenderUsers() {
  const tbody = document.getElementById('users-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';
  USERS.forEach(u => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span style="font-family:var(--font-mono);font-size:10.5px;color:var(--blue-400);">${u.id}</span></td>
      <td><strong style="color:var(--text-primary);">${u.name}</strong></td>
      <td>${u.role}</td>
      <td>${u.access}</td>
      <td>${u.face ? '<span class="badge badge-green"> Enrolled</span>' : '<span class="badge badge-gray">Not Enrolled</span>'}</td>
      <td><span class="badge ${u.status === 'Active' ? 'badge-green' : 'badge-red'}">${u.status}</span></td>
      <td style="font-size:11px;">${u.last}</td>
      <td><button class="btn btn-xs btn-primary" onclick="showToast('Managing user ${u.name}', '')">Manage</button></td>`;
    tbody.appendChild(tr);
  });
}

// ═══════════════════════════════════════
// MODALS
// ═══════════════════════════════════════
/** Open dialogs in the order they were opened, each with the control that opened it. */
const modalStack = [];

/** The dialog the user is looking at: the most recently opened one that is still shown. */
function topOpenModal() {
  for (let index = modalStack.length - 1; index >= 0; index--) {
    const element = document.getElementById(modalStack[index].id);
    if (element?.classList.contains('show')) return element;
  }

  return [...document.querySelectorAll('.modal-overlay.show')].pop() ?? null;
}

function openModal(id) {
  const element = document.getElementById(id);
  if (!element) return;
  const existing = modalStack.findIndex(entry => entry.id === id);
  if (existing >= 0) modalStack.splice(existing, 1);
  const active = document.activeElement;
  // A handler may disable its button before opening a confirmation, which drops focus to <body>: fall back to that button.
  modalStack.push({ id, trigger: active && active !== document.body ? active : lastFocusedControl });
  window.PasswordVisibility?.hide(element);
  element.classList.add('show');
  syncModalLayers();
  // A dialog that already declares its own role (e.g. the confirmation alertdialog) must not be wrapped in a second one.
  if (!element.querySelector('[role="dialog"], [role="alertdialog"]')) {
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', 'true');
    const title = element.querySelector('.modal-title');
    if (title) { if (!title.id) title.id = id + '-title'; element.setAttribute('aria-labelledby', title.id); }
  }
  // Start on the first usable field; only fall back to buttons (the X comes first in the markup) when there is none.
  const usable = control => !control.disabled && control.tabIndex >= 0 && control.getClientRects?.().length;
  const firstField = [...(element.querySelectorAll?.('input:not([type="hidden"]), select, textarea') ?? [])].find(usable);
  (firstField || element.querySelector('button, [tabindex="0"]'))?.focus();
}

/**
 * Keep the open dialogs layered in the order they were opened, not in source order: the newest dialog sits on top,
 * every dialog below it and the page behind them are inert (no clicks, no Tab focus), and the page does not scroll.
 */
const MODAL_BASE_LAYER = 800;
let lastFocusedControl = null;
document.addEventListener('focusin', event => { lastFocusedControl = event.target; }, true);
function syncModalLayers() {
  const open = modalStack.map(entry => document.getElementById(entry.id)).filter(element => element && (element.classList?.contains?.('show') ?? true));
  open.forEach((element, index) => {
    if (element.style) element.style.zIndex = String(MODAL_BASE_LAYER + index + 1);
    element.inert = index !== open.length - 1;
  });
  const app = document.getElementById('app');
  if (app) app.inert = open.length > 0;
  document.body?.classList?.toggle('modal-open', open.length > 0);
}

let confirmActionResolver = null;

/**
 * Ask for confirmation in the workspace modal instead of the browser dialog.
 * Resolves true for ordinary confirmations, or the entered supervisor password when requested.
 * Closing the modal resolves false.
 */
function confirmAction(message, { title = 'Please confirm', confirmLabel = 'Confirm', danger = false, requireSupervisorPassword = false } = {}) {
  const modal = document.getElementById('modal-confirm-action');
  const button = document.getElementById('confirm-action-button');
  if (!modal || !button) return Promise.resolve(false);
  const passwordGroup = document.getElementById('confirm-action-password-group');
  const passwordInput = document.getElementById('confirm-action-super-admin-password');
  const usernameInput = document.getElementById('confirm-action-username');
  const passwordError = document.getElementById('confirm-action-password-error');
  settleConfirmAction(false);
  if (passwordGroup) passwordGroup.hidden = !requireSupervisorPassword;
  if (passwordInput) passwordInput.value = '';
  if (usernameInput) usernameInput.value = '';
  if (passwordError) { passwordError.hidden = true; passwordError.textContent = ''; }
  document.getElementById('confirm-action-title').textContent = adminText(title);
  document.getElementById('confirm-action-message').textContent = adminText(message);
  button.textContent = adminText(confirmLabel);
  button.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  return new Promise(resolve => {
    confirmActionResolver = resolve;
    button.onclick = () => {
      if (requireSupervisorPassword && !passwordInput?.value) {
        if (passwordError) {
          passwordError.textContent = adminText('Enter the password of the active Barangay Captain or Super Admin to continue.');
          passwordError.hidden = false;
        }
        passwordInput?.focus();
        return;
      }
      settleConfirmAction(requireSupervisorPassword ? passwordInput.value : true);
      closeModal('modal-confirm-action');
    };
    openModal('modal-confirm-action');
    if (requireSupervisorPassword) passwordInput?.focus();
    else if (danger) document.getElementById('confirm-action-cancel')?.focus?.();
    else button.focus?.();
  });
}

function confirmDestructiveAction(message, options = {}) {
  return confirmAction(message, { ...options, requireSupervisorPassword: true });
}

function settleConfirmAction(confirmed) {
  const resolve = confirmActionResolver;
  confirmActionResolver = null;
  resolve?.(confirmed);
}

function closeModal(id) { if (id === 'modal-confirm-action') { settleConfirmAction(false); const passwordInput = document.getElementById('confirm-action-super-admin-password'); if (passwordInput) passwordInput.value = ''; const usernameInput = document.getElementById('confirm-action-username'); if (usernameInput) usernameInput.value = ''; const passwordError = document.getElementById('confirm-action-password-error'); if (passwordError) { passwordError.hidden = true; passwordError.textContent = ''; } } if (id === 'modal-view-resident') document.getElementById('resident-activation-result')?.replaceChildren(); if (id === 'modal-resident' || id === 'modal-incident') dashboardActionOrigin = false; const el = document.getElementById(id);
  if (el) {
    window.PasswordVisibility?.hide(el);
    el.classList.remove('show');
    if (el.style) el.style.zIndex = '';
    el.inert = false;
  }
  const index = modalStack.findLastIndex(entry => entry.id === id);
  const closed = index >= 0 ? modalStack.splice(index, 1)[0] : null;
  // Re-enable the dialog underneath before returning focus to the control that opened this one.
  syncModalLayers();
  restoreModalFocus(closed?.trigger);
}

/**
 * Return focus to the control that opened a dialog. Handlers that disable their button while awaiting a
 * confirmation re-enable it a tick later, so a disabled opener is retried once before falling back to the
 * dialog that is now on top.
 */
function restoreModalFocus(trigger, retried = false) {
  if (trigger && trigger.isConnected !== false && !trigger.disabled) {
    trigger.focus?.();
    return;
  }
  if (trigger?.disabled && !retried) {
    setTimeout(() => restoreModalFocus(trigger, true), 0);
    return;
  }
  // A list that re-rendered while the dialog was open replaced the opener: focus its replacement (same id or action).
  if (trigger && trigger.isConnected === false) {
    const action = trigger.getAttribute?.('onclick');
    const replacement = (trigger.id && document.getElementById(trigger.id))
      || (action && [...document.querySelectorAll('[onclick]')].find(element => element.getAttribute('onclick') === action));
    if (replacement && !topOpenModal()) { replacement.focus?.(); return; }
  }
  topOpenModal()?.querySelector('button:not([disabled]), input, select, textarea, [tabindex="0"]')?.focus?.();
}
document.addEventListener('click', function(e) { if (e.target.classList.contains('modal-overlay')) closeModal(e.target.id); });

// ═══════════════════════════════════════
// TOAST
// ═══════════════════════════════════════
function showToast(msg, type) {
  const wrap = document.getElementById('toast-wrap');
  if (!wrap) return;
  if (type === 'red' && window.FormFeedback?.handledOnFields(msg)) return;
  const toastKey = `${type || ''}:${msg}`;
  const duplicate = [...wrap.querySelectorAll('.toast')].find(toast => toast.dataset.toastKey === toastKey);
  if (duplicate) return;

  const visibleToasts = wrap.querySelectorAll('.toast');
  if (visibleToasts.length >= 2) {
    visibleToasts[0].remove();
  }

  const toast = document.createElement('div');
  toast.className = 'toast' + (type ? ' ' + type : '');
  toast.dataset.toastKey = toastKey;
  toast.innerHTML = `${type === 'green' || type === 'red' ? '' : '<span style="font-size:15px;" aria-hidden="true">ℹ</span>'}<span>${escapeText(msg)}</span>`;
  wrap.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(20px)';
    toast.style.transition = 'all 0.3s';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// ═══════════════════════════════════════
// LOADING BAR
// ═══════════════════════════════════════
function showLoadingBar() {
  const bar = document.getElementById('loading-bar');
  if (!bar) return;
  bar.style.width = '0%';
  requestAnimationFrame(() => {
    bar.style.transition = 'width 0.3s ease';
    bar.style.width = '70%';
    setTimeout(() => {
      bar.style.width = '100%';
      setTimeout(() => { bar.style.width = '0%'; bar.style.transition = 'none'; }, 300);
    }, 400);
  });
}

// ═══════════════════════════════════════
// TOGGLES
// ═══════════════════════════════════════
document.addEventListener('click', function(e) {
  const toggle = e.target.closest('.toggle');
  if (toggle) toggle.classList.toggle('on');
});

// ═══════════════════════════════════════
// GENERATE REPORT / SETTINGS
// ═══════════════════════════════════════
function generateReport() { window.location.href = '/staff/residents-export'; closeModal('modal-report'); }


// ═══════════════════════════════════════
// REQUEST RECORDS
// ═══════════════════════════════════════
let rrCurrentFilter = '';
let rrCurrentStatusFilter = '';
let rrCurrentPage = 1;
let rrLastPage = 1;
let rrSearchTimer = null;
let requestRecordResidents = [];

function legacyRenderRequestRecords(nameFilter = '', statusFilter = '') {
  const container = document.getElementById('rr-resident-list');
  if (!container) return;
  container.innerHTML = '';
  const allRequests = [...REQUEST_RECORDS, ...CERT_REQUESTS];
  const total = allRequests.length;
  const completed = allRequests.filter(r => r.status === 'Completed').length;
  const blocked = REQUEST_RECORDS.filter(r => !r.eligible || r.status === 'Blocked').length;
  const blotteredFromStatus = new Set(Object.entries(RESIDENT_STATUS).filter(([,s]) => s.blotter).map(([id]) => id));
  const blotteredFromIncidents = new Set(
    (typeof INCIDENTS !== 'undefined' ? INCIDENTS : []).map(inc => {
      if (!inc.complainee) return null;
      const res = RESIDENTS.find(r => r.name.trim().toLowerCase() === inc.complainee.trim().toLowerCase());
      return res ? res.id : null;
    }).filter(Boolean)
  );
  const blotteredResidents = new Set([...blotteredFromStatus, ...blotteredFromIncidents]).size;
  const setEl = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setEl('rr-total', total); setEl('rr-completed', completed); setEl('rr-blocked', blocked); setEl('rr-blotter', blotteredResidents);

  const groups = RESIDENTS.map(resident => {
    const nameLower = resident.name.trim().toLowerCase();
    // Merge REQUEST_RECORDS (by residentId) + CERT_REQUESTS (by name)
    const fromRR = REQUEST_RECORDS.filter(r => r.residentId === resident.id);
    const fromCR = CERT_REQUESTS.filter(cr =>
      cr.name && cr.name.trim().toLowerCase() === nameLower &&
      !fromRR.some(r => r.code === cr.code)
    ).map(cr => ({
      code: cr.code, type: cr.type, date: cr.requested || '—',
      via: cr.via || 'Online', status: cr.status || 'Processing',
      residentId: resident.id, eligible: true
    }));
    const requests = [...fromRR, ...fromCR];
    const rs = RESIDENT_STATUS[resident.id];
    // Check blotter flag AND incident reports (ine-reklamo)
    const incidentBlotter = INCIDENTS.filter(inc =>
      inc.complainee && inc.complainee.trim().toLowerCase() === nameLower
    );
    const hasAnyBlotter = rs?.blotter || incidentBlotter.length > 0;
    const eligStatus = hasAnyBlotter ? 'Blotter' : 'Eligible';
    return { resident, requests, rs, eligStatus, incidentBlotter };
  });

  const filtered = groups.filter(g => {
    const matchName = !nameFilter || g.resident.name.toLowerCase().includes(nameFilter.toLowerCase()) || g.resident.id.toLowerCase().includes(nameFilter.toLowerCase());
    const matchStatus = !statusFilter || g.eligStatus === statusFilter || (statusFilter === 'Ineligible' && g.requests.some(r => !r.eligible));
    return matchName && matchStatus;
  });

  if (filtered.length === 0) {
    container.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:40px 0;">Walang nahanap na residente.</div>';
    return;
  }

  filtered.forEach(({ resident, requests, rs, eligStatus, incidentBlotter }) => {
    const hasBlotter = rs?.blotter || incidentBlotter.length > 0;
    const hasIneligible = requests.some(r => !r.eligible || r.status === 'Blocked');
    const statusBadge = hasBlotter
      ? '<span class="badge badge-red"> May Blotter</span>'
      : hasIneligible ? '<span class="badge badge-amber"> May Blocked</span>'
      : '<span class="badge badge-green"> Good Standing</span>';
    const age = calcAge(resident.dob);
    const senior = age >= 60;
    const card = document.createElement('div');
    card.className = 'card rr-resident-card';
    card.style.marginBottom = '0';
    const requestRows = requests.length === 0
      ? '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:12px 0;">Wala pang request records.</td></tr>'
      : requests.map(req => {
          const sc = req.status === 'Completed' ? 'badge-green' : req.status === 'Ready to Print' ? 'badge-blue' : req.status === 'Blocked' ? 'badge-red' : 'badge-amber';
          const eligBadge = req.eligible ? '<span class="badge badge-green" style="font-size:10px;"> Eligible</span>' : '<span class="badge badge-red" style="font-size:10px;"> Ineligible</span>';
          const nextStatus = req.status === 'Processing' ? 'Ready to Print' : req.status === 'Ready to Print' ? 'Completed' : '';
          const proceedBtn = nextStatus ? `<button class="btn btn-xs btn-green" style="margin-left:6px;" onclick="event.stopPropagation();advanceRequestRecord('${req.code}','${nextStatus}')">Proceed</button>` : '';
          return `<tr>
            <td><span style="font-family:var(--font-mono);font-size:10.5px;color:var(--green-500);">${req.code}</span></td>
            <td style="font-size:12px;">${req.type}</td>
            <td style="font-size:11px;color:var(--text-muted);">${req.date}</td>
            <td><span class="badge ${req.via === 'Online' ? 'badge-purple' : 'badge-gray'}" style="font-size:10px;">${req.via}</span></td>
            <td><span class="badge ${sc}" style="font-size:10px;">${req.status}</span></td>
            <td>${eligBadge}${proceedBtn}</td>
          </tr>`;
        }).join('');
    card.innerHTML = `
      <div class="rr-resident-header" onclick="toggleRRCard(this)">
        <div style="display:flex;align-items:center;gap:10px;">
          <div class="rr-avatar" style="background:${hasBlotter ? 'rgba(239,68,68,0.18)' : 'var(--green-dim)'};color:${hasBlotter ? '#FCA5A5' : 'var(--green-500)'};">${resident.name.charAt(0)}</div>
          <div>
            <div style="font-weight:700;color:var(--text-primary);font-size:13.5px;">${resident.name}
              ${senior ? '<span class="badge badge-senior" style="font-size:9px;margin-left:5px;"> Senior</span>' : ''}
            </div>
            <div style="font-size:11px;color:var(--text-muted);">${resident.id} &nbsp;•&nbsp; ${resident.purok} &nbsp;•&nbsp; ${age} yrs old</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          ${statusBadge}
          <span class="badge badge-gray" style="font-size:10px;">${requests.length} req</span>
          <button class="btn btn-xs btn-primary" onclick="event.stopPropagation();openEligibilityForResident('${resident.id}')"> Check</button>
          <span class="rr-chevron" style="color:var(--text-muted);font-size:12px;">▼</span>
        </div>
      </div>
      ${rs?.blotter ? `<div style="background:rgba(239,68,68,0.07);border-left:3px solid #EF4444;padding:8px 12px;font-size:11.5px;color:#FCA5A5;"> <strong>Blotter:</strong> ${rs.blotterDetails.join('; ')}</div>` : ''}
      ${incidentBlotter.length > 0 ? `<div style="background:rgba(239,68,68,0.07);border-left:3px solid #EF4444;padding:8px 12px;font-size:11.5px;color:#FCA5A5;"> <strong>Incident Reports (Ine-reklamo):</strong> ${incidentBlotter.map(i => `${i.type} — ${i.date} (${i.id})`).join('; ')}</div>` : ''}
      <div class="rr-requests-panel" style="display:none;">
        <div style="overflow-x:auto;"><table class="tbl" style="margin-top:4px;"><thead><tr><th>Code</th><th>Dokumento</th><th>Petsa</th><th>Channel</th><th>Status</th><th>Eligibility</th></tr></thead><tbody>${requestRows}</tbody></table></div>
      </div>`;
    container.appendChild(card);
  });
}

/** Show or hide a resident's request history; the toggle button reports its state to assistive technology. */
function toggleRRCard(toggle) {
  const panel = document.getElementById(toggle.getAttribute('aria-controls'));
  if (!panel) return;
  const open = toggle.getAttribute('aria-expanded') !== 'true';
  toggle.setAttribute('aria-expanded', String(open));
  panel.hidden = !open;
}

function advanceRequestRecord(code, nextStatus) {
  const req = REQUEST_RECORDS.find(r => r.code === code);
  if (!req) return;
  req.status = nextStatus;
  const boardReq = CERT_REQUESTS.find(r => r.code === code);
  if (boardReq) boardReq.status = nextStatus;
  addLiveAuditEntry('', 'cert', 'Request Proceeded', `${code} - ${nextStatus}`, currentUserName || 'Staff');
  showToast(`${code} proceeded to ${nextStatus}.`, 'green');
  renderRequestRecords(rrCurrentFilter, rrCurrentStatusFilter);
  renderCertKanban();
}

function legacyFilterRequestRecords() {
  rrCurrentFilter = document.getElementById('rr-search')?.value || '';
  renderRequestRecords(rrCurrentFilter, rrCurrentStatusFilter);
}

function legacyFilterRRStatus(status, el) {
  document.querySelectorAll('.rr-filter-btn').forEach(b => b.classList.remove('active'));
  if (el) el.classList.add('active');
  rrCurrentStatusFilter = status;
  renderRequestRecords(rrCurrentFilter, status);
}

// ═══════════════════════════════════════
// ELIGIBILITY CHECKER
// ═══════════════════════════════════════
let currentEligResidentId = null;

function elig_onResidentChange() {
  document.getElementById('elig-result').style.display = 'none';
  document.getElementById('elig-proceed-btn').style.display = 'none';
  ['elig-resident-select', 'elig-doc-select'].forEach(id => {
    const field = document.getElementById(id);
    if (field) window.FormFeedback?.clearInvalid(field);
  });
}

/** Residents found by the checker's search box, or null while the default list is shown. */
let eligibilitySearchResults = null;
let eligibilitySearchTimer = null;
let eligibilitySearchVersion = 0;

/**
 * Rebuild the checker's resident list. Without an explicit preselection the current choice is kept,
 * because the list is rebuilt whenever resident data reloads, including while the checker is open.
 */
function populateEligResidentDropdown(preselect) {
  const sel = document.getElementById('elig-resident-select');
  if (!sel) return;
  const keep = preselect ?? sel.value;
  sel.innerHTML = '<option value="">— Pumili ng Residente —</option>';
  const availableResidents = eligibilitySearchResults ?? (manualResidentsById.size > 0
    ? [...manualResidentsById.values()].map(residentFromApi)
    : RESIDENTS);
  availableResidents.forEach(r => {
    const opt = document.createElement('option');
    opt.value = r.id;
    const age = calcAge(r.dob);
    opt.textContent = `${r.name} (${r.id}) — ${age} yrs${age >= 60 ? ' ' : ''}`;
    if (keep && r.id === keep) opt.selected = true;
    sel.appendChild(opt);
  });
}

/** Search all residents by name or resident ID, so the checker is not limited to the first 100 listed. */
function searchEligibilityResidents() {
  clearTimeout(eligibilitySearchTimer);
  eligibilitySearchTimer = setTimeout(async () => {
    const term = document.getElementById('elig-resident-search')?.value.trim() ?? '';
    const version = ++eligibilitySearchVersion;
    if (term === '') {
      eligibilitySearchResults = null;
      populateEligResidentDropdown();
      return;
    }
    try {
      const response = await fetch(`/staff/case-residents?${new URLSearchParams({ search: term, per_page: '100' })}`, { credentials: 'same-origin', headers: { 'Accept': 'application/json' } });
      const payload = await response.json();
      if (version !== eligibilitySearchVersion) return;
      if (!response.ok) throw new Error(payload?.message || 'Unable to search residents.');
      eligibilitySearchResults = (payload.data || []).map(residentFromApi);
      populateEligResidentDropdown();
    } catch (error) {
      if (version === eligibilitySearchVersion) showToast(error.message || 'Unable to search residents.', 'red');
    }
  }, 250);
}

function openEligibilityForResident(residentId) {
  closeModal('modal-view-resident');
  closeModal('modal-rr-detail');
  const search = document.getElementById('elig-resident-search');
  if (search) search.value = '';
  eligibilitySearchResults = null;
  populateEligResidentDropdown(residentId);
  document.getElementById('elig-result').style.display = 'none';
  document.getElementById('elig-proceed-btn').style.display = 'none';
  openModal('modal-eligibility-check');
}

function findEligibilityResident(residentNumber) {
  const searched = eligibilitySearchResults?.find(item => item.id === residentNumber);
  if (searched?.databaseId) return searched;
  const resident = RESIDENTS.find(item => item.id === residentNumber);
  if (resident?.databaseId) return resident;

  for (const record of manualResidentsById.values()) {
    if (String(record.resident_number) === String(residentNumber)) return residentFromApi(record);
  }

  return resident ?? null;
}

function legacyRunEligibilityCheck() {
  const residentId = document.getElementById('elig-resident-select').value;
  const certId = document.getElementById('elig-doc-select').value;
  if (!residentId || !certId) { showToast('Pumili ng residente at dokumento.', 'red'); return; }
  const result = checkEligibility(residentId, certId);
  const resultEl = document.getElementById('elig-result');
  const proceedBtn = document.getElementById('elig-proceed-btn');
  const color = result.eligible ? 'var(--green-500)' : '#EF4444';
  const bg = result.eligible ? 'var(--green-dim)' : 'rgba(239,68,68,0.06)';
  const border = result.eligible ? 'var(--border-green)' : 'rgba(239,68,68,0.3)';
  const headline = result.eligible ? ' ELIGIBLE — Maaaring I-issue ang Dokumento' : ' HINDI ELIGIBLE — Blocked ang Request';
  resultEl.style.display = 'block';
  resultEl.innerHTML = `
    <div style="background:${bg};border:1px solid ${border};border-radius:var(--radius);padding:14px;margin-bottom:12px;">
      <div style="font-weight:700;color:${color};font-size:13px;margin-bottom:8px;">${headline}</div>
      <div style="font-size:12.5px;color:var(--text-secondary);"><strong style="color:var(--text-primary);">Residente:</strong> ${result.resident?.name} (${result.resident?.id}) — ${calcAge(result.resident?.dob)} yrs old</div>
      <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px;"><strong style="color:var(--text-primary);">Dokumento:</strong> ${result.rule?.label}</div>
      <div style="display:flex;flex-direction:column;gap:6px;">${result.reasons.map(r => `<div style="font-size:12px;color:var(--text-secondary);line-height:1.5;">${r}</div>`).join('')}</div>
    </div>`;
  proceedBtn.style.display = result.eligible ? 'block' : 'none';
  currentEligResidentId = residentId;
}

function legacyCheckEligibility(residentId, certId) {
  const resident = RESIDENTS.find(r => r.id === residentId);
  const status = RESIDENT_STATUS[residentId];
  const rule = ELIGIBILITY_RULES[certId];
  if (!resident || !status || !rule) return { eligible: false, reasons: ['Hindi nahanap ang residente o dokumento.'] };
  const reasons = [];
  let eligible = true;
  if (rule.requiresActive && resident.status !== 'Active') {
    eligible = false; reasons.push(' Hindi active ang residente.');
  }
  if (rule.needsGoodStanding) {
    // Check blotter flag directly (set manually on resident record)
    if (status.blotter) {
      eligible = false;
      const blotterList = status.blotterDetails?.length
        ? status.blotterDetails.map(b => `• ${b}`).join('<br>')
        : '(walang detalye)';
      reasons.push(` ${adminText('Naka-blotter ang residente:')}<br>${blotterList}`);
    }
    // Check good_standing flag
    if (!status.goodStanding) {
      eligible = false;
      reasons.push(' Hindi nasa mabuting kalagayan (good standing) ang residente.');
    }
    // Check incident reports where resident is the complainee
    const nameLower = resident.name.trim().toLowerCase();
    const blotterIncidents = (typeof INCIDENTS !== 'undefined' ? INCIDENTS : []).filter(inc =>
      inc.complainee && inc.complainee.trim().toLowerCase() === nameLower
    );
    if (blotterIncidents.length > 0) {
      eligible = false;
      const list = blotterIncidents.map(i => `• ${i.type} — ${i.date} (${i.id})`).join('<br>');
      reasons.push(` Nakasangkot sa ${blotterIncidents.length} incident report bilang ine-reklamo:<br>${list}`);
    }
    if (eligible) reasons.push(' Nasa mabuting kalagayan sa barangay. Walang blotter records.');
  }
  if (rule.oneTimeOnly) {
    const prev = REQUEST_RECORDS.filter(r => r.residentId === residentId && r.certId === certId && r.status === 'Completed');
    if (prev.length > 0) { eligible = false; reasons.push(` One-time only. Nakuha na noong: ${prev[0].date}.`); }
  }
  if (resident.status === 'Active') reasons.push(' Active resident.');
  return { eligible, reasons, resident, rule, status };
}

function legacyBrowserEligProceedRequest() {
  const residentId = document.getElementById('elig-resident-select').value;
  const certId = document.getElementById('elig-doc-select').value;
  const ct = CERTIFICATE_TYPES.find(c => c.id === certId);
  const resident = RESIDENTS.find(r => r.id === residentId);
  const code = 'REQ-' + (7800 + Math.floor(Math.random() * 100));
  REQUEST_RECORDS.unshift({ residentId, code, type: ct?.label || '', certId, date: new Date().toLocaleDateString('en-PH', {month:'short',day:'numeric',year:'numeric'}), status: 'Processing', via: 'Walk-in', purpose: 'Issued via Eligibility Check', eligible: true, eligNote: '' });
  CERT_REQUESTS.unshift({ code, name: resident?.name || '', type: ct?.label || '', requested: new Date().toLocaleString('en-PH'), status: 'Processing', via: 'Walk-in' });
  renderCertRequests();
  renderRequestRecords(rrCurrentFilter, rrCurrentStatusFilter);
  showToast(`Request ${code} na-add!`, 'green');
  closeModal('modal-eligibility-check');
}

function legacyOpenViewResidentRequests(residentId) {
  if (!residentId) return;
  const r = RESIDENTS.find(x => x.id === residentId);
  const requests = REQUEST_RECORDS.filter(req => req.residentId === residentId);
  document.getElementById('rr-detail-title').textContent = ` ${r?.name} — Request History`;
  const rows = requests.length === 0
    ? '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:16px;">Wala pang request records.</td></tr>'
    : requests.map(req => {
        const sc = req.status === 'Completed' ? 'badge-green' : req.status === 'Ready to Print' ? 'badge-blue' : req.status === 'Blocked' ? 'badge-red' : 'badge-amber';
        return `<tr>
          <td><span style="font-family:var(--font-mono);font-size:10.5px;color:var(--green-500);">${req.code}</span></td>
          <td style="font-size:12px;">${req.type}</td>
          <td style="font-size:11px;color:var(--text-muted);">${req.date}</td>
          <td><span class="badge ${sc}" style="font-size:10px;">${req.status}</span></td>
          <td>${req.eligible ? '<span class="badge badge-green" style="font-size:10px;"> Eligible</span>' : '<span class="badge badge-red" style="font-size:10px;"> Blocked</span>'}</td>
        </tr>`;
      }).join('');
  document.getElementById('rr-detail-content').innerHTML = `
    <div style="overflow-x:auto;"><table class="tbl"><thead><tr><th>Code</th><th>Dokumento</th><th>Petsa</th><th>Status</th><th>Eligibility</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  closeModal('modal-view-resident');
  openModal('modal-rr-detail');
}

window.addEventListener('DOMContentLoaded', () => { console.log('SmartBrgy Anabu I-G — Ready'); });

// ═══════════════════════════════════════
// NOTIFICATIONS SYSTEM
// ═══════════════════════════════════════
const NOTIFICATIONS = [];
const NOTIFICATION_CATEGORIES = {
  incident: 'Incident report',
  application: 'Resident application',
  request: 'Document request',
};

/** Short non-reversible key, so browser storage never holds request names or incident details. */
function notificationKey(text) {
  let hash = 0x811c9dc5;
  for (const character of String(text)) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

function notificationStorageKey() {
  return `smartbrgy.notifications.read.${window.AUTHENTICATED_USER?.id ?? 'staff'}`;
}

/** Read state is a per-browser convenience only; it is not shared between staff or devices. */
function readNotificationState() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(notificationStorageKey()) || '[]');
    return new Set(Array.isArray(stored) ? stored.map(String) : []);
  } catch (_) {
    return new Set();
  }
}

function saveNotificationState() {
  try {
    const read = NOTIFICATIONS.filter(item => item.read).map(item => item.id).slice(0, 200);
    window.localStorage.setItem(notificationStorageKey(), JSON.stringify(read));
  } catch (_) {}
}

function renderNotifications() {
  const list = document.getElementById('notif-list');
  if (!list) return;
  list.innerHTML = NOTIFICATIONS.length ? '' : `<div class="civic-empty">${escapeText(adminText('No recent notifications.'))}</div>`;
  NOTIFICATIONS.forEach(n => {
    const category = NOTIFICATION_CATEGORIES[n.type] || NOTIFICATION_CATEGORIES.request;
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `notif-item notif-type-${n.type || 'request'}${n.read ? '' : ' unread'}`;
    item.onclick = () => {
      n.read = true;
      saveNotificationState();
      updateNotifBadge();
      renderNotifications();
      toggleNotifPanel(false);
      void openDashboardActivity(n.activityIndex);
    };
    item.innerHTML = `
      <span class="notif-dot" aria-hidden="true"></span>
      <span class="notif-content">
        <span class="notif-category">${escapeText(adminText(category))}</span>
        <span class="notif-body"><strong>${escapeText(n.title)}</strong></span>
        <span class="notif-body notif-detail">${escapeText(n.detail)}</span>
        <span class="notif-time">${escapeText(n.time)}</span>
      </span>
      ${n.read ? '' : `<span class="notif-unread-dot"><span class="sr-only">${escapeText(adminText('Unread'))}</span></span>`}`;
    list.appendChild(item);
  });
}

function updateNotifBadge() {
  const unread = NOTIFICATIONS.filter(n => !n.read).length;
  const badge = document.getElementById('notif-count');
  if (badge) { badge.textContent = unread; badge.style.display = unread ? 'flex' : 'none'; }
  document.getElementById('notif-chip')?.setAttribute('aria-label', unread
    ? adminText('Notifications, :count unread', { count: unread })
    : adminText('Notifications'));
  const markAll = document.getElementById('notif-mark-all');
  if (markAll) markAll.disabled = unread === 0;
}

function toggleNotifPanel(force) {
  const panel = document.getElementById('notif-panel');
  if (!panel) return;
  const open = typeof force === 'boolean' ? force : !panel.classList.contains('open');
  panel.classList.toggle('open', open);
  const chip = document.getElementById('notif-chip');
  chip?.setAttribute('aria-expanded', String(open));
  if (open) {
    renderNotifications();
    panel.querySelector('.notif-panel-close')?.focus?.();
  }
}

function markAllNotifsRead() {
  if (!NOTIFICATIONS.some(n => !n.read)) return;
  NOTIFICATIONS.forEach(n => n.read = true);
  saveNotificationState();
  updateNotifBadge(); renderNotifications();
  showToast('All notifications marked as read.', 'green');
}

document.addEventListener('click', function(e) {
  const panel = document.getElementById('notif-panel');
  const chip = document.getElementById('notif-chip');
  if (panel && panel.classList.contains('open') && !panel.contains(e.target) && !chip.contains(e.target)) {
    toggleNotifPanel(false);
  }
});

document.addEventListener('keydown', event => {
  const panel = document.getElementById('notif-panel');
  if (event.key !== 'Escape' || !panel?.classList.contains('open') || topOpenModal()) return;
  toggleNotifPanel(false);
  document.getElementById('notif-chip')?.focus?.();
});

// ═══════════════════════════════════════
// ENHANCED DEMOGRAPHICS
// ═══════════════════════════════════════
const SPECIAL_GROUPS = [];

function renderSpecialGroups() {
  const container = document.getElementById('special-groups-container');
  if (!container) return;
  const active = RESIDENTS.filter(r => r.status === 'Active');
  const total = Number(DEMOGRAPHIC_SUMMARY?.total ?? active.length);
  const groups = Object.keys(SPECIAL_GROUP_META).map(key => {
    const count = key === 'Senior Citizen'
      ? Number(DEMOGRAPHIC_SUMMARY?.seniors ?? active.filter(r => isSenior(r.dob)).length)
      : Number(DEMOGRAPHIC_SUMMARY?.special_groups?.[key] ?? active.filter(r => getResidentGroups(r).includes(key)).length);
    const meta = SPECIAL_GROUP_META[key];
    return { ...meta, key, count, pct: total ? ((count / total) * 100).toFixed(1) : '0.0' };
  });
  // Rows open the filtered Resident Records list only for staff who may view resident records.
  const canOpenRecords = hasStaffPermission('records.view');
  const largest = Math.max(...groups.map(g => g.count), 1);
  container.innerHTML = `${canOpenRecords ? '<p class="special-group-hint">Select a group to see its residents in Resident Records.</p>' : ''}<ul class="special-group-list">` +
    groups.sort((first, second) => second.count - first.count).map(g => {
      const tag = canOpenRecords ? 'button' : 'div';
      const action = canOpenRecords ? ` type="button" data-group="${escapeText(g.key)}" onclick="openSpecialGroupRecords(this.dataset.group)"` : '';
      return `<li><${tag} class="special-group-row"${action} style="--group-color:${g.color};">
        <span class="special-group-dot" aria-hidden="true"></span>
        <span class="special-group-name"><strong>${escapeText(g.label)}</strong><small>${escapeText(g.sub)}</small></span>
        <span class="special-group-meter" aria-hidden="true"><span style="width:${(g.count / largest * 100).toFixed(0)}%;"></span></span>
        <span class="special-group-count"><strong>${g.count.toLocaleString()}</strong><small>${g.pct}%</small></span>
      </${tag}></li>`;
    }).join('') + '</ul>';
}

function renderPurokCards() {
  const grid = document.getElementById('demo-purok-grid');
  if (!grid) return;
  const panelState = purokPanelState();
  if (panelState) {
    grid.innerHTML = panelState;
    return;
  }
  syncPurokSelects();
  grid.innerHTML = '';
  const countByPurok = {};
  const seniorByPurok = {};
  const pwdByPurok = {};
  const beneByPurok = {};
  RESIDENTS.forEach(r => {
    countByPurok[r.purok] = (countByPurok[r.purok] || 0) + 1;
    if (isSenior(r.dob)) seniorByPurok[r.purok] = (seniorByPurok[r.purok] || 0) + 1;
    const groups = getResidentGroups(r);
    if (groups.includes('PWD')) pwdByPurok[r.purok] = (pwdByPurok[r.purok] || 0) + 1;
    if (groups.includes('4Ps Beneficiary')) beneByPurok[r.purok] = (beneByPurok[r.purok] || 0) + 1;
  });
  const total = Number(DEMOGRAPHIC_SUMMARY?.total ?? RESIDENTS.length);
  const canOpenHouseholds = hasStaffPermission('households.view') || hasStaffPermission('records.view');
  PUROK_DATA.forEach(p => {
    const count = Number(p.residentsCount ?? countByPurok[p.key] ?? 0);
    const pct = total > 0 ? ((count / total) * 100).toFixed(1) : '0.0';
    const barPct = total > 0 ? (count / total * 100) : 0;
    const seniors = Number(p.seniorCount ?? seniorByPurok[p.key] ?? 0);
    const pwd = Number(p.pwdCount ?? pwdByPurok[p.key] ?? 0);
    const bene = Number(p.fourPsCount ?? beneByPurok[p.key] ?? 0);
    // Opening a purok lists its households by name, so the card is a button only for staff who may see households.
    const opensHouseholds = canOpenHouseholds && p.databaseId;
    grid.innerHTML += `
      <div class="demo-purok-card" ${opensHouseholds ? `role="button" tabindex="0" onclick="openPurokHouseholds(${Number(p.databaseId)})" onkeydown="if(event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openPurokHouseholds(${Number(p.databaseId)}); }"` : ''} aria-label="${escapeText(p.label)}: ${Number(p.householdsCount || 0)} households">
        <div class="demo-purok-name"> ${escapeText(p.label)}</div>
        <div class="demo-purok-pop" style="color:${p.color};">${count.toLocaleString()}</div>
        <div class="demo-purok-pct">${pct}% of total population</div>
        <div class="demo-purok-pct">${Number(p.householdsCount || 0).toLocaleString()} <span>${Number(p.householdsCount || 0) === 1 ? 'household' : 'households'}</span></div>
        <div class="demo-purok-bar" style="margin:8px 0 6px;"><div class="progress-bar"><div class="progress-fill" style="width:${barPct}%;background:${p.color};"></div></div></div>
        <div class="sg-tags">
          ${seniors > 0 ? `<span class="demo-purok-tag is-senior"> ${seniors} Seniors</span>` : ''}
          ${pwd > 0 ? `<span class="demo-purok-tag is-pwd"> ${pwd} PWD</span>` : ''}
          ${bene > 0 ? `<span class="demo-purok-tag is-4ps"> ${bene} 4Ps</span>` : ''}
        </div>
      </div>`;
  });
}

function renderAgeDistribution() {
  const list = document.getElementById('age-distribution-list');
  if (!list) return;
  const groups = [
    // Ordered age bands use one blue scale, light to dark; seniors keep the Senior Citizens amber.
    { label: '0–12 (Children)',        color: '#93c5fd',             min: 0,  max: 12  },
    { label: '13–17 (Youth)',           color: '#60a5fa',             min: 13, max: 17  },
    { label: '18–35 (Young Adults)',    color: '#3b82f6',             min: 18, max: 35  },
    { label: '36–59 (Middle Age)',      color: '#1d4ed8',             min: 36, max: 59  },
    { label: '60+ (Senior Citizens)',   color: 'var(--senior-color)', min: 60, max: 999 },
  ];
  const counts = groups.map(g => ({ ...g, count: 0 }));
  RESIDENTS.forEach(r => {
    const age = calcAge(r.dob);
    const g = counts.find(x => age >= x.min && age <= x.max);
    if (g) g.count++;
  });
  if (DEMOGRAPHIC_SUMMARY?.age_groups) {
    const summaryCounts = DEMOGRAPHIC_SUMMARY.age_groups;
    counts[0].count = Number(summaryCounts.children || 0);
    counts[1].count = Number(summaryCounts.youth || 0);
    counts[2].count = Number(summaryCounts.young_adults || 0);
    counts[3].count = Number(summaryCounts.middle_age || 0);
    counts[4].count = Number(summaryCounts.seniors || 0);
  }
  const total = Number(DEMOGRAPHIC_SUMMARY?.total ?? RESIDENTS.length);
  const maxCount = Math.max(...counts.map(g => g.count), 1);
  const male = Number(DEMOGRAPHIC_SUMMARY?.households?.male ?? DEMOGRAPHIC_SUMMARY?.male ?? 0);
  const female = Number(DEMOGRAPHIC_SUMMARY?.households?.female ?? DEMOGRAPHIC_SUMMARY?.female ?? 0);
  const bySex = male + female;
  list.innerHTML = counts.map(g => {
    const pct = total > 0 ? ((g.count / total) * 100).toFixed(1) : '0.0';
    const barPct = (g.count / maxCount * 100).toFixed(0);
    return `
    <div class="age-bar-item">
      <div class="age-bar-label">${g.label}</div>
      <div class="age-bar-track" aria-hidden="true"><div class="age-bar-fill" style="width:${barPct}%;background:${g.color};"></div></div>
      <div class="age-bar-count">${g.count.toLocaleString()} <span>(${pct}%)</span></div>
    </div>`;
  }).join('') + (bySex > 0 ? `
    <div class="demo-sex-split">
      <div class="demo-sex-split-title">By sex</div>
      <div class="demo-sex-split-bar" role="img" aria-label="Male ${male.toLocaleString()}, Female ${female.toLocaleString()}">
        <span class="is-male" style="width:${(male / bySex * 100).toFixed(1)}%;"></span><span class="is-female" style="width:${(female / bySex * 100).toFixed(1)}%;"></span>
      </div>
      <div class="demo-sex-split-legend">
        <span><i class="is-male" aria-hidden="true"></i>Male <strong>${male.toLocaleString()}</strong> (${(male / bySex * 100).toFixed(1)}%)</span>
        <span><i class="is-female" aria-hidden="true"></i>Female <strong>${female.toLocaleString()}</strong> (${(female / bySex * 100).toFixed(1)}%)</span>
      </div>
    </div>` : '');
}

function renderDemographicsStats() {
  const active = RESIDENTS.filter(r => r.status === 'Active');
  const total  = Number(DEMOGRAPHIC_SUMMARY?.households?.total_residents ?? DEMOGRAPHIC_SUMMARY?.total ?? active.length);
  const male   = Number(DEMOGRAPHIC_SUMMARY?.households?.male ?? DEMOGRAPHIC_SUMMARY?.male ?? active.filter(r => r.gender === 'Male').length);
  const female = Number(DEMOGRAPHIC_SUMMARY?.households?.female ?? DEMOGRAPHIC_SUMMARY?.female ?? active.filter(r => r.gender === 'Female').length);
  const seniors = Number(DEMOGRAPHIC_SUMMARY?.seniors ?? active.filter(r => isSenior(r.dob)).length);

  const setEl = (id, val) => { const el = document.getElementById(id); if (el) { el.textContent = val.toLocaleString(); el.dataset.target = val; } };
  const setSub = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };

  setEl('demo-stat-total',      total);
  setEl('demo-stat-male',       male);
  setEl('demo-stat-female',     female);
  setEl('demo-stat-seniors', seniors);
  setEl('demo-stat-households', Number(DEMOGRAPHIC_SUMMARY?.households?.total_households || 0));
  setEl('demo-stat-voters', Number(DEMOGRAPHIC_SUMMARY?.households?.registered_voters || 0));
  setSub('demo-sub-male',       total > 0 ? `${((male   / total) * 100).toFixed(1)}% ${adminText('of population')}` : '—');
  setSub('demo-sub-female',     total > 0 ? `${((female / total) * 100).toFixed(1)}% ${adminText('of population')}` : '—');
  setSub('demo-sub-seniors', 'Age 60 and above');
}

function renderDemographics() {
  renderDemographicsStats();
  renderPurokCards();
  renderAgeDistribution();
  renderSeniorList();
  renderSpecialGroups();
}

// ═══════════════════════════════════════
// CERTIFICATES KANBAN
// ═══════════════════════════════════════
const CERT_LANES = [
  // Lane colours match the summary cards above the board: online purple, in progress amber, ready blue, released green.
  { id: 'online',     label: 'New online requests', color: '#7c3aed', icon: '', next: 'In Progress',    nextLabel: 'Process',         nextClass: 'btn-primary' },
  { id: 'processing', label: 'Processing',          color: '#b7791f', icon: '', next: 'Ready to Print', nextLabel: 'Mark ready',      nextClass: 'btn-primary' },
  { id: 'ready',      label: 'Ready to Print',      color: '#2563eb', icon: '', next: 'Completed',      nextLabel: 'Print & release', nextClass: 'btn-green'   },
  { id: 'completed',  label: 'Released / Done',     color: '#16845a', icon: '', next: null,              nextLabel: null,              nextClass: ''            },
];

function getLane(status, via) {
  if (status === 'Completed') return 'completed';
  if (status === 'Ready to Print') return 'ready';
  if (via === 'Online' && status === 'Pending') return 'online';
  if (status === 'In Progress') return 'processing';
  return 'processing';
}

async function advanceCertStatus(code, newStatus, event) {
  if (event) event.stopPropagation();

  const req = CERT_REQUESTS.find(r => r.code === code);
  if (!req) return;

  // Do NOT mark as released yet.
  // Open the Issue Certificate modal first.
  if (newStatus === 'Completed') {
    if (typeof printCert === 'function') {
      printCert(code);
    }
    return;
  }

  const statusMap = {
    'In Progress': 'processing',
    'Ready to Print': 'ready_for_release'
  };

  const laravelStatus = statusMap[newStatus];

  if (!laravelStatus) {
    showToast('Invalid status update.', 'red');
    return;
  }

  const button = event?.currentTarget;

  if (button) {
    button.disabled = true;
    button.dataset.originalText = button.innerHTML;
    button.innerHTML = 'Updating...';
  }

  try {
    const response = await fetch(
      `/staff/document-requests/${req.id}/status`,
      {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          ...csrfRequestHeaders()
        },
        body: JSON.stringify({
          status: laravelStatus
        })
      }
    );

    if (!response.ok) {
      const errorData = await response.json().catch(() => null);
      throw new Error(
        errorData?.message || 'Status update failed.'
      );
    }

    req.status = newStatus;
    req.laravelStatus = laravelStatus;

    const rr = REQUEST_RECORDS.find(r => r.code === code);

    if (rr) {
      rr.status = newStatus;
    }

    await refreshDocumentRequestsLive();

    showToast(` ${code} → ${newStatus}`, 'green');

    if (typeof addLiveAuditEntry === 'function') {
      addLiveAuditEntry(
        '',
        'cert',
        `Request status → ${newStatus}`,
        code,
        'Staff'
      );
    }

  } catch (error) {
    console.error('Status update error:', error);

    showToast(
      error.message || 'Failed to update request status.',
      'red'
    );

    if (button) {
      button.disabled = false;
      button.innerHTML =
        button.dataset.originalText || 'Retry';
    }
  }
}

/**
 * The board loads each lane from the paginated request list instead of embedding every request in the page:
 * a lane shows its newest requests first and "Show more" loads further; search runs on the server so older
 * records are still found. Totals and the summary cards come from server counts, not from the loaded cards.
 */
const CERT_BOARD_PAGE_SIZE = 25;
const CERT_BOARD_MAX_PER_LANE = 100;
const certBoardLaneLimits = { online: CERT_BOARD_PAGE_SIZE, processing: CERT_BOARD_PAGE_SIZE, ready: CERT_BOARD_PAGE_SIZE, completed: CERT_BOARD_PAGE_SIZE };
const certBoardMatching = { online: 0, processing: 0, ready: 0, completed: 0 };
let certBoardCounts = null;
let certBoardSearch = '';
let certBoardLoadedSearch = null;
let certBoardState = 'idle';
let certBoardError = null;
let certBoardLoadVersion = 0;
let certBoardInFlight = null;
let certBoardSnapshot = null;
let certBoardRenderedElement = null;
let certBoardSearchTimer = null;

/** Convert one request from the server into the card format the board uses. */
function boardRequestFromServer(r) {
  let uiStatus = 'Pending';
  if (r.status === 'processing') uiStatus = 'In Progress';
  // An approved request is not issuable until it is marked ready for release, so it stays in Processing.
  if (r.status === 'approved') uiStatus = 'Approved';
  if (r.status === 'ready_for_release') uiStatus = 'Ready to Print';
  if (r.status === 'released') uiStatus = 'Completed';

  return {
    id: r.id,
    code: r.reference_code,
    name: r.full_name,
    type: r.document_type,
    status: uiStatus,
    via: r.source === 'online' ? 'Online' : 'Walk-in',
    requested: r.created_at ? new Date(r.created_at).toLocaleString('en-PH') : null,
    dateOfBirth: r.date_of_birth,
    address: r.address,
    email: r.email,
    purpose: r.purpose,
    businessName: r.business_name,
    attachment: r.attachment_path,
    remarks: r.remarks,
    hidden: false,
    laravelStatus: r.status,
    issuedCertificate: r.issued_certificate
      ? { id: r.issued_certificate.id, number: r.issued_certificate.certificate_number, revoked: Boolean(r.issued_certificate.revoked_at) }
      : null
  };
}

function isCertificatesScreenActive() {
  return Boolean(document.getElementById('screen-certificates')?.classList.contains('active'));
}

/** Load every lane (one page each) and the lane counts. A poll is skipped while a load is still running. */
async function loadCertBoard({ poll = false } = {}) {
  if (!hasStaffPermission('documents.view')) return;
  if (poll && certBoardInFlight) return certBoardInFlight;

  const version = ++certBoardLoadVersion;
  const search = certBoardSearch;
  if (certBoardState === 'idle') certBoardState = 'loading';

  const load = (async () => {
    try {
      const payloads = await Promise.all(CERT_LANES.map(async (lane, index) => {
        const query = new URLSearchParams({ lane: lane.id, per_page: String(certBoardLaneLimits[lane.id]) });
        if (search) query.set('search', search);
        if (index === 0) query.set('with_counts', '1');
        const response = await fetch(`/staff/document-requests/list?${query}`, { credentials: 'same-origin', headers: { 'Accept': 'application/json' } });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.message || 'Unable to load certificate requests.');
        return payload;
      }));
      if (version !== certBoardLoadVersion) return;

      const signature = JSON.stringify(payloads);
      const board = document.getElementById('cert-kanban-board');
      if (poll && certBoardState === 'ready' && signature === certBoardSnapshot && board === certBoardRenderedElement) return;

      CERT_REQUESTS.splice(0, CERT_REQUESTS.length, ...payloads.flatMap(payload => (payload.data || []).map(boardRequestFromServer)));
      CERT_LANES.forEach((lane, index) => { certBoardMatching[lane.id] = Number(payloads[index].total || 0); });
      certBoardCounts = payloads[0].counts || null;
      certBoardLoadedSearch = search;
      certBoardState = 'ready';
      certBoardError = null;
      renderCertKanban();
      certBoardSnapshot = signature;
      certBoardRenderedElement = board;
    } catch (error) {
      if (version !== certBoardLoadVersion) return;
      console.error('Certificate board refresh failed:', error);
      if (certBoardState !== 'ready') {
        certBoardState = 'error';
        certBoardError = error;
        renderCertKanban();
      }
    }
  })();

  certBoardInFlight = load;
  try {
    await load;
  } finally {
    if (certBoardInFlight === load) certBoardInFlight = null;
  }
}

function showMoreCertLane(laneId) {
  certBoardLaneLimits[laneId] = Math.min(CERT_BOARD_MAX_PER_LANE, (certBoardLaneLimits[laneId] || CERT_BOARD_PAGE_SIZE) + CERT_BOARD_PAGE_SIZE);
  return loadCertBoard();
}

/** One delegated click handler per board element: cards are re-rendered on every poll, the listener is not. */
function bindCertBoardActions(board) {
  if (!board || board.dataset.certActionsBound === 'true') return;
  board.dataset.certActionsBound = 'true';
  board.addEventListener('click', event => {
    const control = event.target.closest?.('[data-cert-action]');
    if (!control || !board.contains(control)) return;
    const { certAction, code } = control.dataset;
    if (certAction === 'advance') void advanceCertStatus(code, control.dataset.next, event);
    else if (certAction === 'reject') openRejectRequest(Number(control.dataset.requestId), code, event);
    else if (certAction === 'view') openViewCertReq(code);
  });
}

function renderCertKanban() {
  const board = document.getElementById('cert-kanban-board');

  if (!board) return;
  bindCertBoardActions(board);

  const laneScrollPositions = {};

  board.querySelectorAll('.cert-lane[data-lane-id]').forEach(laneElement => {
    laneScrollPositions[laneElement.dataset.laneId] = laneElement.scrollTop;
  });

  board.innerHTML = '';

  const grouped = {
    online: [],
    processing: [],
    ready: [],
    completed: []
  };

  CERT_REQUESTS.forEach(r => {

    if (r.hidden) return;

    // The server already filtered by this search; filtering here too keeps the board in step while the next load runs.
    const searchValue = certBoardSearch.toLowerCase();

    if (
      searchValue &&
      !String(r.name || '').toLowerCase().includes(searchValue) &&
      !String(r.code || '').toLowerCase().includes(searchValue) &&
      !String(r.type || '').toLowerCase().includes(searchValue)
    ) {
      return;
    }

    const lane = getLane(r.status, r.via);

    if (grouped[lane]) {
      grouped[lane].push(r);
    }
  });

  CERT_LANES.forEach(lane => {

    const items = grouped[lane.id] || [];
    const laneTotal = certBoardState === 'ready' && !certBoardSearchPending() ? Math.max(certBoardMatching[lane.id], items.length) : items.length;
    const emptyMessage = certBoardState === 'error'
      ? listErrorMarkup(certBoardError, 'loadCertBoard()', 'Unable to load certificate requests.')
      : escapeText(adminText(certBoardState === 'ready' ? 'No requests' : 'Loading requests...'));
    let laneFooter = '';
    if (laneTotal > items.length) {
      const showing = escapeText(adminText('Showing :shown of :total', { shown: items.length, total: laneTotal }));
      laneFooter = certBoardLaneLimits[lane.id] < CERT_BOARD_MAX_PER_LANE
        ? `<div class="cert-lane-more"><span>${showing}</span><button type="button" class="btn btn-xs" onclick="showMoreCertLane('${lane.id}')">${escapeText(adminText('Show more'))}</button></div>`
        : `<div class="cert-lane-more"><span>${showing}</span><span>${escapeText(adminText('Search by name or reference code to find older requests, or open the full request list.'))}</span><a class="btn btn-xs" href="/staff/document-requests/list">${escapeText(adminText('Full request list'))}</a></div>`;
    }

    const laneEl = document.createElement('div');

    laneEl.className = 'cert-lane';
    laneEl.dataset.laneId = lane.id;

    laneEl.innerHTML = `
      <div class="cert-lane-header">

        <span class="cert-lane-title" style="--lane-color:${lane.color};">
          ${escapeText(lane.label)}
        </span>

        <span class="badge badge-gray cert-lane-count">${Number(laneTotal) || 0}</span>

      </div>

      ${
        items.length === 0

        ? `
          <div class="cert-lane-empty" ${certBoardState === 'error' ? 'role="alert"' : ''}>
            ${emptyMessage}
          </div>
        `

        : items.map(r => {
            const code = escapeText(r.code);
            const viaBadge = workspaceBadge(r.via === 'Online' ? 'Online' : 'Walk-in', r.via === 'Online' ? 'purple' : 'gray');
            const proceedBtn = lane.next && hasStaffPermission(lane.id === 'ready' ? 'documents.issue' : 'documents.process')
              ? `<button type="button" class="btn btn-xs ${lane.nextClass} cert-card-action" data-cert-action="advance" data-code="${code}" data-next="${escapeText(lane.next)}">${escapeText(lane.nextLabel)}</button>`
              : '';
            const rejectBtn = hasStaffPermission('documents.process') && lane.id !== 'completed' && r.via === 'Online'
              ? `<button type="button" data-action-permission="documents.process" class="btn btn-xs btn-danger-outline cert-card-action" data-cert-action="reject" data-code="${code}" data-request-id="${Number(r.id)}">Reject</button>`
              : '';
            // The requester's name opens the details (it stretches over the card); a separate View button is only
            // shown when the card has no other action, so each card needs at most one row of buttons.
            const viewBtn = proceedBtn || rejectBtn
              ? ''
              : `<button type="button" class="btn btn-xs cert-card-action cert-card-view" data-cert-action="view" data-code="${code}">View</button>`;
            const actionCount = [proceedBtn, rejectBtn, viewBtn].filter(Boolean).length;
            const btnRow = `<div class="cert-card-actions" data-action-count="${actionCount}">${proceedBtn}${rejectBtn}${viewBtn}</div>`;

            return `
              <div class="cert-card">
                <div class="cert-card-heading">
                  <button type="button" class="cert-card-name cert-card-open" data-cert-action="view" data-code="${code}" data-no-admin-translate aria-label="${escapeText(adminText('View request :code for :name', { code: r.code, name: r.name }))}">${escapeText(r.name)}</button>
                </div>
                <div class="cert-card-type">${escapeText(r.type)}</div>
                <div class="cert-card-meta"><span class="cert-card-code" data-no-admin-translate>${code}</span>${viaBadge}</div>
                ${btnRow}
              </div>
            `;
          }).join('')
      }
      ${laneFooter}
    `;

    board.appendChild(laneEl);

    const savedScrollTop = laneScrollPositions[lane.id];

    if (Number.isFinite(savedScrollTop)) {
      laneEl.scrollTop = savedScrollTop;
    }
  });

  // Update certificate dashboard counters
  const setCount = (id, value) => {

    const element = document.getElementById(id);

    if (element) {
      element.textContent = value;
    }

  };

  // Each card counts one board lane (all requests, not only the loaded ones), so the cards and the lanes agree.
  if (certBoardState !== 'ready' || !certBoardCounts) return;
  const laneCounts = certBoardCounts;
  setCount('cert-today', laneCounts.completed);
  setCount('cert-pending', laneCounts.processing);
  setCount('cert-ready', laneCounts.ready);
  setCount('cert-online', laneCounts.online);

}

/** Certificate KPI cards: each counts one board lane; jump to that lane (they stack far down on small screens). */
function showCertLane(laneId) {
  const lane = document.querySelector(`#cert-kanban-board .cert-lane[data-lane-id="${laneId}"]`);
  if (!lane) return;
  revealKpiResults(lane);
  lane.setAttribute('tabindex', '-1');
  lane.focus({ preventScroll: true });
}

/** True while the search box holds text the server has not filtered by yet. */
function certBoardSearchPending() {
  return certBoardLoadedSearch !== certBoardSearch;
}

/** Filter the loaded cards at once, then ask the server so older matching requests appear too. */
function filterCertBoard(val) {
  certBoardSearch = String(val || '').trim();
  clearTimeout(certBoardSearchTimer);
  renderCertKanban();
  return new Promise(resolve => {
    certBoardSearchTimer = setTimeout(async () => {
      certBoardSearchTimer = null;
      await loadCertBoard();
      resolve();
    }, 250);
  });
}

function openViewCertReq(code) {
  const r = CERT_REQUESTS.find(x => x.code === code);
  if (!r) return;
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val || '—'; };
  set('vreq-code',    r.code);
  set('vreq-type',    r.type);
  set('vreq-name',    r.name);
  set('vreq-date',    r.requested || '—');
  set('vreq-address', r.address || '—');
  set('vreq-email',   r.email || '—');
  set('vreq-dob',     r.dateOfBirth || r.dob || '—');
  set('vreq-purpose', r.purpose || '—');
  const statusColors = { 'Processing':'#F59E0B', 'Ready to Print':'var(--blue-400)', 'Completed':'#22C55E' };
  const badgeEl = document.getElementById('vreq-status-badge');
  if (badgeEl) {
    badgeEl.textContent = r.status;
    badgeEl.style.cssText = `font-size:11px;font-weight:700;padding:2px 10px;border-radius:999px;background:rgba(255,255,255,0.06);border:1px solid var(--border);color:${statusColors[r.status]||'var(--text-muted)'}`;
  }
  renderRequestCertificate(r);
  const attWrap = document.getElementById('vreq-attachment-wrap');
  const attEl   = document.getElementById('vreq-attachment');
  if (attWrap && attEl && r.attachment) {
    const isImg = /\.(png|jpe?g|gif|webp|heic)$/i.test(r.attachment);
    attEl.innerHTML = isImg
      ? `<a href="${API}${r.attachment}" target="_blank"><img src="${API}${r.attachment}" style="max-width:100%;max-height:200px;border-radius:8px;border:1px solid var(--border);object-fit:contain;" /></a>`
      : `<a href="${API}${r.attachment}" target="_blank" style="font-size:12px;padding:6px 12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-glass);color:var(--blue-400);"> Buksan ang Attachment</a>`;
    attWrap.style.display = 'block';
  } else if (attWrap) {
    attWrap.style.display = 'none';
  }
  openModal('modal-view-certreq');
}

/**
 * The request's issued certificate in its details: the number and a reprint for staff who may print, or, for a request
 * marked released without one, why there is nothing to reprint and how to issue it.
 */
function renderRequestCertificate(r) {
  const wrap = document.getElementById('vreq-certificate-wrap');
  const target = document.getElementById('vreq-certificate');
  if (!wrap || !target) return;
  const certificate = r.issuedCertificate;
  wrap.hidden = !certificate && r.laravelStatus !== 'released';
  if (!certificate) {
    target.innerHTML = r.laravelStatus === 'released'
      ? `${escapeText(adminText('No certificate was issued for this request, so there is nothing to reprint. To issue one, set the request back to Ready for Release on its details page, then use Print & Release.'))} <a href="/staff/document-requests/${Number(r.id)}">${escapeText(adminText('Open request details'))}</a>`
      : '';
    return;
  }
  const number = `<span class="workspace-reference" data-no-admin-translate>${escapeText(certificate.number)}</span>`;
  target.innerHTML = certificate.revoked
    ? `${number} ${workspaceBadge('Revoked', 'red')}`
    : `${number} ${hasStaffPermission('documents.print') ? `<a class="btn btn-xs" href="/staff/issued-certificates/${Number(certificate.id)}/print" target="_blank" rel="noopener">${escapeText(adminText('Reprint'))}</a>` : ''}`;
}

function renderCertTypesList() {
  const container = document.getElementById('cert-types-list');
  if (!container) return;
  container.innerHTML = `<table class="tbl cert-fees-table" data-num-cols="3">
    <thead><tr><th>Document</th><th>Processing</th><th>Fee</th></tr></thead>
    <tbody>${CERTIFICATE_TYPES.map(ct => `<tr><td><strong>${escapeText(ct.label)}</strong></td><td>${escapeText(ct.days)}</td><td class="cert-fee">${escapeText(certificateFeeText(ct.label))}</td></tr>`).join('')}</tbody>
  </table>`;
}

function openCertificateFees() {
  renderCertTypesList();
  openModal('modal-cert-issue');
}

// ═══════════════════════════════════════
// ENHANCED AUDIT LOG
// ═══════════════════════════════════════
const LIVE_AUDIT_LOGS = [];

let auditCurrentType = 'all';
let auditCurrentSearch = '';
let auditCurrentPage = 1;
const AUDIT_PAGE_SIZE = 20;

function renderAuditLog() {
  const container = document.getElementById('audit-log-list');
  if (!container) return;
  let logs = [...LIVE_AUDIT_LOGS];
  if (auditCurrentType !== 'all') logs = logs.filter(l => l.type === auditCurrentType);
  if (auditCurrentSearch) logs = logs.filter(l => [l.type, l.action, l.detail, l.user].some(value => String(value || '').toLowerCase().includes(auditCurrentSearch)));
  const dateFilter = document.getElementById('audit-date-filter')?.value;
  if (dateFilter) logs = logs.filter(log => log.date === dateFilter);
  // Update stats
  const setEl = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
  setEl('astat-total', LIVE_AUDIT_LOGS.length);
  setEl('astat-auth', LIVE_AUDIT_LOGS.filter(l => l.type === 'auth').length);
  setEl('astat-records', LIVE_AUDIT_LOGS.filter(l => l.type === 'record').length);
  setEl('astat-certs', LIVE_AUDIT_LOGS.filter(l => l.type === 'cert').length);
  setEl('astat-security', LIVE_AUDIT_LOGS.filter(l => l.type === 'security' || l.type === 'cabinet').length);
  const pageCount = Math.max(1, Math.ceil(logs.length / AUDIT_PAGE_SIZE));
  auditCurrentPage = Math.min(auditCurrentPage, pageCount);
  container.innerHTML = '';
  renderPager('audit-pagination', { page: auditCurrentPage, lastPage: pageCount, total: logs.length, perPage: AUDIT_PAGE_SIZE, noun: ['event', 'events'], loader: 'goToAuditPage' });
  if (logs.length === 0) {
    container.innerHTML = workspaceState(LIVE_AUDIT_LOGS.length ? 'No events match the current filter.' : 'No audit events recorded yet.');
    return;
  }
  const pageLogs = logs.slice((auditCurrentPage - 1) * AUDIT_PAGE_SIZE, auditCurrentPage * AUDIT_PAGE_SIZE);
  pageLogs.forEach(log => {
    const sev = log.severity === 'danger' ? 'rgba(239,68,68,0.07)' : log.severity === 'warn' ? 'rgba(245,158,11,0.06)' : '';
    const typeColor = { auth: 'var(--green-500)', cert: '#F59E0B', rfid: 'var(--blue-400)', cabinet: 'var(--blue-400)', record: '#A78BFA', incident: '#FB923C', security: '#EF4444' }[log.type] || 'var(--text-muted)';
    const typeBg = { auth: 'rgba(0,255,106,0.08)', cert: 'rgba(245,158,11,0.08)', rfid: 'rgba(42,126,211,0.08)', cabinet: 'rgba(42,126,211,0.08)', record: 'rgba(139,92,246,0.08)', incident: 'rgba(251,146,60,0.08)', security: 'rgba(239,68,68,0.08)' }[log.type] || 'var(--bg-glass)';
    const row = document.createElement('div');
    row.className = 'audit-log-row';
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');
    row.setAttribute('aria-label', `View ${auditCategoryLabel(log.type)} audit event: ${log.action}`);
    row.style.background = sev;
    row.innerHTML = `
      <div><span class="badge audit-category-badge" style="background:${typeBg};color:${typeColor};border-color:${typeColor}30;">${auditTypeSymbol(log.type)}${escapeText(auditCategoryLabel(log.type))}</span></div>
      <div class="audit-time">${escapeText(log.time)}</div>
      <div>
        <div class="audit-action">${escapeText(log.action)}</div>
        <div class="audit-detail">${escapeText(log.detail)}</div>
      </div>
      <div class="audit-log-user"${log.user ? ' data-no-admin-translate' : ''}>${escapeText(log.user || 'System')}</div>`;
    row.addEventListener('click', () => openAuditDetail(log));
    row.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openAuditDetail(log);
      }
    });
    container.appendChild(row);
  });
}

function auditTypeSymbol(type) {
  const symbols = {
    auth: '<circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/>',
    cert: '<path d="M7 3h8l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM14 3v5h5M9 13h6M9 17h6"/>',
    record: '<path d="M7 3h8l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM14 3v5h5"/>',
    incident: '<path d="m12 3 10 18H2L12 3Zm0 6v5m0 3h.01"/>',
    rfid: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h10M7 13h6"/>',
    cabinet: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M5 12h14m-5-5h.01m0 10h.01"/>',
    security: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
  };
  const shape = Object.prototype.hasOwnProperty.call(symbols, type) ? symbols[type] : '<path d="M12 3v11m0 4h.01M5 21h14a2 2 0 0 0 1.7-3.1L13.7 4.6a2 2 0 0 0-3.4 0L3.3 17.9A2 2 0 0 0 5 21Z"/>';
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;
}

function auditCategoryLabel(type) {
  return ({ auth: 'Account', cert: 'Certificates', rfid: 'RFID', cabinet: 'Cabinet access', record: 'Records', incident: 'Incidents', security: 'Security' })[type] || 'Other';
}

function goToAuditPage(page) {
  auditCurrentPage = page;
  renderAuditLog();
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  document.getElementById('screen-audit')?.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
}

/** Permission lists from a staff permission change, as readable text rather than raw JSON. */
function auditAssignmentText(assignments) {
  if (Array.isArray(assignments)) return assignments.length ? assignments.join(', ') : 'No permissions';
  if (assignments && typeof assignments === 'object') {
    return Object.entries(assignments).map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') || 'none' : value}`).join('\n');
  }
  return String(assignments ?? '');
}

function openAuditDetail(log) {
  const fields = document.getElementById('audit-detail-fields');
  const subtitle = document.getElementById('audit-detail-subtitle');
  if (!fields || !subtitle) return;

  const affected = log.target_staff_id ? `Staff account #${log.target_staff_id}` : (String(log.detail || '').match(/Record ID: ([^·]+)/)?.[1]?.trim() ?? 'Not recorded');
  const rows = [
    ['Category', auditCategoryLabel(log.type)],
    ['Date and time', log.time || 'Not recorded'],
    ['Action', log.action || 'Not recorded'],
    ['Performed by', log.user ? `${log.user}${log.actor_id ? ` (user #${log.actor_id})` : ''}` : 'System'],
    ['Affected record', affected],
    ['Details', log.detail || 'No additional details recorded'],
  ];
  if (log.before_assignments) rows.push(['Permissions before', auditAssignmentText(log.before_assignments)]);
  if (log.after_assignments) rows.push(['Permissions after', auditAssignmentText(log.after_assignments)]);

  subtitle.textContent = `Audit event #${log.id} · read-only record`;
  fields.replaceChildren();
  rows.forEach(([label, value]) => {
    const wrapper = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = String(value);
    wrapper.append(term, description);
    fields.append(wrapper);
  });
  openModal('modal-audit-detail');
}

function filterAuditType(type) {
  auditCurrentType = type || 'all';
  const select = document.getElementById('audit-category-filter');
  if (select) select.value = auditCurrentType;
  auditCurrentPage = 1;
  renderAuditLog();
}
function filterAuditLog() {
  auditCurrentSearch = document.getElementById('audit-search')?.value?.toLowerCase() || '';
  auditCurrentPage = 1;
  renderAuditLog();
}
function filterAuditDate() {
  auditCurrentPage = 1;
  renderAuditLog();
}
function clearAuditFilter() {
  auditCurrentType = 'all';
  auditCurrentSearch = '';
  auditCurrentPage = 1;
  const s = document.getElementById('audit-search'); if (s) s.value = '';
  const d = document.getElementById('audit-date-filter'); if (d) d.value = '';
  const c = document.getElementById('audit-category-filter'); if (c) c.value = 'all';
  renderAuditLog();
}

async function reloadAuditLog({ background = false } = {}) {
  const liveContext = background ? { app: document.getElementById('app'), url: window.location.href } : null;
  try {
    const payload = await adminRequest('/admin/audit-log', { signal: background ? window.SiteLiveUpdates?.signal : undefined, liveContext });
    if (!acceptWorkspaceSnapshot('audit', payload, background, liveContext)) return;
    LIVE_AUDIT_LOGS.splice(0, LIVE_AUDIT_LOGS.length, ...payload.events);
    renderAuditLog();
  } catch (error) {
    if (background) return;
    document.getElementById('audit-log-list').innerHTML = workspaceError(error, 'reloadAuditLog()');
    showToast(error.message, 'red');
  }
}

function addLiveAuditEntry() {
  if (document.getElementById('screen-audit')?.classList.contains('active')) void reloadAuditLog();
  if (document.getElementById('screen-dashboard')?.classList.contains('active')) if (hasStaffPermission('dashboard.view')) void refreshDashboardStats();
}

// ═══════════════════════════════════════
// ENHANCED USER MANAGEMENT
// ═══════════════════════════════════════
const ACCESS_PERMS = {
  'Staff Access': ['Dashboard', 'Records', 'Certificates', 'Requests', 'Incidents'],
  'Full Access':             ['Dashboard', 'Records', 'Certificates', 'Requests', 'Incidents', 'Audit', 'Users', 'Settings'],
  'Records & Certificates':  ['Dashboard', 'Records', 'Certificates', 'Requests'],
  'Certificates Only':       ['Dashboard', 'Certificates'],
  'Incidents Only':          ['Dashboard', 'Incidents'],
  'View Only':               ['Dashboard'],
};
const ALL_PERMS = ['Dashboard', 'Records', 'Certificates', 'Requests', 'Incidents', 'Audit', 'Users', 'Settings'];

let userRoleFilter = 'all';
let userStatusFilter = 'all';
let userSearch = '';

async function adminRequest(url, options = {}) {
  const { liveContext, ...requestOptions } = options;
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...requestOptions,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...csrfRequestHeaders(), ...requestOptions.headers },
  });
  handleWorkspaceLiveAccess(response, Boolean(liveContext), liveContext);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.errors ? Object.values(payload.errors).flat()[0] : payload.message || 'The request could not be completed. Please try again.');
  }
  return payload;
}

async function reloadUsers({ background = false } = {}) {
  const liveContext = background ? { app: document.getElementById('app'), url: window.location.href } : null;
  const container = document.getElementById('users-list-container');
  try {
    const payload = await adminRequest('/admin/users', { signal: background ? window.SiteLiveUpdates?.signal : undefined, liveContext });
    if (!acceptWorkspaceSnapshot('users', payload, background, liveContext)) return;
    USERS.splice(0, USERS.length, ...payload.users);
    renderUsers();
  } catch (error) {
    if (background) return;
    if (container) container.innerHTML = `<div class="card">${workspaceError(error, 'reloadUsers()')}</div>`;
    markStatsUnavailable(['usr-total', 'usr-active', 'usr-suspended', 'usr-no-2fa']);
  }
}

/** Role names as personnel see them elsewhere in the workspace (account menu, exports). */
function staffRoleLabel(user) {
  if (user.is_super_admin) return 'Super Admin';
  return { captain: 'Barangay Captain', admin: 'Barangay Admin', staff: 'Barangay Staff', viewer: 'View only' }[user.role] || user.role;
}

function staffRoleKey(user) {
  return user.is_super_admin ? 'super_admin' : user.role;
}

function setUserStat(id, value) {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = value;
  element.closest?.('.user-kpi')?.classList.toggle('is-zero', value === 0);
}

function renderUsers() {
  const container = document.getElementById('users-list-container');
  if (!container) return;
  const users = USERS.filter(user =>
    (userRoleFilter === 'all' || staffRoleKey(user) === userRoleFilter) &&
    (userStatusFilter === 'all' || (userStatusFilter === 'active' ? user.is_active : !user.is_active)) &&
    (!userSearch || `${user.name} ${user.email} ${user.role} ${staffRoleLabel(user)} ${adminText(staffRoleLabel(user))}`.toLowerCase().includes(userSearch))
  );
  setUserStat('usr-total', USERS.length);
  setUserStat('usr-active', USERS.filter(user => user.is_active).length);
  setUserStat('usr-suspended', USERS.filter(user => !user.is_active).length);
  setUserStat('usr-no-2fa', USERS.filter(user => user.is_active && !user.two_factor_confirmed_at).length);
  const summary = document.getElementById('users-result-count');
  if (summary) summary.textContent = adminText(users.length === 1 ? ':count account shown' : ':count accounts shown', { count: users.length });
  const currentUserId = Number(window.AUTHENTICATED_USER?.id);
  container.innerHTML = users.length ? users.map(user => {
    const id = Number(user.id);
    const name = escapeText(user.name);
    const isSelf = id === currentUserId;
    const canChangeAccess = !isSelf && !user.is_super_admin;
    const canEdit = canEditUserAccount(user);
    return `
    <article class="user-card ${user.is_active ? '' : 'suspended'}" data-user-card-id="${id}">
      <div class="user-avatar-lg user-avatar-${escapeText(staffRoleKey(user))}" aria-hidden="true">${escapeText(initials(user.name))}</div>
      <div class="user-info">
        <h3 class="user-name"><button type="button" class="user-card-open" onclick="openUserDetails(${id})" aria-label="${escapeText(adminText('View account details for :name', { name: user.name }))}"><span data-no-admin-translate>${name}</span></button>${isSelf ? `<span class="user-self-tag">${escapeText(adminText('You'))}</span>` : ''}</h3>
        <div class="user-role-tag" data-no-admin-translate>${escapeText(user.email)}</div>
        <div class="user-badges">
          <span class="badge user-role-badge user-role-${escapeText(staffRoleKey(user))}">${escapeText(adminText(staffRoleLabel(user)))}</span>
          ${workspaceBadge(user.is_active ? 'Active' : 'Suspended', user.is_active ? 'green' : 'red')}
          ${workspaceBadge(user.two_factor_confirmed_at ? '2FA enabled' : '2FA not configured', user.two_factor_confirmed_at ? 'gray' : 'amber')}
        </div>
      </div>
      <div class="user-actions">
        ${canEdit ? `<button type="button" class="btn" onclick="event.stopPropagation();openEditUser(${id})" aria-label="${escapeText(adminText('Edit account of :name', { name: user.name }))}">Edit</button>` : ''}
        ${canChangeAccess ? `<button type="button" class="btn ${user.is_active ? 'user-action-suspend' : 'user-action-activate'}" onclick="event.stopPropagation();setUserActive(${id}, ${!user.is_active})" aria-label="${escapeText(adminText(user.is_active ? 'Suspend :name' : 'Activate :name', { name: user.name }))}">${user.is_active ? 'Suspend' : 'Activate'}</button><button type="button" class="btn btn-danger" onclick="event.stopPropagation();deleteUser(${id})" aria-label="${escapeText(adminText('Delete account of :name', { name: user.name }))}">Delete</button>` : ''}
      </div>
    </article>`;
  }).join('') : `<div class="card">${workspaceState('No accounts match your filters.')}</div>`;
}

/** User KPI cards count every personnel account, so search and role are cleared before the status filter is applied. */
function showUserKpi(status) {
  const set = (id, value) => { const element = document.getElementById(id); if (element) element.value = value; };
  set('user-search', '');
  set('user-role-filter', 'all');
  set('user-status-filter', status);
  filterUsers();
  revealKpiResults(document.querySelector('#screen-users .user-directory'));
}

function filterUsers() {
  userSearch = document.getElementById('user-search').value.trim().toLowerCase();
  userRoleFilter = document.getElementById('user-role-filter').value;
  userStatusFilter = document.getElementById('user-status-filter').value;
  renderUsers();
}

function openUserDetails(id) {
  const user = USERS.find(item => Number(item.id) === Number(id));
  const fields = document.getElementById('user-details-fields');
  if (!user || !fields) return;

  const cabinet = user.cabinet_access || null;
  const drawerAccessLabels = { none: 'No drawers assigned', drawer_1: 'Drawer 1', drawer_2: 'Drawer 2', all: 'All drawers' };
  const enrollmentLabels = { enrolled: 'Enrolled', pending: 'Pending', not_started: 'Not started' };
  const enrollment = status => (status ? enrollmentLabels[status] || String(status).replaceAll('_', ' ') : 'Not assigned');
  const permissionLabels = new Map([...document.querySelectorAll('[data-staff-permission]')].map(input => [input.dataset.staffPermission, {
    module: input.closest('fieldset')?.querySelector('legend')?.textContent.trim() || input.dataset.staffPermission.split('.')[0],
    action: input.closest('label')?.textContent.trim() || input.dataset.staffPermission,
  }]));
  const permissions = user.staff_permissions;
  const groupedPermissions = new Map();
  if (Array.isArray(permissions)) {
    permissions.filter(item => typeof item === 'string').forEach(item => {
      const { module, action } = permissionLabels.get(item) || { module: item.split('.')[0], action: item.split('.').slice(1).join('.') || item };
      groupedPermissions.set(module, [...(groupedPermissions.get(module) || []), adminText(action)]);
    });
  }
  const permissionText = Array.isArray(permissions)
    ? [...groupedPermissions].map(([module, actions]) => `${adminText(module)}: ${actions.join(', ')}`).join('\n')
    : permissions && typeof permissions === 'object'
      ? Object.entries(permissions).filter(([, enabled]) => Boolean(enabled)).map(([name]) => name.replaceAll('_', ' ')).join(', ')
      : '';
  const sections = [
    ['Account', [
      ['Role', staffRoleLabel(user)],
      ['Account status', user.is_active ? 'Active' : 'Suspended'],
      ['Two-factor authentication', user.two_factor_confirmed_at ? 'Enabled' : 'Not configured'],
      ['Created', user.created_at ? new Date(user.created_at).toLocaleString() : 'Not available'],
    ]],
    ['Staff access', [
      ['Assigned operations', user.role === 'staff' || user.is_super_admin ? (permissionText || 'No operations assigned') : 'Role defaults'],
    ]],
    ['Smart cabinet', [
      ['Cabinet access', cabinet ? (cabinet.is_active ? 'Enabled' : 'Disabled') : 'Not assigned'],
      ['Drawer access', drawerAccessLabels[cabinet?.drawer_access] || 'Not assigned'],
      ['RFID enrollment', enrollment(cabinet?.rfid_enrollment_status)],
      ['Face enrollment', enrollment(cabinet?.face_enrollment_status)],
      ['Raspberry Pi employee ID', cabinet?.rpi_employee_id || 'Not linked'],
    ]],
  ];
  document.getElementById('user-details-title').textContent = user.name;
  document.getElementById('user-details-subtitle').textContent = user.email;
  fields.innerHTML = sections.map(([heading, values]) => `<section class="user-detail-section"><h3>${escapeText(adminText(heading))}</h3><dl class="user-detail-section-grid">${values.map(([label, value]) => `<div class="user-detail-field${label === 'Assigned operations' ? ' is-wide' : ''}"><dt>${escapeText(adminText(label))}</dt><dd>${escapeText(adminText(String(value ?? 'Not available')))}</dd></div>`).join('')}</dl></section>`).join('');
  const editButton = document.getElementById('user-details-edit');
  if (editButton) {
    editButton.hidden = !canEditUserAccount(user);
    editButton.onclick = () => { closeModal('modal-user-details'); openEditUser(Number(user.id)); };
  }
  openModal('modal-user-details');
}

function toggleUserCabinetFields() {
  const enabled = document.getElementById('adduser-cabinet-access').checked;
  const fields = document.getElementById('adduser-cabinet-fields');
  const rpiId = document.getElementById('adduser-rpi-id');

  fields.style.display = enabled ? 'block' : 'none';
  rpiId.required = enabled;
}

/**
 * Password guidance on the user account form. Only the length is enforced (SaveUserRequest: 12 or more characters);
 * the other lines are recommendations and never block saving. The password value itself is only measured here,
 * never logged or stored.
 */
/** The staff password policy (Password::defaults() in AppServiceProvider), using Laravel's own patterns. */
const PASSWORD_RULES = {
  length: value => [...value].length >= 12,
  uppercase: value => /\p{Lu}/u.test(value),
  lowercase: value => /\p{Ll}/u.test(value),
  number: value => /\p{N}/u.test(value),
  symbol: value => /\p{Z}|\p{S}|\p{P}/u.test(value),
};

function updatePasswordGuidance() {
  const value = document.getElementById('adduser-password')?.value || '';
  document.querySelectorAll('#adduser-password-guidance [data-password-rule]').forEach(item => {
    const met = value !== '' && Boolean(PASSWORD_RULES[item.dataset.passwordRule]?.(value));
    item.classList.toggle('is-met', met);
    item.dataset.state = value === '' ? 'idle' : (met ? 'met' : 'unmet');
  });
}

/** New accounts need a password; an edit keeps the current one unless a new one is typed. */
function setPasswordGuidanceMode(editing) {
  document.getElementById('adduser-pass-label').textContent = adminText(editing
    ? 'Leave blank to keep the current password. A new password must meet every requirement below.'
    : 'Required. The password must meet every requirement below.');
  updatePasswordGuidance();
}

function openAddUser() {
  ['adduser-edit-id', 'adduser-name', 'adduser-email', 'adduser-password', 'adduser-rpi-id']
    .forEach(id => document.getElementById(id).value = '');

  document.getElementById('adduser-role').value = 'staff';
  document.getElementById('adduser-status').value = 'active';
  lockUserCredentials(null);
  document.getElementById('adduser-password').required = true;
  setPasswordGuidanceMode(false);
  showUserResetLink(null);

  document.getElementById('adduser-cabinet-access').checked = false;
  document.getElementById('adduser-enrollment-status').style.display = 'none';

  toggleUserCabinetFields();

  setStaffAssignments([]);
  document.getElementById('staff-access-preset').value = '';
  showStaffPresetDescription('');
  toggleStaffAssignmentFields();
  document.getElementById('adduser-role').querySelectorAll('option:not([value=staff])').forEach(option => { option.disabled = true; option.hidden = true; });
  document.getElementById('adduser-modal-title').textContent = 'New user account';
  openModal('modal-adduser');
}

/** Only a Super Admin may change a Super Admin account; the server refuses everyone else (403). */
function canEditUserAccount(user) {
  return !user.is_super_admin || Boolean(window.AUTHENTICATED_USER?.is_super_admin);
}

/** The reset link goes to an existing, active account the viewer may edit; a Super Admin only sends one to themselves. */
function showUserResetLink(user) {
  const row = document.getElementById('adduser-reset-link-row');
  if (!row) return;
  row.hidden = !user || !user.is_active || (Boolean(user.is_super_admin) && Number(user.id) !== Number(window.AUTHENTICATED_USER?.id));
}

async function sendUserPasswordResetLink(button) {
  const id = Number(document.getElementById('adduser-edit-id')?.value || 0);
  if (!id || button.disabled) return;
  button.disabled = true;
  if (!(await confirmAction('Email this person a password reset link? They will choose a new password themselves; their current password keeps working until they do.', { title: 'Send password reset link', confirmLabel: 'Send link' }))) {
    button.disabled = false;
    return;
  }
  try {
    const result = await adminRequest(`/admin/users/${id}/password-reset-link`, { method: 'POST', body: JSON.stringify({}) });
    showToast(result.message, 'green');
  } catch (error) {
    showToast(error.message, 'red');
  } finally {
    button.disabled = false;
  }
}

/** Another Super Admin's email and password change only through that person, the reset link or the server command. */
function lockUserCredentials(user) {
  const locked = Boolean(user?.is_super_admin) && Number(user.id) !== Number(window.AUTHENTICATED_USER?.id);
  const email = document.getElementById('adduser-email');
  const password = document.getElementById('adduser-password');
  if (email) email.readOnly = locked;
  if (password) { password.disabled = locked; if (locked) password.value = ''; }
  const note = document.getElementById('adduser-credential-lock');
  if (note) note.hidden = !locked;
  // A locked password field has nothing to type, so its guidance is hidden too.
  ['adduser-pass-label', 'adduser-password-guidance'].forEach(id => { const element = document.getElementById(id); if (element) element.hidden = locked; });
}

function openEditUser(id) {
  const user = USERS.find(item => item.id === id);
  if (!user || !canEditUserAccount(user)) return;

  const cabinetAccess = user.cabinet_access || null;

  document.getElementById('adduser-edit-id').value = user.id;
  document.getElementById('adduser-name').value = user.name;
  document.getElementById('adduser-email').value = user.email;
  document.getElementById('adduser-role').querySelectorAll('option').forEach(option => {
    option.disabled = user.is_super_admin
      ? option.value !== 'admin'
      : !['staff', 'captain', user.role].includes(option.value);
    option.hidden = option.disabled;
  });
  document.getElementById('adduser-role').value = user.role;
  setStaffAssignments(user.staff_permissions || []);
  document.getElementById('staff-access-preset').value = '';
  showStaffPresetDescription('');
  toggleStaffAssignmentFields();
  document.getElementById('adduser-status').value = user.is_active ? 'active' : 'suspended';
  document.getElementById('adduser-password').value = '';
  document.getElementById('adduser-password').required = false;
  setPasswordGuidanceMode(true);
  lockUserCredentials(user);
  showUserResetLink(user);

  document.getElementById('adduser-cabinet-access').checked =
    Boolean(cabinetAccess?.is_active);

  document.getElementById('adduser-rpi-id').value =
    cabinetAccess?.rpi_employee_id || '';

  toggleUserCabinetFields();

  const enrollmentStatus = document.getElementById('adduser-enrollment-status');

  if (cabinetAccess) {
    document.getElementById('adduser-rfid-status').textContent =
      cabinetAccess.rfid_enrollment_status === 'enrolled'
        ? 'Enrolled'
        : 'Not enrolled';

    document.getElementById('adduser-face-status').textContent =
      cabinetAccess.face_enrollment_status === 'enrolled'
        ? 'Enrolled'
        : 'Not enrolled';

    enrollmentStatus.style.display = 'block';
  } else {
    enrollmentStatus.style.display = 'none';
  }

  document.getElementById('adduser-modal-title').textContent = 'Edit user account';
  openModal('modal-adduser');
}

async function saveNewUser() {
  const id = document.getElementById('adduser-edit-id').value;
  const editedUser = USERS.find(user => Number(user.id) === Number(id));
  const cabinetAccess = document.getElementById('adduser-cabinet-access').checked;

  const payload = {
    name: document.getElementById('adduser-name').value.trim(),
    email: document.getElementById('adduser-email').value.trim(),
    role: document.getElementById('adduser-role').value,
    is_active: document.getElementById('adduser-status').value === 'active',
    password: document.getElementById('adduser-password').value || null,
    smart_cabinet_access: cabinetAccess,
    rpi_employee_id: cabinetAccess
      ? document.getElementById('adduser-rpi-id').value.trim()
      : null,
  };

  if (payload.role === 'staff' || editedUser?.is_super_admin) payload.staff_permissions = [...document.querySelectorAll('[data-staff-permission]:checked')].map(input => input.dataset.staffPermission);
  else if (payload.role === 'captain') payload.staff_permissions = [...document.querySelectorAll('[data-staff-permission^="vawc."]:checked')].map(input => input.dataset.staffPermission);
  const button = document.getElementById('adduser-save-btn');
  button.disabled = true;

  try {
    const result = await adminRequest(
      id ? `/admin/users/${id}` : '/admin/users',
      {
        method: id ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      }
    );

    closeModal('modal-adduser');
    showToast(result.message, 'green');
    await reloadUsers();
  } catch (error) {
    showToast(error.message, 'red');
  } finally {
    button.disabled = false;
  }
}

async function setUserActive(id, active) {
  const user = USERS.find(item => item.id === id);

  if (
    !user ||
    !(await confirmAction(active
      ? adminText('Reactivate :name? They can sign in again with their existing role and access.', { name: user.name })
      : adminText('Suspend :name? They will be signed out and cannot sign in until an administrator reactivates the account. Their records and history are kept.', { name: user.name }), { title: active ? 'Reactivate account' : 'Suspend account', confirmLabel: active ? 'Reactivate' : 'Suspend', danger: !active }))
  ) {
    return;
  }

  const cabinetAccess = user.cabinet_access || null;

  try {
    const result = await adminRequest(`/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: user.name,
        email: user.email,
        role: user.role,
        is_active: active,
        password: null,
        smart_cabinet_access: Boolean(cabinetAccess?.is_active),
        rpi_employee_id: cabinetAccess?.rpi_employee_id || null,
      }),
    });

    showToast(result.message, 'green');
    await reloadUsers();
  } catch (error) {
    showToast(error.message, 'red');
  }
}

async function deleteUser(id) {
  const user = USERS.find(item => Number(item.id) === Number(id));

  if (!user || Number(user.id) === Number(window.AUTHENTICATED_USER.id) || user.is_super_admin) {
    return;
  }

  const hasRpiMapping = Boolean(user.cabinet_access?.rpi_employee_id);
  const warning = hasRpiMapping
    ? 'The account will be removed now. Face and RFID credentials will be removed from the cabinet after the Raspberry Pi processes and confirms the revocation.'
    : 'The account and website access will be removed now. No linked RPi employee ID is available for a face and RFID removal command.';

  const supervisorPassword = await confirmDestructiveAction(`Delete ${user.name} (${user.email})? ${warning} Existing incident, file movement, and audit history will be retained.`, { title: 'Delete user account', confirmLabel: 'Confirm delete', danger: true });
  if (!supervisorPassword) {
    return;
  }

  try {
    const result = await adminRequest(`/admin/users/${user.id}`, { method: 'DELETE', body: JSON.stringify({ super_admin_password: supervisorPassword }) });
    showToast(result.message, 'green');
    await reloadUsers();
  } catch (error) {
    showToast(error.message, 'red');
  }
}

function exportUsers() {
  window.location.href = '/admin/users-export';
}

// ═══════════════════════════════════════
// REQUEST RECORDS — ELIGIBILITY RULES PANEL
// ═══════════════════════════════════════
function renderEligRulesGrid() {
  const grid = document.getElementById('elig-rules-grid');
  if (!grid) return;
  grid.innerHTML = Object.entries(ELIGIBILITY_RULES).map(([id, rule]) => {
    const ct = CERTIFICATE_TYPES.find(c => c.id === id);
    return `<div style="background:var(--bg-glass);border:1px solid var(--border);border-radius:var(--radius-sm);padding:11px 12px;">
      <div style="display:flex;align-items:center;gap:7px;margin-bottom:7px;">
        <span style="font-size:15px;">${ct?.icon || ''}</span>
        <div style="font-size:12px;font-weight:700;color:var(--text-primary);">${rule.label}</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:4px;font-size:11px;">
        <div style="color:${rule.needsGoodStanding ? '#EF4444' : 'var(--text-muted)'};">${rule.needsGoodStanding ? ' Requires clean record (no blotter)' : ' No clean record required'}</div>
        <div style="color:${rule.oneTimeOnly ? '#F59E0B' : 'var(--text-muted)'};">${rule.oneTimeOnly ? ' One-time only per resident' : ' Can be requested multiple times'}</div>
        <div style="color:${rule.requiresActive ? 'var(--green-500)' : 'var(--text-muted)'};"> Active resident status required</div>
        <div style="color:var(--text-muted);margin-top:3px;">Fee: <strong style="color:var(--text-primary);">${escapeText(certificateFeeText(ct?.label || rule.label))}</strong> | Processing: ${ct?.days || '—'}</div>
      </div>
    </div>`;
  }).join('');
}

function toggleEligRules() {
  const panel = document.getElementById('elig-rules-panel');
  const chevron = document.getElementById('elig-rules-chevron');
  if (!panel) return;
  const visible = panel.style.display !== 'none';
  panel.style.display = visible ? 'none' : 'block';
  if (chevron) chevron.textContent = visible ? 'Show' : 'Hide';
  document.getElementById('elig-rules-toggle')?.setAttribute('aria-expanded', String(!visible));
  if (!visible) renderEligRulesGrid();
}

// ═══════════════════════════════════════
// OVERRIDE renderCertRequests to use kanban
// ═══════════════════════════════════════
function renderCertRequests(filter = '') {
  renderCertKanban(filter);
  if (typeof refreshDashboardStats === 'function') refreshDashboardStats();
}

// ═══════════════════════════════════════
// REAL-TIME AUDIT LOG AUTO-REFRESH
// ═══════════════════════════════════════
let auditRefreshTimer = null;

function startAuditAutoRefresh() {
  if (auditRefreshTimer !== null) return;

  auditRefreshTimer = setInterval(() => {
    if (!document.hidden && !window.SiteLiveUpdates?.isPaused() && document.getElementById('screen-audit')?.classList.contains('active')) {
      void reloadAuditLog({ background: true });
    }
  }, 15000);
}

// ═══════════════════════════════════════
// ENHANCED launchApp
// ═══════════════════════════════════════
const _origLaunch = launchApp;
function showPersonnelLoginGreeting() {
  if (window.PERSONNEL_LOGIN_GREETING !== true) return;
  window.PERSONNEL_LOGIN_GREETING = false;
  showToast(`Welcome back, ${currentUserName}!`, 'green');
}

function launchApp(name = 'Staff', role = 'Staff') {
  currentUserName = name || 'Staff';
  currentUserRole = role || 'Staff';
  const dbUser = USERS.find(u => u.name === currentUserName || u.role === currentUserRole);
  const roleAccessMap = {
    'admin': window.AUTHENTICATED_USER?.is_administrator || window.AUTHENTICATED_USER?.is_super_admin ? 'Full Access' : 'Staff Access',
    'captain': 'Full Access',
    'staff': 'Staff Access',
    'Super Administrator': 'Full',
    'Barangay Captain': 'Full',
    'Barangay Secretary': 'Full',
    'Records Officer': 'Records & Certs',
    'Barangay Clerk': 'Certificates Only',
    'Tanod Captain': 'Incidents Only',
    'Data Encoder': 'Records Only',
  };
  currentUserAccess = dbUser?.access || roleAccessMap[currentUserRole] || 'View Only';
  document.getElementById('login-screen').style.display = 'none';
  const app = document.getElementById('app');
  app.classList.add('visible');
  applyAccessControl(currentUserAccess);
  const userNameEl = document.getElementById('sidebar-user-name');
  const userAvatarEl = document.getElementById('sidebar-user-avatar');
  const topAvatarEl = document.querySelector('.topbar-avatar');
  if (userNameEl) userNameEl.textContent = currentUserName;
  if (userAvatarEl) userAvatarEl.textContent = initials(currentUserName);
  if (topAvatarEl) topAvatarEl.textContent = initials(currentUserName);
  const dashboardRefreshButton = document.querySelector('#screen-dashboard .dashboard-refresh-actions > .btn');
  if (dashboardRefreshButton) {
    dashboardRefreshButton.onclick = () => refreshDashboardFromButton(dashboardRefreshButton);
  }
  refreshPopulationStats();
  runCounters();
  renderResidentsTable();
  renderCertKanban();
  renderCertTypesList();
  if (window.AUTHENTICATED_USER?.is_administrator || window.AUTHENTICATED_USER?.is_super_admin) renderAuditLog();
  if (window.AUTHENTICATED_USER?.is_administrator || window.AUTHENTICATED_USER?.is_super_admin) void reloadUsers();
  if (hasStaffPermission('dashboard.view')) void refreshDashboardStats();
  if (hasStaffPermission('incidents.view') || hasStaffPermission('vawc.view')) void loadIncidents();
  renderDemographics();
  renderDashPurokBreakdown();
  renderNotifications();
  updateNotifBadge();
  startClock();
  startAuditAutoRefresh();
  populateEligResidentDropdown(null);
  addLiveAuditEntry('', 'auth', 'Login - Credentials', `System login - ${currentUserRole} access granted`, currentUserName);
  showPersonnelLoginGreeting();
}

// ═══════════════════════════════════════
// ENGLISH TRANSLATIONS for JS-generated text
// ═══════════════════════════════════════
const SENIOR_PAGE_SIZE = 10;
let seniorCurrentPage = 1;

function changeSeniorPage(page) {
  seniorCurrentPage = page;
  renderSeniorList();
}

function renderSeniorList() {
  const container = document.getElementById('senior-citizens-list');
  if (!container) return;
  const seniors = Array.isArray(DEMOGRAPHIC_SUMMARY?.senior_residents)
    ? DEMOGRAPHIC_SUMMARY.senior_residents.map(resident => ({
        id: resident.resident_number,
        name: resident.full_name,
        dob: resident.date_of_birth,
        purok: resident.purok,
        status: resident.status === 'active' ? 'Active' : 'Inactive',
        age: resident.age
      }))
    : RESIDENTS.filter(r => isSenior(r.dob));
  const countEl = document.getElementById('demo-senior-count');
  if (countEl) countEl.textContent = Number(DEMOGRAPHIC_SUMMARY?.seniors ?? seniors.length).toLocaleString();
  // Staff with population statistics only get the count; names and birth dates need Resident Records access.
  if (DEMOGRAPHIC_SUMMARY && DEMOGRAPHIC_SUMMARY.senior_residents === null) {
    container.innerHTML = `<div class="resident-table-message">${escapeText(adminText('Senior citizen names are in Resident Records. Your access shows the count only.'))}</div>`;
    renderPager('senior-citizens-pagination', { total: 0 });
    return;
  }
  if (seniors.length === 0) {
    container.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:20px;">No registered senior citizens.</div>';
    renderPager('senior-citizens-pagination', { total: 0 });
    return;
  }
  const lastPage = Math.max(1, Math.ceil(seniors.length / SENIOR_PAGE_SIZE));
  seniorCurrentPage = Math.min(seniorCurrentPage, lastPage);
  const pageSeniors = seniors.slice((seniorCurrentPage - 1) * SENIOR_PAGE_SIZE, seniorCurrentPage * SENIOR_PAGE_SIZE);
  renderPager('senior-citizens-pagination', { page: seniorCurrentPage, lastPage, total: seniors.length, perPage: SENIOR_PAGE_SIZE, noun: ['senior citizen', 'senior citizens'], loader: 'changeSeniorPage' });
  container.innerHTML = `
    <table class="tbl" data-num-cols="3">
      <thead><tr><th>Resident ID</th><th>Full Name</th><th>Age</th><th>Date of Birth</th><th>Zone / Purok</th><th>Status</th><th>Classification</th></tr></thead>
      <tbody>${pageSeniors.map(r => {
        const age = Number(r.age ?? calcAge(r.dob));
        return `<tr>
          <td><span style="font-family:var(--font-mono);font-size:10.5px;color:var(--blue-400);">${escapeText(r.id)}</span></td>
          <td><strong style="color:var(--text-primary);">${escapeText(r.name)}</strong></td>
          <td><span style="font-weight:700;color:var(--senior-color);font-size:14px;">${age}</span></td>
          <td style="font-size:11.5px;">${r.dob}</td>
          <td>${escapeText(r.purok)}</td>
          <td><span class="badge ${r.status === 'Active' ? 'badge-green' : 'badge-red'}">${escapeText(r.status)}</span></td>
          <td><span class="badge badge-senior"> Senior Citizen</span></td>
        </tr>`;
      }).join('')}</tbody>
    </table>${Number(DEMOGRAPHIC_SUMMARY?.seniors ?? 0) > seniors.length ? '<p class="senior-register-note">This register lists the first 100 senior citizens by surname. Open Resident Records and choose Senior Citizens to see everyone.</p>' : ''}`;
}

// Override openViewResident for English
function legacyEnglishOpenViewResident(id) {
  currentViewResidentId = id;
  const r = RESIDENTS.find(x => x.id === id);
  if (!r) return;
  const rs = RESIDENT_STATUS[id];
  const age = calcAge(r.dob);
  const senior = age >= 60;
  const blotterHtml = rs?.blotter
    ? `<div style="grid-column:1/-1;background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.3);border-radius:var(--radius-sm);padding:10px 12px;font-size:12px;"><strong style="color:#FCA5A5;"> Blotter Record:</strong><div style="color:var(--text-muted);margin-top:4px;">${rs.blotterDetails.join('<br>')}</div></div>`
    : `<div style="grid-column:1/-1;background:var(--green-dim);border:1px solid var(--border-green);border-radius:var(--radius-sm);padding:8px 12px;font-size:12px;color:var(--green-500);"> No blotter record — Good Standing</div>`;
  const sg = [];
  if (senior) sg.push('<span class="badge badge-senior"> Senior Citizen</span>');
  (r.specialGroups || []).forEach(g => sg.push(`<span class="badge badge-blue">${g}</span>`));
  document.getElementById('view-resident-content').innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
      <div class="form-group"><div class="form-label">Resident ID</div><div style="font-family:var(--font-mono);color:var(--blue-400);">${r.id}</div></div>
      <div class="form-group"><div class="form-label">Status</div>
        <span class="badge ${r.status === 'Active' ? 'badge-green' : 'badge-red'}">${r.status}</span>
        ${sg.join(' ')}
      </div>
      <div class="form-group"><div class="form-label">Full Name</div><div style="color:var(--text-primary);font-weight:600;">${r.name}</div></div>
      <div class="form-group"><div class="form-label">Date of Birth</div><div>${r.dob}</div></div>
      <div class="form-group"><div class="form-label">Age</div><div style="font-size:18px;font-weight:800;color:${senior ? 'var(--senior-color)' : 'var(--text-primary)'};">${age} years old</div></div>
      <div class="form-group"><div class="form-label">Gender</div><div>${r.gender}</div></div>
      <div class="form-group"><div class="form-label">Civil Status</div><div>${r.civil}</div></div>
      <div class="form-group"><div class="form-label">Zone / Purok</div><div>${r.purok}</div></div>
      <div class="form-group"><div class="form-label">Household No.</div><div>${r.household || 'Not assigned'}</div></div>
      <div class="form-group"><div class="form-label">Special Groups</div><div>${sg.length ? sg.join(' ') : 'None'}</div></div>
      <div class="form-group"><div class="form-label">Contact</div><div>${r.contact}</div></div>
      <div class="form-group"><div class="form-label">Residency Type</div><div>${r.type}</div></div>
      ${blotterHtml}
    </div>`;
  openModal('modal-view-resident');
}

// Override checkEligibility for English messages
function checkEligibility(residentId, certId) {
  const resident = RESIDENTS.find(r => r.id === residentId);
  const status = RESIDENT_STATUS[residentId];
  const rule = ELIGIBILITY_RULES[certId];
  if (!resident || !status || !rule) return { eligible: false, reasons: ['Resident or document not found.'] };
  const reasons = [];
  let eligible = true;
  if (rule.requiresActive && resident.status !== 'Active') { eligible = false; reasons.push(' Resident is not active.'); }
  if (rule.needsGoodStanding) {
    // Check blotter flag on resident record
    if (status.blotter) {
      eligible = false;
      const blotterList = status.blotterDetails?.length ? status.blotterDetails.map(b => `• ${b}`).join('<br>') : '(walang detalye)';
      reasons.push(` ${adminText('Naka-blotter ang residente:')}<br>${blotterList}`);
    }
    // Check good_standing flag
    if (!status.goodStanding) {
      eligible = false;
      reasons.push(` Hindi nasa mabuting kalagayan (good standing) ang residente.`);
    }
    // Check incident reports — resident named as complainee (Ine-reklamo)
    const nameLower = resident.name.trim().toLowerCase();
    const blotterIncidents = (typeof INCIDENTS !== 'undefined' ? INCIDENTS : []).filter(inc =>
      inc.complainee && inc.complainee.trim().toLowerCase() === nameLower
    );
    if (blotterIncidents.length > 0) {
      eligible = false;
      const list = blotterIncidents.map(i => `• ${i.type} — ${i.date} (${i.id})`).join('<br>');
      reasons.push(` Nakasangkot sa ${blotterIncidents.length} incident report bilang ine-reklamo:<br>${list}`);
    }
    if (eligible) reasons.push(' Nasa mabuting kalagayan. Walang blotter records.');
  }
  if (rule.oneTimeOnly) {
    const prev = REQUEST_RECORDS.filter(r => r.residentId === residentId && r.certId === certId && r.status === 'Completed');
    if (prev.length > 0) { eligible = false; reasons.push(` One-time only. Previously obtained on: ${prev[0].date}.`); }
  }
  if (resident.status === 'Active') reasons.push(' Active resident status confirmed.');
  return { eligible, reasons, resident, rule, status };
}

function legacyEnglishRunEligibilityCheck() {
  const residentId = document.getElementById('elig-resident-select').value;
  const certId = document.getElementById('elig-doc-select').value;
  if (!residentId || !certId) { showToast('Please select a resident and document type.', 'red'); return; }
  const result = checkEligibility(residentId, certId);
  const resultEl = document.getElementById('elig-result');
  const proceedBtn = document.getElementById('elig-proceed-btn');
  const color = result.eligible ? 'var(--green-500)' : '#EF4444';
  const bg = result.eligible ? 'var(--green-dim)' : 'rgba(239,68,68,0.06)';
  const border = result.eligible ? 'var(--border-green)' : 'rgba(239,68,68,0.3)';
  const headline = result.eligible ? ' ELIGIBLE — Document can be issued' : ' NOT ELIGIBLE — Request is blocked';
  resultEl.style.display = 'block';
  resultEl.innerHTML = `
    <div style="background:${bg};border:1px solid ${border};border-radius:var(--radius);padding:14px;margin-bottom:12px;">
      <div style="font-weight:700;color:${color};font-size:13px;margin-bottom:8px;">${headline}</div>
      <div style="font-size:12.5px;color:var(--text-secondary);"><strong style="color:var(--text-primary);">Resident:</strong> ${result.resident?.name} (${result.resident?.id}) — ${calcAge(result.resident?.dob)} yrs old</div>
      <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px;"><strong style="color:var(--text-primary);">Document:</strong> ${result.rule?.label}</div>
      <div style="display:flex;flex-direction:column;gap:6px;">${result.reasons.map(r => `<div style="font-size:12px;color:var(--text-secondary);line-height:1.5;">${r}</div>`).join('')}</div>
    </div>`;
  proceedBtn.style.display = result.eligible ? 'block' : 'none';
  currentEligResidentId = residentId;
  addLiveAuditEntry('', 'cert', 'Eligibility Check', `${result.resident?.name} — ${result.rule?.label} — ${result.eligible ? 'ELIGIBLE' : 'NOT ELIGIBLE'}`, currentUserName || 'Staff');
}

// Real-time audit log integration for key actions
const _origSaveResident = saveResident;
function legacyEnglishSaveResident() {
  const name = document.getElementById('res-name')?.value?.trim();
  const lastName = document.getElementById('res-lastname')?.value?.trim();
  const dob = document.getElementById('res-dob')?.value;
  const editId = document.getElementById('res-edit-id')?.value;
  if (!name || !dob) { showToast('Please fill in required fields.', 'red'); return; }
  const fullName = (name + (lastName ? ' ' + lastName : '')).trim();
  const contact = document.getElementById('res-contact')?.value || '';
  const gender = document.getElementById('res-gender')?.value || 'Male';
  const civil = document.getElementById('res-civil')?.value || 'Single';
  const purok = document.getElementById('res-purok')?.value || 'Purok 1 - Sampaguita';
  const type = document.getElementById('res-type')?.value || 'Homeowner';
  const address = document.getElementById('res-address')?.value || '';
  const specialGroups = getCheckedSpecialGroups();

  if (editId) {
    const resident = RESIDENTS.find(x => x.id === editId);
    if (!resident) { showToast('Resident not found.', 'red'); return; }
    const oldPurok = resident.purok;
    Object.assign(resident, { name: fullName, dob, contact, gender, civil, purok, type, address, specialGroups });
    if (oldPurok !== purok) {
      const oldZone = PUROK_DATA.find(p => p.key === oldPurok);
      const newZone = PUROK_DATA.find(p => p.key === purok);
      if (oldZone && oldZone.total > 0) oldZone.total -= 1;
      if (newZone) newZone.total += 1;
    }
    addLiveAuditEntry('', 'record', 'Resident Record Updated', `${fullName} - ${editId}`, currentUserName || 'Staff');
    showToast(`Resident updated: ${fullName}`, 'green');
  } else {
    const newId = 'ANB-IG-' + String(RESIDENTS.length + 1).padStart(4, '0');
    const household = 'HH-' + String(1200 + RESIDENTS.length + 1).padStart(4, '0');
    RESIDENTS.push({ id: newId, name: fullName, purok, dob, gender, civil, contact, status: 'Active', household, type, address, specialGroups });
    RESIDENT_STATUS[newId] = { blotter: false, blotterDetails: [], goodStanding: true, notes: '' };
    const zone = PUROK_DATA.find(p => p.key === purok);
    if (zone) zone.total += 1;
    addLiveAuditEntry('', 'record', 'New Resident Registered', `${newId} - ${fullName}`, currentUserName || 'Staff');
    showToast(`Resident registered: ${fullName} (${newId})`, 'green');
  }
  closeModal('modal-resident');
  refreshPopulationStats();
  renderResidentsTable();
  renderDemographics();
  renderDashPurokBreakdown();
  populateEligResidentDropdown(null);
}

/** Only the newest incident list request may render; a slower earlier one must not overwrite it. */
let incidentLoadVersion = 0;

async function loadIncidents(page = 1, { background = false } = {}) {
  const liveContext = background ? { app: document.getElementById('app'), url: window.location.href } : null;
  const tbody = document.getElementById('incidents-tbody');
  if (!tbody) return;
  const version = ++incidentLoadVersion;
  if (!background) tbody.innerHTML = workspaceStateRow(8, 'Loading incident reports...', 'loading');
  const query = new URLSearchParams({ page: String(page), per_page: '15' });
  const search = document.getElementById('incident-search')?.value.trim();
  const status = document.getElementById('incident-status-filter')?.value;
  const severity = document.getElementById('incident-severity-filter')?.value;
  if (search) query.set('search', search);
  if (status) query.set('status', status);
  if (severity) query.set('severity', severity);
  if (incidentProtectionOrderFilter) query.set('protection_order', '1');
  for (const [id, parameter] of [['incident-date-from', 'date_from'], ['incident-date-to', 'date_to'], ['incident-assignee-filter', 'assigned_to']]) {
    const value = document.getElementById(id)?.value;
    if (value) query.set(parameter, value);
  }

  try {
    const response = await fetch(`/staff/incidents?${query}`, { signal: background ? window.SiteLiveUpdates?.signal : undefined, credentials: 'same-origin', headers: { 'Accept': 'application/json' } });
    handleWorkspaceLiveAccess(response, background, liveContext);
    const payload = await response.json();
    if (version !== incidentLoadVersion) return;
    if (!response.ok) throw new Error(payload?.message || 'Hindi ma-load ang incident reports.');
    if (!acceptWorkspaceSnapshot('incidents', payload, background, liveContext)) return;
    INCIDENTS.splice(0, INCIDENTS.length, ...(payload.data || []));
    incidentCurrentPage = Number(payload.current_page || 1);
    incidentLastPage = Number(payload.last_page || 1);
    renderIncidents(payload.total || 0);
    updateIncidentSummary(payload.summary || {});
  } catch (error) {
    if (background) return;
    if (version !== incidentLoadVersion) return;
    tbody.innerHTML = workspaceErrorRow(8, error, 'loadIncidents(incidentCurrentPage)');
    markStatsUnavailable(['inc-stat-pending', 'inc-stat-resolved', 'inc-stat-high']);
  }
}

function renderIncidents(total = 0) {
  const tbody = document.getElementById('incidents-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (INCIDENTS.length === 0) {
    tbody.innerHTML = workspaceStateRow(8, 'Walang nakitang incident report.');
  }

  INCIDENTS.forEach(incident => {
    const incidentId = Number(incident.id);
    const severityTone = incident.severity === 'high' ? 'red' : incident.severity === 'medium' ? 'amber' : 'gray';
    const archiveButton = incident.can_archive
      ? `<button type="button" data-action-permission="incidents.archive|vawc.archive" class="btn btn-xs btn-danger-outline" onclick="archiveIncident(${incidentId})">Archive</button>`
      : '';
    // "Nov 2, 2026 3:30 PM" reads better as a date line and a time line than wrapped word by word.
    const [, occurredDate = incident.occurred_at_display, occurredTime = ''] = String(incident.occurred_at_display || '').match(/^(\w{3} \d{1,2}, \d{4}) (.+)$/) || [];
    const row = document.createElement('tr');
    row.className = 'incident-row';
    row.tabIndex = 0;
    row.setAttribute('aria-label', `${incident.incident_number}, ${incident.incident_type}. Open incident details`);
    row.innerHTML = `
      <td class="incident-cell-main"><strong>${escapeText(incident.incident_type)}</strong><span class="resident-number incident-ref" title="${escapeText(incident.incident_number)}">${incidentReferenceMarkup(incident.incident_number)}</span></td>
      <td class="incident-cell-date"><span>${escapeText(occurredDate)}</span><small>${escapeText(occurredTime)}</small></td>
      <td data-no-admin-translate>${escapeText(incident.location)}</td>
      <td data-no-admin-translate>${escapeText(incident.complainant_name)}</td>
      <td${incident.respondent_name ? ' data-no-admin-translate' : ''}>${incident.respondent_name ? escapeText(incident.respondent_name) : '—'}</td>
      <td>${workspaceBadge(incident.severity_label, severityTone)}</td>
      <td>${workspaceBadge(incident.status_label, incidentStatusBadge(incident.status).replace('badge-', ''))}</td>
      <td><div class="resident-actions">
        <button type="button" class="btn btn-xs" onclick="openViewIncident(${incidentId})">View</button>
        ${incident.can_update ? `<button type="button" data-action-permission="incidents.update|vawc.update" class="btn btn-xs" onclick="openEditIncident(${incidentId})">Edit</button>` : ''}
        ${archiveButton}
      </div></td>`;
    // The whole row opens the record; its own buttons keep their actions.
    row.addEventListener('click', event => { if (!event.target.closest('button, a')) openViewIncident(incidentId); });
    row.addEventListener('keydown', event => {
      if (event.target === row && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        openViewIncident(incidentId);
      }
    });
    applyStaffActionVisibility(row);
    tbody.appendChild(row);
  });

  renderPager('incident-pagination', { page: incidentCurrentPage, lastPage: incidentLastPage, total, noun: ['report', 'reports'], loader: 'loadIncidents' });
}

/** Status colours by meaning: new is blue, in progress amber, handed over purple, done green, ended grey. */
function incidentStatusBadge(status) {
  return ({
    open: 'badge-blue', pending: 'badge-blue',
    under_review: 'badge-amber', under_investigation: 'badge-amber',
    referred: 'badge-purple',
    resolved: 'badge-green',
    closed: 'badge-gray', dismissed: 'badge-gray',
  })[status] || 'badge-gray';
}

function updateIncidentSummary(summary) {
  const set = (id, value) => { const element = document.getElementById(id); if (element) element.textContent = Number(value || 0).toLocaleString(); };
  set('inc-stat-pending', summary.pending);
  set('inc-stat-resolved', summary.resolved_this_month);
  set('inc-stat-high', summary.high);
  renderIncidentStatusStrip(summary);
}

/** Current statuses always show; legacy ones only when reports still carry them. */
const INCIDENT_STATUS_CHIPS = [
  ['open', 'Open'], ['under_review', 'Under review'], ['referred', 'Referred'], ['resolved', 'Resolved'], ['closed', 'Closed'],
  ['pending', 'Pending (legacy)'], ['under_investigation', 'Under investigation (legacy)'], ['dismissed', 'Dismissed (legacy)'],
];
let incidentProtectionOrderFilter = false;

/**
 * Report counts per status (over every report the viewer may see, like the cards above). Each chip applies
 * the matching status filter. The protection-order chip exists only when the server sends that count,
 * which it does for staff with VAWC access.
 */
function renderIncidentStatusStrip(summary) {
  const strip = document.getElementById('incident-status-strip');
  if (!strip) return;
  const counts = summary.by_status || {};
  const current = document.getElementById('incident-status-filter')?.value || '';
  const chip = (pressed, onclick, label, count, tone) => `<button type="button" class="incident-status-chip" aria-pressed="${pressed}" onclick="${onclick}">
    <span>${escapeText(label)}</span><span class="badge ${tone}">${Number(count || 0).toLocaleString()}</span></button>`;
  const chips = INCIDENT_STATUS_CHIPS
    .filter(([status], index) => index < 5 || Number(counts[status]) > 0)
    .map(([status, label]) => chip(!incidentProtectionOrderFilter && current === status, `showIncidentKpi('${status}', '')`, label, counts[status], incidentStatusBadge(status)));
  if ('protection_orders' in summary) chips.push(chip(incidentProtectionOrderFilter, 'toggleProtectionOrderIncidents()', 'With a protection order', summary.protection_orders, 'badge-purple'));
  strip.innerHTML = `<span class="incident-status-strip-label">${escapeText('By status')}</span>${chips.join('')}`;
}

/** Show only reports that have a protection order record (VAWC access only), or clear that filter. */
function toggleProtectionOrderIncidents() {
  const set = (id, value) => { const element = document.getElementById(id); if (element) element.value = value; };
  ['incident-search', 'incident-status-filter', 'incident-severity-filter', 'incident-date-from', 'incident-date-to', 'incident-assignee-filter'].forEach(id => set(id, ''));
  incidentProtectionOrderFilter = !incidentProtectionOrderFilter;
  clearTimeout(incidentSearchTimer);
  loadIncidents(1);
  revealKpiResults(document.querySelector('#screen-incidents .incident-filter-bar'));
}

/** Bring a KPI's result list into view without animating when the user prefers reduced motion. */
function revealKpiResults(element) {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  element?.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
}

/**
 * Incident KPI cards: the counts are over every report the user may see, so other filters are cleared and the
 * card's own status (and severity) filter is applied. "active" is the same status set the counts use.
 */
function showIncidentKpi(status, severity) {
  const set = (id, value) => { const element = document.getElementById(id); if (element) element.value = value; };
  ['incident-search', 'incident-date-from', 'incident-date-to', 'incident-assignee-filter'].forEach(id => set(id, ''));
  set('incident-status-filter', status);
  set('incident-severity-filter', severity);
  incidentProtectionOrderFilter = false;
  clearTimeout(incidentSearchTimer);
  loadIncidents(1);
  revealKpiResults(document.querySelector('#screen-incidents .incident-filter-bar'));
}

/** Dashboard "Open Incident Reports" card: open the incident list already narrowed to the reports it counts. */
async function openDashboardIncidents() {
  await showScreen('incidents', findNavItem('incidents'));
  showIncidentKpi('active', '');
}

/**
 * Incident numbers are INC-YYYY- plus a 26-character ULID. Allow one line break after the year and keep the
 * ULID on a single line, instead of breaking anywhere; the copied text stays the full number.
 */
function incidentReferenceMarkup(number) {
  const value = String(number ?? '');
  const match = value.match(/^([A-Z]+-\d{4}-)(.+)$/);
  if (!match) return escapeText(value);
  return `${escapeText(match[1])}<wbr><span class="incident-ref-id">${escapeText(match[2])}</span>`;
}

function filterIncidents() {
  clearTimeout(incidentSearchTimer);
  incidentSearchTimer = setTimeout(() => loadIncidents(1), 250);
}

function openViewIncident(id) {
  const incident = INCIDENTS.find(item => item.id === id);
  if (!incident) return;
  const set = (elementId, value) => { const element = document.getElementById(elementId); if (element) element.textContent = value || '—'; };
  set('view-inc-id', incident.incident_number);
  set('view-inc-type', incident.incident_type);
  set('view-inc-date', incident.occurred_at_display);
  set('view-inc-loc', incident.location);
  set('view-inc-reported', incident.complainant_name);
  set('view-inc-complainee', incident.respondent_name);
  set('view-inc-description', incident.details);
  set('view-inc-severity', incident.severity_label);
  set('view-inc-status', incident.status_label);
  const severityBadge = document.getElementById('view-inc-severity');
  if (severityBadge) severityBadge.className = `badge ${incident.severity === 'high' ? 'badge-red' : incident.severity === 'medium' ? 'badge-amber' : 'badge-gray'}`;
  const statusBadge = document.getElementById('view-inc-status');
  if (statusBadge) statusBadge.className = `badge ${incidentStatusBadge(incident.status)}`;
  const editButton = document.getElementById('view-inc-edit-btn');
  if (editButton) editButton.hidden = !incident.can_update;
  if (editButton) editButton.onclick = () => { closeModal('modal-view-incident'); openEditIncident(id); };
  const attachmentWrapper = document.getElementById('view-inc-attachments-wrap');
  const attachmentList = document.getElementById('view-inc-attachments');
  const attachments = Array.isArray(incident.attachments) ? incident.attachments : [];
  if (attachmentWrapper && attachmentList) {
    attachmentList.innerHTML = attachments.map(attachment => `<a href="${escapeText(attachment.url)}" target="_blank" rel="noopener" class="btn btn-xs">${escapeText(attachment.name)}</a>`).join('');
    attachmentWrapper.style.display = attachments.length ? 'block' : 'none';
  }
  openModal('modal-view-incident');
  if (typeof loadCaseHistory === 'function') void loadCaseHistory(id);
}

async function openEditIncident(id) {
  const incident = INCIDENTS.find(item => item.id === id);
  if (!incident) return;
  const set = (elementId, value) => { const element = document.getElementById(elementId); if (element) element.value = value || ''; };
  set('inc-edit-id', incident.id);
  const typeSelect = document.getElementById('inc-type');
  if (typeSelect && incident.incident_type && ![...typeSelect.options].some(option => option.value === incident.incident_type)) {
    typeSelect.add(new Option(incident.incident_type, incident.incident_type));
  }
  set('inc-type', incident.incident_type);
  if (document.getElementById('inc-sensitive')) document.getElementById('inc-sensitive').checked = incident.is_sensitive;
  set('inc-date', incident.occurred_date);
  set('inc-time', incident.occurred_time);
  set('inc-location', incident.location);
  set('inc-reported', incident.complainant_name === 'Anonymous' ? '' : incident.complainant_name);
  set('inc-complainee', incident.respondent_name);
  set('inc-severity', incident.severity);
  set('inc-details', incident.details);
  set('inc-status', incident.status);
  set('inc-resolution-notes', incident.resolution_notes);
  document.getElementById('inc-status-group').style.display = 'block';
  document.getElementById('inc-attachments').value = '';
  document.getElementById('inc-attachments-preview').innerHTML = '';
  document.getElementById('inc-modal-title').textContent = 'Edit Incident Report';
  document.getElementById('inc-save-button').textContent = 'Save Changes';
  toggleIncidentResolution();
  if (typeof prepareIncidentLinks === 'function') prepareIncidentLinks(incident);
  openModal('modal-incident');
  if (typeof loadCaseStaff === 'function') {
    await loadCaseStaff();
    if (typeof prepareIncidentLinks === 'function') prepareIncidentLinks(incident);
  }
}

async function openAddIncident() {
  if (document.getElementById('inc-sensitive')) document.getElementById('inc-sensitive').checked = !hasStaffPermission('incidents.submit');
  ['inc-type','inc-location','inc-reported','inc-complainee','inc-time','inc-details','inc-edit-id','inc-resolution-notes'].forEach(id => {
    const element = document.getElementById(id);
    if (element) element.value = '';
  });
  document.getElementById('inc-date').value = new Date().toISOString().slice(0, 10);
  document.getElementById('inc-severity').value = 'medium';
  document.getElementById('inc-status').value = 'open';
  document.getElementById('inc-status-group').style.display = 'none';
  document.getElementById('inc-resolution-group').style.display = 'none';
  document.getElementById('inc-attachments').value = '';
  document.getElementById('inc-attachments-preview').innerHTML = '';
  document.getElementById('inc-modal-title').textContent = 'File Incident Report';
  document.getElementById('inc-save-button').textContent = 'File Report';
  if (typeof prepareIncidentLinks === 'function') prepareIncidentLinks();
  openModal('modal-incident');
  if (typeof loadCaseStaff === 'function') {
    await loadCaseStaff();
    if (typeof prepareIncidentLinks === 'function') prepareIncidentLinks();
  }
}

function toggleIncidentResolution() {
  const group = document.getElementById('inc-resolution-group');
  if (group) group.style.display = document.getElementById('inc-status')?.value === 'resolved' ? 'block' : 'none';
}

async function saveIncident() {
  const incidentId = document.getElementById('inc-edit-id')?.value;
  const createdFromDashboard = dashboardActionOrigin && !incidentId;
  const formData = new FormData();
  if (document.getElementById('inc-sensitive') && (incidentId || hasStaffPermission('vawc.submit'))) {
    formData.append('is_sensitive', document.getElementById('inc-sensitive').checked ? '1' : '0');
  }
  formData.append('incident_type', document.getElementById('inc-type')?.value || '');
  formData.append('occurred_date', document.getElementById('inc-date')?.value || '');
  formData.append('occurred_time', document.getElementById('inc-time')?.value || '');
  formData.append('location', document.getElementById('inc-location')?.value.trim() || '');
  formData.append('complainant_name', document.getElementById('inc-reported')?.value.trim() || '');
  formData.append('respondent_name', document.getElementById('inc-complainee')?.value.trim() || '');
  formData.append('severity', document.getElementById('inc-severity')?.value.toLowerCase() || 'medium');
  formData.append('details', document.getElementById('inc-details')?.value.trim() || '');
  formData.append('complainant_resident_id', document.getElementById('inc-complainant-resident')?.value || '');
  formData.append('respondent_resident_id', document.getElementById('inc-respondent-resident')?.value || '');
  formData.append('assigned_to', document.getElementById('inc-assigned-to')?.value || '');
  formData.append('remarks', document.getElementById('inc-remarks')?.value || '');
  if (incidentId) {
    formData.append('_method', 'PATCH');
    formData.append('status', document.getElementById('inc-status')?.value || 'pending');
    formData.append('resolution_notes', document.getElementById('inc-resolution-notes')?.value.trim() || '');
  }
  [...(document.getElementById('inc-attachments')?.files || [])].forEach(file => formData.append('attachments[]', file));
  const button = document.getElementById('inc-save-button');
  if (button) button.disabled = true;

  try {
    const response = await fetch(incidentId ? `/staff/incidents/${incidentId}` : '/staff/incidents', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json', ...csrfRequestHeaders() },
      body: formData
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = result?.errors ? Object.values(result.errors).flat()[0] : result?.message;
      throw new Error(message || 'Hindi ma-save ang incident report.');
    }
    closeModal('modal-incident');
    showToast(result.message, 'green');
    await loadIncidents(incidentId ? incidentCurrentPage : 1);
    await refreshDashboardStats();
    if (createdFromDashboard) {
      offerDashboardFeature('incidents', 'Incident report filed', 'The report was saved. Open Incident Reports to review the new record.');
    }
  } catch (error) {
    showToast(error.message || 'Hindi ma-save ang incident report.', 'red');
  } finally {
    if (button) button.disabled = false;
  }
}

async function archiveIncident(id) {
  const supervisorPassword = await confirmDestructiveAction('I-archive ang incident report na ito?', { title: 'Archive incident report', confirmLabel: 'Confirm archive', danger: true });
  if (!supervisorPassword) return;
  try {
    const response = await fetch(`/staff/incidents/${id}`, { method: 'DELETE', credentials: 'same-origin', headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', ...csrfRequestHeaders() }, body: JSON.stringify({ super_admin_password: supervisorPassword }) });
    const result = await response.json();
    if (!response.ok) throw new Error(Object.values(result?.errors || {}).flat()[0] || result?.message || 'Hindi ma-archive ang incident report.');
    showToast(result.message, 'green');
    await loadIncidents(incidentCurrentPage);
    await refreshDashboardStats();
  } catch (error) {
    showToast(error.message || 'Hindi ma-archive ang incident report.', 'red');
  }
}

/** Only the newest request-record search may render. */
let requestRecordLoadVersion = 0;

async function loadRequestRecords(page = 1, { background = false } = {}) {
  const liveContext = background ? { app: document.getElementById('app'), url: window.location.href } : null;
  const container = document.getElementById('rr-resident-list');
  if (!container) return;
  const version = ++requestRecordLoadVersion;
  if (!background && requestRecordResidents.length === 0) container.innerHTML = `<div class="card rr-list-card">${workspaceState('Loading request records...', 'loading')}</div>`;
  const query = new URLSearchParams({ page: String(page), per_page: '15' });
  if (rrCurrentFilter.trim()) query.set('search', rrCurrentFilter.trim());
  if (rrCurrentStatusFilter) query.set('eligibility', rrCurrentStatusFilter);

  try {
    const response = await fetch(`/staff/request-records?${query}`, {
      signal: background ? window.SiteLiveUpdates?.signal : undefined, credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    });
    handleWorkspaceLiveAccess(response, background, liveContext);
    const payload = await response.json();
    if (version !== requestRecordLoadVersion) return;
    if (!response.ok) throw new Error(payload?.message || 'Hindi ma-load ang request records.');
    requestRecordResidents = payload.data || [];
    if (!acceptWorkspaceSnapshot('request-records', payload, background, liveContext)) return;
    rrCurrentPage = Number(payload.current_page || 1);
    rrLastPage = Number(payload.last_page || 1);
    renderRequestRecords(Number(payload.total || 0));
    const summary = payload.summary || {};
    const set = (id, value) => { const element = document.getElementById(id); if (element) element.textContent = Number(value || 0).toLocaleString(); };
    set('rr-total', summary.total_requests);
    set('rr-completed', summary.completed);
    set('rr-blocked', summary.blocked);
    set('rr-review', summary.needs_review);
  } catch (error) {
    if (background) return;
    if (version === requestRecordLoadVersion) container.innerHTML = `<div class="card rr-list-card">${workspaceError(error, 'loadRequestRecords(rrCurrentPage || 1)')}</div>`;
  }
}

function renderRequestRecords(total = 0) {
  const container = document.getElementById('rr-resident-list');
  if (!container) return;

  if (requestRecordResidents.length === 0) {
    container.innerHTML = `<div class="card rr-list-card">${workspaceState('Walang nakitang resident request record.')}</div>`;
  } else {
    container.innerHTML = '<div class="card rr-list-card"><ul class="rr-list">' + requestRecordResidents.map(resident => {
      const eligible = resident.status === 'active' && Boolean(resident.is_in_good_standing);
      const requests = Array.isArray(resident.document_requests) ? resident.document_requests : [];
      const requestRows = requests.length === 0
        ? workspaceStateRow(5, 'No linked requests yet.')
        : requests.map(request => {
            const online = String(request.source || 'online').toLowerCase() === 'online';
            return `<tr>
              <td><span class="resident-number" data-no-admin-translate>${escapeText(request.reference_code)}</span></td>
              <td>${escapeText(request.document_type)}</td>
              <td>${escapeText(String(request.created_at || '').slice(0, 10))}</td>
              <td>${escapeText(online ? 'Online' : 'Walk-in')}</td>
              <td>${documentRequestStatusBadge(String(request.status || 'pending'))}</td>
            </tr>`;
          }).join('');

      const panelId = `rr-requests-${Number(resident.id)}`;
      return `<li class="rr-row">
        <div class="rr-row-summary">
          <button type="button" class="rr-row-toggle" aria-expanded="false" aria-controls="${panelId}" onclick="toggleRRCard(this)">
            <span class="rr-avatar" aria-hidden="true">${escapeText(String(resident.full_name || '?').charAt(0))}</span>
            <span class="rr-row-name"><strong data-no-admin-translate>${escapeText(resident.full_name)}</strong><small><span data-no-admin-translate>${escapeText(resident.resident_number)}</span> <span aria-hidden="true">·</span> <span data-no-admin-translate>${escapeText(resident.purok)}</span> <span aria-hidden="true">·</span> <span>${escapeText(adminText(':age yrs old', { age: Number(resident.age) }))}</span></small></span>
            <span class="rr-chevron" aria-hidden="true"></span>
          </button>
          ${workspaceBadge(eligible ? 'Good Standing' : 'Needs Review', eligible ? 'green' : 'red')}
          <span class="rr-request-count">${requests.length} <span>${requests.length === 1 ? 'request' : 'requests'}</span></span>
          <button type="button" class="btn btn-xs" onclick="openEligibilityForRequestResident(${Number(resident.id)})">Check</button>
        </div>
        <div class="rr-requests-panel" id="${panelId}" hidden>
          <div class="table-scroll"><table class="tbl"><thead><tr><th>Code</th><th>Document</th><th>Date</th><th>Source</th><th>Status</th></tr></thead><tbody>${requestRows}</tbody></table></div>
        </div>
      </li>`;
    }).join('') + '</ul></div>';
  }

  renderPager('rr-pagination', { page: rrCurrentPage, lastPage: rrLastPage, total, noun: ['resident', 'residents'], loader: 'loadRequestRecords' });
}

function openEligibilityForRequestResident(databaseId) {
  const resident = requestRecordResidents.find(item => Number(item.id) === Number(databaseId));
  if (!resident) return;
  manualResidentsById.set(String(resident.id), resident);
  const mapped = residentFromApi(resident);
  const existingIndex = RESIDENTS.findIndex(item => item.id === mapped.id);
  if (existingIndex >= 0) RESIDENTS[existingIndex] = mapped;
  else RESIDENTS.push(mapped);
  openEligibilityForResident(mapped.id);
}

function filterRequestRecords() {
  rrCurrentFilter = document.getElementById('rr-search')?.value || '';
  clearTimeout(rrSearchTimer);
  rrSearchTimer = setTimeout(() => loadRequestRecords(1), 250);
}

function filterRRStatus(status, element) {
  document.querySelectorAll('.rr-filter-btn').forEach(button => { button.classList.remove('active'); button.setAttribute?.('aria-pressed', 'false'); });
  element?.classList.add('active');
  element?.setAttribute?.('aria-pressed', 'true');
  rrCurrentStatusFilter = status;
  void loadRequestRecords(1);
}

/** Reload the certificates board after a change, or on a poll while the board is on screen. */
async function refreshDocumentRequestsLive({ poll = false } = {}) {
  if (poll && !isCertificatesScreenActive()) return;
  await loadCertBoard({ poll });
}

let documentRequestLiveTimer = null;
let dashboardLiveTimer = null;

function startDashboardLiveRefresh() {
  if (!hasStaffPermission('dashboard.view')) return;
  if (dashboardLiveTimer) clearInterval(dashboardLiveTimer);

  dashboardLiveTimer = setInterval(() => {
    if (!document.hidden && !window.SiteLiveUpdates?.isPaused() && document.getElementById('screen-dashboard')?.classList.contains('active')) {
      void refreshDashboardStats({ background: true });
    }
  }, 3000);
}

function startDocumentRequestLiveRefresh() {
  if (!hasStaffPermission('documents.view')) return;
  if (documentRequestLiveTimer) {
    clearInterval(documentRequestLiveTimer);
  }

  documentRequestLiveTimer = setInterval(() => {
    if (!document.hidden && !window.SiteLiveUpdates?.isPaused()) {
      void refreshDocumentRequestsLive({ poll: true });
    }
  }, 15000);
  void refreshDocumentRequestsLive({ poll: true });
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && document.getElementById('app')) {
    void refreshDocumentRequestsLive({ poll: true });
    if (document.getElementById('screen-dashboard')?.classList.contains('active')) {
      void refreshDashboardStats();
    }
  }
});

/**
 * Opens what issuing the selected request would print, with the residency detail typed so far. Nothing is issued:
 * the preview has no QR code, carries a "not valid" watermark and cannot be printed.
 */
function previewCertificateRelease() {
  const requestId = document.getElementById('print-document-request-id')?.value;
  if (!requestId) {
    showToast('Missing document request ID.', 'red');
    return;
  }

  const details = certificateDetailPayload(document.getElementById('modal-print-release'));
  const query = new URLSearchParams(Object.entries(details).filter(([, value]) => value !== null).map(([key, value]) => [key, String(value)]));
  window.open(`/staff/document-requests/${encodeURIComponent(requestId)}/certificate-preview${query.size ? `?${query}` : ''}`, '_blank', 'noopener');
}

async function confirmPrintRelease() {
  const requestId = document.getElementById('print-document-request-id')?.value;

  if (!requestId) {
    showToast('Missing document request ID.', 'red');
    return;
  }

  const modal = document.getElementById('modal-print-release');
  const incompleteDetail = incompleteCertificateDetail(modal);
  if (incompleteDetail) {
    incompleteDetail.reportValidity?.();
    incompleteDetail.focus?.();
    return;
  }

  const submitButton = document.getElementById('print-release-submit');
  const printWindow = window.open('about:blank', '_blank');

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.dataset.originalText = submitButton.innerHTML;
    submitButton.innerHTML = 'Issuing...';
  }

  try {
    const response = await fetch(
      `/staff/document-requests/${requestId}/issue`,
      {
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify(certificateDetailPayload(modal)),
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          ...csrfRequestHeaders()
        }
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data?.message || 'Failed to issue certificate.'
      );
    }

    closeModal('modal-print-release');

    showToast(
      ' Certificate issued successfully.',
      'green'
    );

    await refreshDocumentRequestsLive();
    await refreshIssuedCertificates();

    if (data.print_url) {
      if (printWindow) {
        printWindow.location.href = data.print_url;
      } else {
        window.location.href = data.print_url;
      }
    } else if (printWindow) {
      printWindow.close();
    }

  } catch (error) {
    if (printWindow) printWindow.close();

    console.error(
      'Issue certificate error:',
      error
    );

    showToast(
      error.message || 'Failed to issue certificate.',
      'red'
    );
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.innerHTML = submitButton.dataset.originalText || ' Issue & Print';
    }
  }
}

// Database-backed Resident Records module.
let residentCurrentPage = 1;
let residentLastPage = 1;
let residentStatusFilter = '';
let residentSpecialGroupFilter = '';
let residentSearchTimer = null;
const manualResidentsById = new Map();

function residentFromApi(resident) {
  return {
    databaseId: resident.id,
    id: resident.resident_number,
    name: resident.full_name,
    firstName: resident.first_name,
    middleName: resident.middle_name || '',
    lastName: resident.last_name,
    suffix: resident.suffix || '',
    purok: resident.purok,
    dob: String(resident.date_of_birth || '').slice(0, 10),
    gender: resident.gender,
    civil: resident.civil_status,
    nationality: resident.nationality || '',
    verifiedIndigent: Boolean(resident.is_verified_indigent),
    hasPhoto: Boolean(resident.has_photo),
    contact: resident.contact_number || '',
    status: resident.status === 'active' ? 'Active' : 'Inactive',
    type: resident.residency_type,
    address: resident.address,
    specialGroups: resident.special_groups || [],
    goodStanding: Boolean(resident.is_in_good_standing),
    archived: Boolean(resident.deleted_at),
    archivedAt: resident.deleted_at,
    documentRequestsCount: resident.document_requests_count || 0,
    issuedCertificatesCount: resident.issued_certificates_count || 0,
    household: resident.household || null,
    householdId: resident.household_id,
    relationshipToHead: resident.relationship_to_household_head || '',
    isHouseholdHead: Boolean(resident.is_household_head),
    voterStatus: resident.voter_status || null,
    missingDetails: Array.isArray(resident.missing_certificate_details) ? resident.missing_certificate_details : [],
    version: resident.updated_at || null
  };
}

/** How staff screens name a resident record detail that certificates print (App\CertificateType::detailLabel()). */
const CERTIFICATE_DETAIL_LABELS = {
  full_name: 'Full name', address: 'Address', date_of_birth: 'Date of birth', gender: 'Gender',
  civil_status: 'Civil status', nationality: 'Nationality', photo: 'Resident photo'
};

function certificateDetailLabels(details) {
  return (details || []).map(detail => adminText(CERTIFICATE_DETAIL_LABELS[detail] || detail));
}

/**
 * Voter registration as the Voters module records it. A missing record reads "No voter record": the
 * system holds none, which is not the same as the person being unregistered with COMELEC.
 */
function voterStatusText(status) {
  return ({ active: 'Registered voter', transferred: 'Transferred', deceased: 'Deceased', deregistered: 'Deregistered' })[status]
    || (status ? String(status) : 'No voter record');
}

function voterStatusBadge(status) {
  if (!status) return `<span class="voter-status-none">${escapeText(voterStatusText(status))}</span>`;
  return `<span class="badge ${status === 'active' ? 'badge-green' : 'badge-gray'}">${escapeText(voterStatusText(status))}</span>`;
}

/** Only the newest resident list request may render; a slower earlier search must not overwrite it. */
let residentLoadVersion = 0;

async function loadResidents(page = 1, { background = false } = {}) {
  const liveContext = background ? { app: document.getElementById('app'), url: window.location.href } : null;
  if (!hasStaffPermission('records.view')) return;
  const version = ++residentLoadVersion;
  const tbody = document.getElementById('records-tbody');
  if (!background && tbody && RESIDENTS.length === 0) tbody.innerHTML = workspaceStateRow(9, 'Loading resident records...', 'loading');

  const query = new URLSearchParams({ page: String(page), per_page: '15' });
  const search = document.getElementById('residents-search')?.value.trim();
  if (search) query.set('search', search);
  if (residentStatusFilter) query.set('status', residentStatusFilter.toLowerCase());
  if (residentSpecialGroupFilter) query.set('special_group', residentSpecialGroupFilter);

  try {
    const response = await fetch(`/staff/residents?${query}`, {
      signal: background ? window.SiteLiveUpdates?.signal : undefined, credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    });
    handleWorkspaceLiveAccess(response, background, liveContext);
    const payload = await response.json();
    if (version !== residentLoadVersion) return;
    if (!response.ok) throw new Error(payload?.message || 'Unable to load resident records.');

    if (!acceptWorkspaceSnapshot('residents', payload, background, liveContext)) return;
    RESIDENTS.splice(0, RESIDENTS.length, ...payload.data.map(residentFromApi));
    RESIDENT_TOTAL = payload.total;
    residentCurrentPage = payload.current_page;
    residentLastPage = payload.last_page;
    renderResidentsTable();
    renderResidentPagination(payload.total);
    refreshPopulationStats();
    renderDemographics();
    renderDashPurokBreakdown();
    populateEligResidentDropdown(null);
  } catch (error) {
    if (background) return;
    if (tbody && version === residentLoadVersion) tbody.innerHTML = workspaceErrorRow(9, error, 'loadResidents(residentCurrentPage || 1)');
  }
}

/** One delegated handler for the resident row buttons; rows are rebuilt on every load, the table body is not. */
function bindResidentTableActions(tbody) {
  if (typeof tbody?.addEventListener !== 'function' || !tbody.dataset || tbody.dataset.residentActionsBound === 'true') return;
  tbody.dataset.residentActionsBound = 'true';
  tbody.addEventListener('click', event => {
    const control = event.target.closest?.('[data-resident-action]');
    if (!control) return;
    const { residentAction, resident, databaseId } = control.dataset;
    if (residentAction === 'restore') restoreResident(Number(databaseId));
    else if (residentAction === 'view') openViewResident(resident);
    else if (residentAction === 'edit') openEditResident(resident);
    else if (residentAction === 'archive') deleteResident(resident);
  });
}

function renderResidentsTable() {
  const tbody = document.getElementById('records-tbody');
  if (!tbody) return;
  bindResidentTableActions(tbody);
  tbody.innerHTML = '';

  if (RESIDENTS.length === 0) {
    tbody.innerHTML = workspaceStateRow(9, 'No resident records found.');
    return;
  }

  RESIDENTS.forEach(resident => {
    const row = document.createElement('tr');
    const archivedBadge = resident.archived ? `${workspaceBadge('Archived', 'red')}<small>${escapeText(String(resident.archivedAt || '').slice(0, 10))}</small>` : workspaceBadge(resident.status, resident.status === 'Active' ? 'green' : 'red');
    const actions = resident.archived
      ? `<button type="button" data-action-permission="records.archive" class="btn btn-xs btn-green" data-resident-action="restore" data-database-id="${Number(resident.databaseId)}">Restore</button>`
      : `<button type="button" class="btn btn-xs" data-resident-action="view" data-resident="${escapeText(resident.id)}">View</button>
         <button type="button" data-action-permission="records.update" class="btn btn-xs" data-resident-action="edit" data-resident="${escapeText(resident.id)}">Edit</button>
         <button type="button" data-action-permission="records.archive" class="btn btn-xs btn-danger-outline" data-resident-action="archive" data-resident="${escapeText(resident.id)}">Archive</button>`;
    const household = resident.household?.household_name || resident.household?.household_number;

    row.innerHTML = `
      <td><span class="resident-number" data-no-admin-translate>${escapeText(resident.id)}</span></td>
      <td><strong data-no-admin-translate>${escapeText(resident.name)}</strong>${calcAge(resident.dob) >= 60 ? workspaceBadge('Senior', 'senior') : ''}${resident.voterStatus === 'active' ? '<span class="badge badge-green" title="Registered voter">Voter</span>' : ''}${!resident.archived && resident.missingDetails?.length ? `<span class="badge badge-amber resident-missing-badge" title="${escapeText(adminText('Missing for certificates:'))} ${escapeText(certificateDetailLabels(resident.missingDetails).join(', '))}">${escapeText(adminText('Missing details'))}</span>` : ''}</td>
      <td>${calcAge(resident.dob)}</td>
      <td data-no-admin-translate>${escapeText(resident.purok)}</td>
      <td>${escapeText(resident.gender)}</td>
      <td>${escapeText(resident.civil)}</td>
      <td>${archivedBadge}</td>
      <td>${household ? `<span class="resident-household" data-no-admin-translate>${escapeText(household)}</span>` : `<span class="resident-household is-unassigned">${escapeText(adminText('Unassigned'))}</span>`}</td>
      <td><div class="resident-actions">${actions}</div></td>`;
    if (!resident.archived) {
      row.classList.add('resident-row-clickable');
      row.tabIndex = 0;
      row.setAttribute('aria-label', `${resident.name}, ${resident.id}. ${adminText('Open resident details')}`);
      row.addEventListener('click', event => {
        if (event.target.closest?.('button, a, input, select, textarea, label')) return;
        openViewResident(resident.id);
      });
      row.addEventListener('keydown', event => {
        if (event.target !== row || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        openViewResident(resident.id);
      });
    }
    applyStaffActionVisibility(row);
    tbody.appendChild(row);
  });
}

const RESIDENT_CONTACT_PATTERN = /^(?:09\d{9}|\+639\d{9})$/;

/** Keep only digits (and a leading +) and cap the length: 11 digits for 09…, or +639 followed by 9 digits. */
function formatResidentContact(input) {
  const raw = String(input.value ?? '');
  const digits = raw.replace(/\D/g, '');
  input.value = raw.trimStart().startsWith('+') ? `+${digits.slice(0, 12)}` : digits.slice(0, 11);
}

function residentContactError(value) {
  const contact = String(value ?? '').trim();
  if (contact === '' || RESIDENT_CONTACT_PATTERN.test(contact)) return '';
  return adminText('Enter 11 digits starting with 09 (09XXXXXXXXX) or +639 followed by 9 digits (+639XXXXXXXXX).');
}

function renderResidentPagination(total) {
  renderPager('resident-pagination', { page: residentCurrentPage, lastPage: residentLastPage, total, loader: 'loadResidents' });
}

function filterResidents() {
  clearTimeout(residentSearchTimer);
  residentSearchTimer = setTimeout(() => loadResidents(1), 250);
}

function filterResidentStatus(value) {
  residentStatusFilter = value;
  if (value === '') residentSpecialGroupFilter = '';
  renderResidentGroupFilter();
  loadResidents(1);
}

function filterResidentSpecialGroup(group) {
  if (residentStatusFilter === 'Senior') residentStatusFilter = '';
  residentSpecialGroupFilter = SPECIAL_GROUP_META[group] ? group : '';
  renderResidentGroupFilter();
  loadResidents(1);
}

function exportResidents() {
  const query = new URLSearchParams();
  const search = document.getElementById('residents-search')?.value.trim();
  if (search) query.set('search', search);
  if (residentStatusFilter) query.set('status', residentStatusFilter.toLowerCase());
  if (residentSpecialGroupFilter) query.set('special_group', residentSpecialGroupFilter);
  window.location.href = `/staff/residents-export?${query}`;
}

function renderResidentGroupFilter() {
  const select = document.getElementById('resident-group-filter');
  if (select) select.value = residentSpecialGroupFilter || (residentStatusFilter === 'Senior' ? 'Senior Citizen' : '');
  document.querySelectorAll('#screen-records .status-bar > .status-pill').forEach(pill => {
    const status = pill.dataset.residentStatus ?? '';
    const active = status === ''
      ? residentStatusFilter === '' && residentSpecialGroupFilter === ''
      : status === residentStatusFilter.toLowerCase();
    pill.classList.toggle('active', active);
    pill.setAttribute?.('aria-pressed', String(active));
  });
}

function openSpecialGroupRecords(group) {
  if (!SPECIAL_GROUP_META[group]) return;
  const isSeniorGroup = group === 'Senior Citizen';
  residentSpecialGroupFilter = isSeniorGroup ? '' : group;
  residentStatusFilter = isSeniorGroup ? 'Senior' : 'Active';
  const search = document.getElementById('residents-search');
  if (search) search.value = '';
  renderResidentGroupFilter();
  showScreen('records', document.querySelector('.nav-item[data-screen="records"]'));
  loadResidents(1);
}

function openAddResident() {
  syncPurokSelects();
  void ensurePuroksLoaded();
  document.querySelector('#modal-resident-title span').textContent = 'Register New Resident';
  ['res-lastname', 'res-name', 'res-middlename', 'res-suffix', 'res-dob', 'res-contact', 'res-address', 'res-edit-id', 'res-nationality', 'res-photo'].forEach(id => {
    const element = document.getElementById(id);
    if (element) element.value = '';
  });
  document.getElementById('res-status').value = 'active';
  document.getElementById('res-good-standing').checked = true;
  const indigency = document.getElementById('res-verified-indigent');
  if (indigency) indigency.checked = false;
  setResidentPhotoPreview(null);
  setCheckedSpecialGroups([]);
  resetResidentHouseholdFields();
  residentEditVersion = null;
  hideResidentConflict();
  openModal('modal-resident');
}

function openEditResident(residentNumber) {
  const resident = RESIDENTS.find(item => item.id === residentNumber);
  if (!resident) return showToast('Resident not found.', 'red');
  fillResidentForm(resident);
  openModal('modal-resident');
}

/** Version of the record open in the edit form (its updated_at). The server refuses a save based on an older one. */
let residentEditVersion = null;
let residentConflictLatest = null;
let residentConflictDraft = {};

const RESIDENT_CONFLICT_FIELDS = ['res-lastname', 'res-name', 'res-middlename', 'res-suffix', 'res-dob', 'res-gender', 'res-civil', 'res-nationality', 'res-purok', 'res-address', 'res-contact', 'res-type', 'res-status'];
const RESIDENT_CONFLICT_CHECKBOXES = ['res-good-standing', 'res-verified-indigent'];

/** The record the edit form was filled from, so a conflict can tell this user's edits from the other save's. */
let residentEditOriginal = null;

function fillResidentForm(resident) {
  residentEditVersion = resident.version || null;
  residentEditOriginal = resident;
  hideResidentConflict();
  syncPurokSelects(resident.purok);
  void ensurePuroksLoaded(resident.purok);
  document.querySelector('#modal-resident-title span').textContent = 'Edit Resident Record';
  const values = {
    'res-lastname': resident.lastName, 'res-name': resident.firstName,
    'res-middlename': resident.middleName, 'res-suffix': resident.suffix,
    'res-dob': resident.dob, 'res-contact': resident.contact,
    'res-address': resident.address, 'res-edit-id': resident.id,
    'res-gender': resident.gender, 'res-civil': resident.civil,
    'res-nationality': resident.nationality, 'res-photo': '',
    'res-purok': resident.purok, 'res-type': resident.type,
    'res-status': resident.status.toLowerCase()
  };
  Object.entries(values).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (element) element.value = value || '';
  });
  document.getElementById('res-good-standing').checked = resident.goodStanding;
  const indigency = document.getElementById('res-verified-indigent');
  if (indigency) indigency.checked = resident.verifiedIndigent;
  setResidentPhotoPreview(resident.hasPhoto ? resident.databaseId : null);
  setCheckedSpecialGroups(resident.specialGroups);
  resetResidentHouseholdFields(resident);
}

/** The editable values in the resident form, keyed by field id, as plain text for comparing two versions. */
function residentFormSnapshot() {
  const snapshot = {};
  RESIDENT_CONFLICT_FIELDS.forEach(id => { snapshot[id] = String(document.getElementById(id)?.value ?? '').trim(); });
  RESIDENT_CONFLICT_CHECKBOXES.forEach(id => { snapshot[id] = document.getElementById(id)?.checked ? 'Yes' : 'No'; });
  snapshot['special-groups'] = getCheckedSpecialGroups().join(', ');
  return snapshot;
}

/** The same fields as residentFormSnapshot(), read from a record instead of the form. */
function residentRecordSnapshot(resident) {
  const text = value => String(value ?? '').trim();
  return {
    'res-lastname': text(resident.lastName), 'res-name': text(resident.firstName), 'res-middlename': text(resident.middleName),
    'res-suffix': text(resident.suffix), 'res-dob': text(resident.dob), 'res-gender': text(resident.gender), 'res-civil': text(resident.civil),
    'res-nationality': text(resident.nationality), 'res-purok': text(resident.purok), 'res-address': text(resident.address),
    'res-contact': text(resident.contact), 'res-type': text(resident.type), 'res-status': text(resident.status).toLowerCase(),
    'res-good-standing': resident.goodStanding ? 'Yes' : 'No', 'res-verified-indigent': resident.verifiedIndigent ? 'Yes' : 'No',
    'special-groups': (resident.specialGroups || []).join(', '),
  };
}

function residentFieldLabel(id) {
  if (id === 'special-groups') return 'Special Groups';
  return (document.querySelector(`label[for="${id}"]`)?.textContent || id).replace('*', '').trim();
}

function hideResidentConflict() {
  residentConflictLatest = null;
  residentConflictDraft = {};
  const notice = document.getElementById('res-conflict');
  if (notice) { notice.hidden = true; notice.innerHTML = ''; }
}

/** A save was refused because someone else saved first. The form keeps what this user typed. */
function showResidentConflict(message, latest) {
  residentConflictLatest = latest;
  const notice = document.getElementById('res-conflict');
  if (!notice) return showToast(message, 'red');
  notice.innerHTML = `<p><strong>${escapeText(message)}</strong></p>
    <p>${escapeText('Your edits are still in the form. Load the latest record to see what changed; you can then re-apply your edits.')}</p>
    <button type="button" class="btn btn-sm" onclick="loadLatestResidentVersion()">Load the latest record</button>`;
  notice.hidden = false;
  notice.scrollIntoView?.({ block: 'nearest' });
}

/**
 * Put the latest saved record in the form. Only fields this user changed (compared with the record the form
 * was opened from) are offered for re-applying; fields only the other save changed keep the latest value.
 */
function loadLatestResidentVersion() {
  const latest = residentConflictLatest;
  if (!latest) return;
  const draft = residentFormSnapshot();
  const original = residentRecordSnapshot(residentEditOriginal || latest);
  const saved = residentRecordSnapshot(latest);
  const index = RESIDENTS.findIndex(item => item.databaseId === latest.databaseId);
  if (index >= 0) RESIDENTS[index] = latest;
  fillResidentForm(latest);
  residentConflictDraft = Object.fromEntries(Object.keys(draft)
    .filter(key => draft[key] !== original[key] && draft[key] !== saved[key])
    .map(key => [key, draft[key]]));
  const changedByOthers = Object.keys(saved).filter(key => saved[key] !== original[key]);
  const notice = document.getElementById('res-conflict');
  const keys = Object.keys(residentConflictDraft);
  const othersLine = changedByOthers.length
    ? `<p><span>${escapeText('Changed in the latest record:')}</span> <strong>${changedByOthers.map(key => escapeText(residentFieldLabel(key))).join(', ')}</strong></p>`
    : '';
  notice.innerHTML = keys.length === 0
    ? `${othersLine}<p>${escapeText('The latest record is in the form and already matches your edits. Review it, then save.')}</p>`
    : `<p><strong>${escapeText('The latest record is in the form.')}</strong></p>${othersLine}
      <p>${escapeText('Your unsaved values that differ from it:')}</p>
      <ul class="form-conflict-list">${keys.map(key => `<li><span>${escapeText(residentFieldLabel(key))}</span> <strong>${escapeText(residentConflictDraft[key] || '—')}</strong></li>`).join('')}</ul>
      <button type="button" class="btn btn-sm" onclick="reapplyResidentDraft()">Re-apply my values</button>`;
  notice.hidden = false;
}

/** Put this user's differing values back over the latest record; saving then replaces the latest values knowingly. */
function reapplyResidentDraft() {
  Object.entries(residentConflictDraft).forEach(([key, value]) => {
    if (key === 'special-groups') return setCheckedSpecialGroups(value ? value.split(', ') : []);
    const element = document.getElementById(key);
    if (!element) return;
    if (RESIDENT_CONFLICT_CHECKBOXES.includes(key)) element.checked = value === 'Yes';
    else element.value = value;
  });
  hideResidentConflict();
  showToast('Your values are back in the form. Review them, then save.', 'green');
}

function residentFormPayload(confirmDuplicate = false) {
  const editing = Boolean(document.getElementById('res-edit-id')?.value);
  return {
    ...(editing && residentEditVersion ? { expected_updated_at: residentEditVersion } : {}),
    first_name: document.getElementById('res-name')?.value.trim(),
    middle_name: document.getElementById('res-middlename')?.value.trim() || null,
    last_name: document.getElementById('res-lastname')?.value.trim(),
    suffix: document.getElementById('res-suffix')?.value.trim() || null,
    date_of_birth: document.getElementById('res-dob')?.value,
    gender: document.getElementById('res-gender')?.value,
    civil_status: document.getElementById('res-civil')?.value,
    nationality: document.getElementById('res-nationality')?.value.trim() || null,
    is_verified_indigent: Boolean(document.getElementById('res-verified-indigent')?.checked),
    purok: document.getElementById('res-purok')?.value,
    address: document.getElementById('res-address')?.value.trim(),
    contact_number: document.getElementById('res-contact')?.value.trim() || null,
    residency_type: document.getElementById('res-type')?.value,
    special_groups: getCheckedSpecialGroups(),
    status: document.getElementById('res-status')?.value,
    is_in_good_standing: document.getElementById('res-good-standing')?.checked,
    confirm_duplicate: confirmDuplicate,
    household_id: Number(document.getElementById('res-household-id')?.value) || null,
    relationship_to_household_head: document.getElementById('res-household-relationship')?.value.trim() || null,
    is_household_head: Boolean(document.getElementById('res-household-head')?.checked),
    ...(document.getElementById('res-create-household')?.checked ? { new_household: {
      address: document.getElementById('res-household-address')?.value.trim(),
      purok_id: Number(document.getElementById('res-household-purok')?.value) || null
    }} : {})
  };
}

function setResidentPhotoPreview(residentId) {
  const preview = document.getElementById('res-photo-preview');
  if (!preview) return;
  preview.style.display = residentId ? 'block' : 'none';
  if (residentId) preview.src = `/staff/residents/${residentId}/photo`;
  else preview.removeAttribute('src');
}

function validateResidentPhoto(input) {
  const photo = input?.files?.[0];
  if (!photo) return true;
  const supportedImageExtension = !photo.name || /\.(jpe?g|png|gif|bmp|webp|avif|heic|heif)$/i.test(photo.name);
  const isSupportedImage = photo.type
    ? photo.type.startsWith('image/') && photo.type !== 'image/svg+xml' && supportedImageExtension
    : supportedImageExtension;
  if (!isSupportedImage) {
    input.value = '';
    showToast('Resident photo must be an image file. PDF and other document files are not supported.', 'red');
    return false;
  }
  if (photo.size > 10 * 1024 * 1024) {
    input.value = '';
    showToast('Resident photo must be 10 MB or smaller.', 'red');
    return false;
  }
  return true;
}

async function saveResident(confirmDuplicate = false) {
  return runSubmitOnce('resident', 'resident-save-button', () => saveResidentRecord(confirmDuplicate));
}

async function saveResidentRecord(confirmDuplicate = false) {
  if (!validateResidentPhoto(document.getElementById('res-photo'))) return;
  const contactError = residentContactError(document.getElementById('res-contact')?.value);
  if (contactError) {
    window.FormFeedback?.showErrors({ 'res-contact': [contactError] });
    return;
  }
  const residentNumber = document.getElementById('res-edit-id')?.value;
  const resident = RESIDENTS.find(item => item.id === residentNumber);
  const createdFromDashboard = dashboardActionOrigin && !resident;
  const url = resident ? `/staff/residents/${resident.databaseId}` : '/staff/residents';
  const method = resident ? 'PATCH' : 'POST';

  try {
    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', ...csrfRequestHeaders() },
      body: JSON.stringify(residentFormPayload(confirmDuplicate))
    });
    // An expired session or server error returns HTML, not JSON; fall back to the status-based message below.
    const payload = await response.json().catch(() => ({}));
    if (response.status === 422 && payload?.errors?.duplicate && !confirmDuplicate) {
      if (await confirmAction(`${payload.errors.duplicate[0]} Save as a separate resident anyway?`, { title: 'Possible duplicate resident', confirmLabel: 'Save as separate resident' })) return saveResidentRecord(true);
      return;
    }
    if (response.status === 409 && payload?.resident) {
      showResidentConflict(payload.message || 'Someone else saved changes to this resident after you opened it. Your changes were not saved.', residentFromApi(payload.resident));
      return;
    }
    if (!response.ok) {
      const message = payload?.errors ? Object.values(payload.errors).flat()[0] : payload?.message;
      throw new Error(message || 'Unable to save the resident record.');
    }
    const photo = document.getElementById('res-photo')?.files?.[0];
    if (photo) {
      const saved = payload.resident;
      // Keep retries linked to the saved record if a photo upload fails.
      const index = RESIDENTS.findIndex(item => item.databaseId === saved.id);
      if (index >= 0) RESIDENTS[index] = residentFromApi(saved);
      else RESIDENTS.push(residentFromApi(saved));
      document.getElementById('res-edit-id').value = saved.resident_number;
      residentEditVersion = saved.updated_at || null;
      const form = new FormData();
      form.append('photo', photo);
      const photoResponse = await fetch(`/staff/residents/${saved.id}/photo`, { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', ...csrfRequestHeaders() }, body: form });
      const photoPayload = await photoResponse.json();
      if (!photoResponse.ok) throw new Error(Object.values(photoPayload.errors || {}).flat()[0] || photoPayload.message || 'Resident saved; photo upload failed. Retry the photo.');
    }
    closeModal('modal-resident');
    showToast(payload.message, 'green');
    if (modalStack.some(entry => entry.id === 'modal-print-release')) void refreshReleaseReadiness();
    await loadResidents(resident ? residentCurrentPage : 1);
    await loadPuroks();
    await populateManualResidentDropdown();
    if (createdFromDashboard) {
      offerDashboardFeature('records', 'Resident registered', 'The resident record was saved. Open Resident Records to view the new entry.');
    }
  } catch (error) {
    showToast(requestErrorMessage(error, 'Unable to save the resident record.'), 'red');
  }
}

async function deleteResident(residentNumber) {
  const resident = RESIDENTS.find(item => item.id === residentNumber);
  if (!resident) return;
  const supervisorPassword = await confirmDestructiveAction(`Archive ${resident.name}? The record can be restored later.`, { title: 'Archive resident', confirmLabel: 'Confirm archive', danger: true });
  if (!supervisorPassword) return;
  await changeResidentArchiveState(`/staff/residents/${resident.databaseId}`, 'DELETE', supervisorPassword);
}

async function restoreResident(databaseId) {
  const resident = RESIDENTS.find(item => item.databaseId === databaseId);
  if (!resident || !(await confirmAction(`Restore ${resident.name} to the resident records?`, { title: 'Restore resident', confirmLabel: 'Restore' }))) return;
  await changeResidentArchiveState(`/staff/residents/${databaseId}/restore`, 'PATCH');
}

async function changeResidentArchiveState(url, method, supervisorPassword = null) {
  try {
    const requestOptions = { method, credentials: 'same-origin', headers: { 'Accept': 'application/json', ...csrfRequestHeaders() } };
    if (method === 'DELETE') {
      requestOptions.headers['Content-Type'] = 'application/json';
      requestOptions.body = JSON.stringify({ super_admin_password: supervisorPassword });
    }
    const response = await fetch(url, requestOptions);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.message || 'Unable to update the resident record.');
    showToast(payload.message, 'green');
    await loadResidents(1);
    await loadPuroks();
    await populateManualResidentDropdown();
  } catch (error) {
    showToast(error.message, 'red');
  }
}

function openViewResident(residentNumber) {
  const resident = RESIDENTS.find(item => item.id === residentNumber);
  if (!resident) return;
  currentViewResidentId = resident.id;
  const groups = resident.specialGroups.map(group => `<span class="badge badge-blue">${escapeText(group)}</span>`).join(' ') || 'None';
  document.getElementById('view-resident-content').innerHTML = `
    <div class="resident-detail-grid">
      <div><span>Resident ID</span><strong>${escapeText(resident.id)}</strong></div>
      <div><span>Status</span><strong>${escapeText(resident.status)}</strong></div>
      <div><span>Full Name</span><strong>${escapeText(resident.name)}</strong></div>
      <div><span>Date of Birth</span><strong>${escapeText(resident.dob)}</strong></div>
      <div><span>Age</span><strong>${calcAge(resident.dob)} years old</strong></div>
      <div><span>Gender</span><strong>${escapeText(resident.gender)}</strong></div>
      <div><span>Civil Status</span><strong>${escapeText(resident.civil)}</strong></div>
      <div><span>${escapeText(adminText('Nationality'))}</span><strong>${resident.nationality ? escapeText(resident.nationality) : `<em class="resident-detail-not-recorded">${escapeText(adminText('Not recorded'))}</em>`}</strong></div>
      <div><span>Purok</span><strong>${escapeText(resident.purok)}</strong></div>
      <div><span>Contact</span><strong>${escapeText(resident.contact || 'None')}</strong></div>
      <div><span>Residency Type</span><strong>${escapeText(resident.type)}</strong></div>
      <div class="resident-detail-wide"><span>Voter registration</span><strong>${voterStatusBadge(resident.voterStatus)}</strong>${resident.voterStatus ? '' : `<small class="resident-detail-hint">${escapeText('No voter record has been entered in the Voters module. This does not mean the person is unregistered.')}</small>`}</div>
      <div class="resident-detail-wide"><span>Address</span><strong>${escapeText(resident.address)}</strong></div>
      <div class="resident-detail-wide"><span>Special Groups</span><strong>${groups}</strong></div>
      ${hasStaffPermission('documents.view') ? `<div><span>Document Requests</span><strong>${resident.documentRequestsCount}</strong></div>
      <div><span>Issued Certificates</span><strong>${resident.issuedCertificatesCount}</strong></div>` : ''}
${hasStaffPermission('documents.view') || hasStaffPermission('eligibility.view') ? `<div class="resident-detail-wide"><span>Eligibility</span><strong>${resident.goodStanding ? 'In good standing' : 'Not in good standing'}</strong></div>` : ''}
    </div>`;
  if (resident.missingDetails?.length) {
    const action = hasStaffPermission('records.update')
      ? `<button type="button" class="btn btn-xs btn-primary" data-resident-complete="${escapeText(resident.id)}">${escapeText(adminText('Complete missing information'))}</button>`
      : `<span class="resident-missing-note">${escapeText(adminText('Staff who may update Resident Records complete this.'))}</span>`;
    document.getElementById('view-resident-content').insertAdjacentHTML('afterbegin', `<section class="resident-missing-panel" aria-labelledby="resident-missing-title">
      <h3 id="resident-missing-title">${escapeText(adminText('Missing for certificates'))}</h3>
      <p>${escapeText(certificateDetailLabels(resident.missingDetails).join(', '))}. ${escapeText(adminText('Certificates whose template prints these details cannot be issued until they are recorded. Nothing is filled in automatically.'))}</p>
      ${action}
    </section>`);
    document.querySelector?.('[data-resident-complete]')?.addEventListener('click', () => {
      closeModal('modal-view-resident');
      openEditResident(resident.id);
      const field = document.getElementById(RELEASE_RESIDENT_FIELDS[resident.missingDetails[0]] || '');
      field?.scrollIntoView?.({ block: 'center' });
      field?.focus?.();
    });
  }
  document.getElementById('view-resident-content').insertAdjacentHTML('beforeend', '<section id="resident-portal-account" class="resident-account-panel" aria-live="polite">Loading portal account...</section>');
  document.getElementById('view-resident-content').insertAdjacentHTML('beforeend', '<section id="resident-household-information" class="resident-account-panel" aria-live="polite">Loading household information...</section>');
  const canSeeIncidents = hasStaffPermission('incidents.view') || hasStaffPermission('vawc.view');
  if (canSeeIncidents) document.getElementById('view-resident-content').insertAdjacentHTML('beforeend', '<section id="resident-incident-links" class="resident-account-panel" aria-live="polite">Loading linked incident reports...</section>');
  openModal('modal-view-resident');
  void loadResidentPortalAccount(resident.databaseId);
  void loadResidentHouseholdInformation(resident.databaseId);
  if (canSeeIncidents) void loadResidentIncidentLinks(resident.databaseId);
}

/**
 * Incident reports naming this resident as complainant or respondent. The incident API applies the
 * viewer's own visibility (ordinary versus VAWC/sensitive cases), so the panel lists only reports the
 * viewer could already open in Incident Reports, and shows only number, type, status and role.
 */
async function loadResidentIncidentLinks(residentId) {
  const container = document.getElementById('resident-incident-links');
  const request = extra => householdApi(`/staff/incidents?${new URLSearchParams({ resident_id: residentId, ...extra })}`);
  try {
    const [recent, active] = await Promise.all([request({ per_page: 5 }), request({ status: 'active', per_page: 1 })]);
    if (container !== document.getElementById('resident-incident-links')) return;
    const total = Number(recent.total || 0);
    if (total === 0) {
      container.innerHTML = `<h3>Incident reports</h3><p class="resident-detail-hint">${escapeText('No incident reports are linked to this resident.')}</p>`;
      return;
    }
    const rows = (recent.data || []).map(incident => {
      const role = Number(incident.complainant_resident_id) === Number(residentId) ? 'Complainant' : 'Respondent';
      return `<li class="resident-incident-link">
        <span class="resident-incident-main">
          <strong>${escapeText(incident.incident_type)}</strong>
          <span class="resident-number incident-ref" title="${escapeText(incident.incident_number)}">${incidentReferenceMarkup(incident.incident_number)}</span>
        </span>
        <span class="badge ${incidentStatusBadge(incident.status)}">${escapeText(incident.status_label)}</span>
        <span class="resident-incident-role">${escapeText(role)}</span>
        <button type="button" class="btn btn-xs" onclick="openResidentIncident('${escapeText(incident.incident_number)}')" aria-label="${escapeText(`View ${incident.incident_number} in Incident Reports`)}">View</button>
      </li>`;
    }).join('');
    container.innerHTML = `<h3>Incident reports</h3>
      <p class="resident-incident-summary"><strong>${total.toLocaleString()}</strong> <span>${escapeText(total === 1 ? 'linked report' : 'linked reports')}</span> · <strong>${Number(active.total || 0).toLocaleString()}</strong> <span>${escapeText('active')}</span></p>
      <ul class="resident-incident-list">${rows}</ul>
      ${total > 5 ? `<p class="resident-detail-hint">${escapeText('Showing the 5 most recent. Search Incident Reports by resident ID for the rest.')}</p>` : ''}
      <p class="resident-detail-hint">${escapeText('A linked report does not by itself restrict document requests.')}</p>`;
  } catch (error) {
    if (container === document.getElementById('resident-incident-links')) container.remove();
  }
}

/** Open Incident Reports narrowed to one report number, from the resident details dialog. */
async function openResidentIncident(incidentNumber) {
  closeModal('modal-view-resident');
  await showScreen('incidents', findNavItem('incidents'));
  const set = (id, value) => { const element = document.getElementById(id); if (element) element.value = value; };
  ['incident-status-filter', 'incident-severity-filter', 'incident-date-from', 'incident-date-to', 'incident-assignee-filter'].forEach(id => set(id, ''));
  set('incident-search', incidentNumber);
  incidentProtectionOrderFilter = false;
  clearTimeout(incidentSearchTimer);
  loadIncidents(1);
}

let householdLookupTimer = null;
let householdManagementTimer = null;
let householdResidentTimer = null;
let householdLookupVersion = 0;
let householdListVersion = 0;
let householdMemberLookupVersion = 0;
let householdDetailVersion = 0;
let demographicHouseholdVersion = 0;
const draftHouseholdMembers = new Map();
const householdResidentOptions = new Map();

async function viewDemographicHousehold(id) {
  const version = ++demographicHouseholdVersion;
  const container = document.getElementById('household-readonly-content');
  container.textContent = 'Loading household members...';
  closeModal('modal-purok-households');
  openModal('modal-household-readonly');
  try {
    const household = await householdApi(`/staff/households/${id}`);
    if (version !== demographicHouseholdVersion) return;
    container.innerHTML = `<h3>${escapeText(household.household_name || household.household_number)}</h3><p>${escapeText(household.household_number)}</p><p>${escapeText(household.address)} — ${escapeText(household.purok || 'None')}</p><p>Head: ${escapeText(household.head?.full_name || 'No household head assigned')}</p>${householdMembersMarkup(household)}`;
  } catch (error) { if (version === demographicHouseholdVersion) container.textContent = error.message; }
}

async function refreshHouseholdDemographics() {
  await loadPuroks();
}

async function householdApi(url, method = 'GET', body) {
  const response = await fetch(url, {
    method, credentials: 'same-origin',
    headers: { 'Accept': 'application/json', ...(method !== 'GET' ? { 'Content-Type': 'application/json', ...csrfRequestHeaders() } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const payload = await response.json();
  // A refusal carries no message of its own; say so plainly instead of blaming household records.
  if (!response.ok) {
    const error = new Error(payload.errors ? Object.values(payload.errors).flat()[0] : payload.message || (response.status === 403 ? 'You do not have access to this information.' : 'Unable to load household records.'));
    error.fieldErrors = payload.errors || null;
    throw error;
  }
  return payload;
}

function syncHouseholdPuroks(selectId, selectedId = '') {
  const select = document.getElementById(selectId);
  select.replaceChildren(new Option('None', ''));
  PUROK_DATA.forEach(purok => {
    if (purok.databaseId) select.add(new Option(purok.label, String(purok.databaseId)));
  });
  select.value = String(selectedId || '');
}

function resetResidentHouseholdFields(resident = null) {
  clearTimeout(householdLookupTimer);
  householdLookupVersion++;
  ['res-household-search', 'res-household-address'].forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('res-household-relationship').value = resident?.relationshipToHead || '';
  document.getElementById('res-household-head').checked = resident?.isHouseholdHead || false;
  document.getElementById('res-create-household').checked = false;
  document.getElementById('res-new-household-section').open = false;
  const select = document.getElementById('res-household-id');
  select.disabled = false;
  select.replaceChildren(new Option('No household assigned', ''));
  if (resident?.household) {
    select.add(new Option(`${resident.household.household_name || resident.household.household_number} — ${resident.household.address}`, String(resident.householdId), true, true));
  }
  syncHouseholdPuroks('res-household-purok');
  void loadResidentHouseholds();
}

function toggleNewHousehold() {
  const creating = document.getElementById('res-create-household').checked;
  const select = document.getElementById('res-household-id');
  select.disabled = creating;
  if (creating) {
    select.value = '';
    document.getElementById('res-household-address').value ||= document.getElementById('res-address').value;
    const purok = PUROK_DATA.find(item => item.key === document.getElementById('res-purok').value);
    document.getElementById('res-household-purok').value = String(purok?.databaseId || '');
  }
}

function searchResidentHouseholds() {
  clearTimeout(householdLookupTimer);
  householdLookupVersion++;
  householdLookupTimer = setTimeout(() => loadResidentHouseholds(), 250);
}

function householdPagination(containerId, payload, callback, noun = ['household', 'households']) {
  renderPager(containerId, { page: payload.current_page, lastPage: payload.last_page, total: payload.total, perPage: Number(payload.per_page) || 15, noun, loader: callback });
}

async function loadResidentHouseholds() {
  const version = ++householdLookupVersion;
  const query = new URLSearchParams({ search: document.getElementById('res-household-search').value.trim(), search_in: document.getElementById('res-household-search-in')?.value || 'identity', page: 1, per_page: 100 });
  try {
    const payload = await householdApi(`/staff/households?${query}`);
    if (version !== householdLookupVersion) return;
    const select = document.getElementById('res-household-id');
    const selected = select.selectedOptions[0];
    const selectedId = select.value;
    select.replaceChildren(new Option('No household assigned', ''));
    if (selectedId && !payload.data.some(item => String(item.id) === selectedId)) select.add(selected);
    payload.data.forEach(item => select.add(new Option(`${item.household_name || item.household_number} — ${item.household_number} — ${item.head?.full_name || 'No household head assigned'} — ${item.address}`, String(item.id))));
    select.value = selectedId;
    const hint = document.getElementById('res-household-hint');
    if (hint) {
      hint.hidden = payload.total <= payload.data.length;
      hint.textContent = hint.hidden ? '' : `${adminText('Showing the first')} ${payload.data.length} ${adminText('of')} ${Number(payload.total)} ${adminText('households. Choose the search field and type to narrow the list.')}`;
    }
  } catch (error) {
    if (version === householdLookupVersion) showToast(error.message, 'red');
  }
}

async function openDemographicMember(id) {
  try {
    const member = await householdApi(`/staff/residents/${Number(id)}`);
    const details = document.getElementById('view-resident-content');
    details.textContent = '';
    ['full_name', 'resident_number', 'date_of_birth', 'age', 'gender', 'civil_status', 'purok', 'address', 'relationship_to_household_head'].forEach(key => {
      const row = document.createElement('p'); row.textContent = `${key.replaceAll('_', ' ')}: ${member[key] ?? ''}`; details.appendChild(row);
    });
    openModal('modal-view-resident');
  } catch (error) { showToast(error.message, 'red'); }
}
function householdMembersMarkup(household, manageable = false) {
  if (!household.members.length) return '<p>No household members assigned.</p>';
  return `<div class="table-scroll"><table class="tbl"${manageable ? ' data-actions' : ''}><thead><tr><th>Name</th><th>Relationship</th><th>Gender</th><th>Voter registration</th>${manageable ? '<th>Actions</th>' : ''}</tr></thead><tbody>${household.members.map(member => `
    <tr><td>${hasStaffPermission('records.view') ? `<button class="btn btn-xs" onclick="openDemographicMember(${Number(member.id)})">${escapeText(member.full_name)}</button>` : escapeText(member.full_name)}${member.status !== 'active' ? ' <span class="badge badge-gray">Inactive</span>' : ''}</td>
    <td>${escapeText(member.relationship_to_household_head || 'Unspecified')}</td><td>${escapeText(member.gender)}</td><td>${voterStatusBadge(member.voter_status ?? (member.registered_voter ? 'active' : null))}</td>
    ${manageable ? `<td>${hasStaffPermission('households.remove') ? `<button class="btn btn-xs btn-danger-outline" onclick="removeManagedHouseholdMember(${Number(household.id)}, ${Number(member.id)})">Remove</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}

async function loadResidentHouseholdInformation(residentId) {
  const container = document.getElementById('resident-household-information');
  try {
    const payload = await householdApi(`/staff/residents/${residentId}`);
    if (container !== document.getElementById('resident-household-information')) return;
    const household = payload.household_information;
    container.innerHTML = household ? `<h3>Household Information</h3>
      <div class="resident-detail-grid"><div><span>Household Number</span><strong>${escapeText(household.household_number)}</strong></div>
      <div><span>Household Head</span><strong>${escapeText(household.head?.full_name || 'No household head assigned')}</strong></div>
      <div><span>Relationship to Head</span><strong>${escapeText(payload.relationship_to_household_head || 'Unspecified')}</strong></div>
      <div><span>Address</span><strong>${escapeText(household.address)}</strong></div></div>
      <h4>Household members (${Number(household.household_size)})</h4>${householdMembersMarkup(household)}` : '<h3>Household Information</h3><p>No household assigned.</p>';
  } catch (error) {
    if (container === document.getElementById('resident-household-information')) container.textContent = error.message;
  }
}

/*
 * The Households dialog has two views. Opening a record (View / Edit, Create household) replaces the list with the
 * record and moves focus to its heading; Back returns to the list and to the row that opened it. The record used
 * to be appended below the list, out of sight inside the scrolling dialog, so View / Edit appeared to do nothing.
 */
let householdEditorTrigger = null;
const HOUSEHOLD_FIELD_IDS = { household_name: 'household-name', household_number: 'household-number', address: 'household-address', purok_id: 'household-purok', household_head_resident_id: 'household-head' };

function showHouseholdEditor(trigger, { focus = true } = {}) {
  if (trigger) householdEditorTrigger = trigger;
  const editor = document.getElementById('household-editor');
  const wasHidden = editor.hidden;
  document.getElementById('household-browser').hidden = true;
  editor.hidden = false;
  if (wasHidden || focus) editor.closest?.('.modal')?.scrollTo?.({ top: 0 });
  if (focus) document.getElementById('household-editor-title').focus?.();
}

function showHouseholdList() {
  householdDetailVersion++;
  clearHouseholdErrors();
  document.getElementById('household-editor').hidden = true;
  document.getElementById('household-browser').hidden = false;
  const trigger = householdEditorTrigger;
  householdEditorTrigger = null;
  // The list may have been re-rendered while the record was open: find the same row's button again.
  const id = trigger?.dataset?.householdId;
  const again = id ? document.querySelector(`#household-list [data-household-id="${Number(id)}"]`) : null;
  (again || (trigger?.isConnected ? trigger : document.getElementById('household-search'))).focus?.();
}

/** Fields stay editable only for staff who may save them; the server enforces the same permissions. */
function setHouseholdEditable(editable) {
  ['household-name', 'household-address', 'household-purok', 'household-head'].forEach(id => { document.getElementById(id).disabled = !editable; });
  document.getElementById('household-readonly-note').hidden = editable;
  document.getElementById('household-add-member').hidden = !editable;
}

function clearHouseholdErrors() {
  const summary = document.getElementById('household-editor-error');
  summary.hidden = true;
  summary.textContent = '';
  Object.values(HOUSEHOLD_FIELD_IDS).forEach(id => {
    const field = document.getElementById(id);
    field?.removeAttribute('aria-invalid');
    field?.removeAttribute('aria-describedby');
    document.getElementById(`${id}-error`)?.remove();
  });
}

/** Shows a save error in the form: the message at the top, and each field's own message under that field. */
function showHouseholdErrors(message, fieldErrors = null) {
  clearHouseholdErrors();
  const summary = document.getElementById('household-editor-error');
  summary.textContent = adminText(message);
  summary.hidden = false;
  let first = null;
  Object.entries(fieldErrors || {}).forEach(([key, messages]) => {
    const field = document.getElementById(HOUSEHOLD_FIELD_IDS[key]);
    if (!field) return;
    const note = document.createElement('p');
    note.id = `${field.id}-error`;
    note.className = 'household-field-error';
    note.textContent = adminText([messages].flat()[0]);
    field.insertAdjacentElement('afterend', note);
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', note.id);
    first ??= field;
  });
  if (first) first.focus?.();
  else summary.scrollIntoView?.({ block: 'nearest' });
}

function openHouseholdManagement() {
  document.getElementById('household-search').value = '';
  document.getElementById('household-editor').hidden = true;
  document.getElementById('household-browser').hidden = false;
  householdEditorTrigger = null;
  openModal('modal-households');
  void loadManagedHouseholds();
}

function searchHouseholdManagement() {
  clearTimeout(householdManagementTimer);
  householdListVersion++;
  householdManagementTimer = setTimeout(() => loadManagedHouseholds(1), 250);
}

async function loadManagedHouseholds(page = 1) {
  const version = ++householdListVersion;
  const list = document.getElementById('household-list');
  if (!list.querySelector?.('tbody tr:not(.workspace-state-row)')) list.innerHTML = workspaceState('Loading households...', 'loading');
  const query = new URLSearchParams({ search: document.getElementById('household-search').value.trim(), search_in: document.getElementById('household-search-in')?.value || 'identity', page, per_page: 15 });
  try {
    const payload = await householdApi(`/staff/households?${query}`);
    if (version !== householdListVersion) return;
    const canEdit = hasStaffPermission('households.update');
    // A refresh can land just after Back returned focus to a row: keep focus on the same household's button.
    const focusedHouseholdId = list.contains?.(document.activeElement) ? document.activeElement?.dataset?.householdId : null;
    const rows = payload.data.map(item => `<tr>
      <td><span data-no-admin-translate>${escapeText(item.household_name || item.household_number)}</span>${item.household_name ? `<br><small class="resident-number" data-no-admin-translate>${escapeText(item.household_number)}</small>` : ''}</td>
      <td>${item.head?.full_name ? `<span data-no-admin-translate>${escapeText(item.head.full_name)}</span>` : `<span>${escapeText('No household head assigned')}</span>`}<br><small data-no-admin-translate>${escapeText(item.address)}</small></td>
      <td>${Number(item.household_size)}</td>
      <td><button type="button" class="btn btn-xs" data-household-id="${Number(item.id)}" onclick="editManagedHousehold(${Number(item.id)}, this)" aria-label="${escapeText(adminText(canEdit ? 'Edit household :name' : 'View household :name', { name: item.household_name || item.household_number }))}">${canEdit ? 'Edit' : 'View'}</button></td>
    </tr>`).join('');
    list.innerHTML = `<div class="table-scroll"><table class="tbl" data-num-cols="3" data-actions><thead><tr><th>Household</th><th>Head / Address</th><th>Members</th><th>Actions</th></tr></thead><tbody>${rows || workspaceStateRow(4, 'No households found.')}</tbody></table></div>`;
    if (focusedHouseholdId) (list.querySelector?.(`[data-household-id="${Number(focusedHouseholdId)}"]`) || document.getElementById('household-search'))?.focus?.();
    householdPagination('household-pagination', payload, 'loadManagedHouseholds');
  } catch (error) {
    if (version === householdListVersion) list.innerHTML = workspaceError(error, 'loadManagedHouseholds()');
  }
}

function newManagedHousehold(trigger) {
  const save = document.getElementById('household-save');
  save.dataset.actionPermission = 'households.create';
  save.hidden = !hasStaffPermission('households.create');
  save.style.display = hasStaffPermission('households.create') ? '' : 'none';
  householdDetailVersion++;
  householdMemberLookupVersion++;
  clearHouseholdErrors();
  setHouseholdEditable(true);
  document.getElementById('household-editor-title').textContent = 'New household';
  document.getElementById('household-edit-id').value = '';
  document.getElementById('household-address').value = '';
  document.getElementById('household-name').value = '';
  syncHouseholdPuroks('household-purok');
  document.getElementById('household-number').value = '';
  document.getElementById('household-number').readOnly = false;
  document.getElementById('household-head-field').hidden = false;
  document.getElementById('household-add-member').hidden = false;
  document.getElementById('household-draft-help').hidden = false;
  document.getElementById('household-resident-search').value = '';
  document.getElementById('household-resident-relationship').value = '';
  document.getElementById('household-resident-head').checked = false;
  draftHouseholdMembers.clear();
  householdResidentOptions.clear();
  document.getElementById('household-head').replaceChildren(new Option('Select household head', ''));
  renderDraftHouseholdMembers();
  showHouseholdEditor(trigger);
  void loadHouseholdResidents();
}

function renderDraftHouseholdMembers(selectedHead = document.getElementById('household-head').value) {
  const head = document.getElementById('household-head');
  head.replaceChildren(new Option('Select household head', ''));
  const members = [...draftHouseholdMembers.values()];
  const candidates = new Map([...householdResidentOptions, ...draftHouseholdMembers]);
  [...candidates.values()].filter(member => member.status === 'active').forEach(member => head.add(new Option(member.full_name, String(member.id))));
  head.value = draftHouseholdMembers.has(Number(selectedHead)) ? String(selectedHead) : '';
  document.getElementById('household-members').innerHTML = members.length ? `<h4>Selected existing residents</h4><div class="table-scroll"><table class="tbl" data-actions><thead><tr><th>Name</th><th>Relationship to head</th><th>Actions</th></tr></thead><tbody>${members.map(member => `<tr><td>${hasStaffPermission('records.view') ? `<button class="btn btn-xs" onclick="openDemographicMember(${Number(member.id)})">${escapeText(member.full_name)}</button>` : escapeText(member.full_name)}</td><td><input class="form-input" aria-label="Relationship for ${escapeText(member.full_name)}" maxlength="100" value="${escapeText(member.relationship_to_household_head)}" oninput="updateDraftHouseholdRelationship(${Number(member.id)}, this.value)"/></td><td><button class="btn btn-xs btn-danger-outline" onclick="removeDraftHouseholdMember(${Number(member.id)})">Remove</button></td></tr>`).join('')}</tbody></table></div>` : '<p>No residents selected yet.</p>';
}

async function selectManagedHouseholdHead(residentId) {
  if (document.getElementById('household-edit-id').value) return;
  const id = Number(residentId);
  if (!id) return renderDraftHouseholdMembers('');
  const resident = draftHouseholdMembers.get(id) || householdResidentOptions.get(id);
  if (!resident || resident.status !== 'active') {
    renderDraftHouseholdMembers('');
    return showToast('Select an existing active resident as household head.', 'red');
  }
  if (!draftHouseholdMembers.has(id) && resident.household_id && !(await confirmAction('Move this resident from their current household? Any previous head designation will be cleared.', { title: 'Move resident', confirmLabel: 'Move resident' }))) {
    renderDraftHouseholdMembers('');
    return;
  }
  draftHouseholdMembers.forEach(member => {
    if (member.id !== id && member.relationship_to_household_head === 'Head') member.relationship_to_household_head = '';
  });
  draftHouseholdMembers.set(id, { id, full_name: resident.full_name, status: resident.status, relationship_to_household_head: 'Head' });
  renderDraftHouseholdMembers(String(id));
}

function updateDraftHouseholdRelationship(id, relationship) {
  const member = draftHouseholdMembers.get(id);
  if (member) member.relationship_to_household_head = relationship;
}

function removeDraftHouseholdMember(id) {
  const selectedHead = document.getElementById('household-head').value;
  draftHouseholdMembers.delete(id);
  renderDraftHouseholdMembers(Number(selectedHead) === id ? '' : selectedHead);
}

async function editManagedHousehold(id, trigger = null, { focus = true } = {}) {
  const save = document.getElementById('household-save');
  save.dataset.actionPermission = 'households.update';
  save.hidden = !hasStaffPermission('households.update');
  save.style.display = hasStaffPermission('households.update') ? '' : 'none';
  const version = ++householdDetailVersion;
  try {
    const household = await householdApi(`/staff/households/${id}`);
    if (version !== householdDetailVersion) return;
    const editable = hasStaffPermission('households.update');
    clearHouseholdErrors();
    document.getElementById('household-editor-title').textContent = household.household_name || household.household_number;
    document.getElementById('household-name').value = household.household_name || '';
    document.getElementById('household-edit-id').value = String(household.id);
    document.getElementById('household-number').value = household.household_number;
    document.getElementById('household-number').readOnly = true;
    document.getElementById('household-draft-help').hidden = true;
    document.getElementById('household-address').value = household.address;
    syncHouseholdPuroks('household-purok', household.purok_id);
    document.getElementById('household-head-field').hidden = false;
    const head = document.getElementById('household-head');
    head.replaceChildren(new Option('No household head assigned', ''));
    household.members.filter(member => member.status === 'active').forEach(member => head.add(new Option(member.full_name, String(member.id))));
    head.value = String(household.head?.id || '');
    document.getElementById('household-members').innerHTML = `<h4>Household members (${Number(household.household_size)})</h4>${householdMembersMarkup(household, hasStaffPermission('households.remove'))}`;
    setHouseholdEditable(editable);
    showHouseholdEditor(trigger, { focus });
    document.getElementById('household-resident-search').value = '';
    document.getElementById('household-resident-relationship').value = '';
    document.getElementById('household-resident-head').checked = false;
    if (editable) void loadHouseholdResidents();
  } catch (error) { showToast(error.message, 'red'); }
}

async function saveManagedHousehold() {
  const button = document.getElementById('household-save');
  if (button.disabled) return;
  button.disabled = true;
  const id = document.getElementById('household-edit-id').value;
  const body = { household_name: document.getElementById('household-name').value.trim() || null, address: document.getElementById('household-address').value.trim(), purok_id: Number(document.getElementById('household-purok').value) || null };
  body.household_head_resident_id = Number(document.getElementById('household-head').value) || null;
  if (!id) {
    if (!body.household_head_resident_id) {
      button.disabled = false;
      return showHouseholdErrors('Select an existing active resident as household head.', { household_head_resident_id: ['Select an existing active resident as household head.'] });
    }
    body.household_number = document.getElementById('household-number').value.trim() || null;
    body.members = [...draftHouseholdMembers.values()].filter(member => member.id !== body.household_head_resident_id).map(member => ({ resident_id: member.id, relationship_to_household_head: member.relationship_to_household_head.trim() }));
    if (body.members.some(member => !member.relationship_to_household_head)) {
      button.disabled = false;
      return showHouseholdErrors('Enter the relationship of each member to the household head.');
    }
  }
  try {
    const payload = await householdApi(id ? `/staff/households/${id}` : '/staff/households', id ? 'PATCH' : 'POST', body);
    showToast(payload.message, 'green');
    await editManagedHousehold(payload.household.id, null, { focus: false });
    await loadManagedHouseholds();
    await loadResidents(residentCurrentPage);
    await refreshHouseholdDemographics();
  } catch (error) { showHouseholdErrors(error.message, error.fieldErrors); }
  finally { button.disabled = false; }
}

function searchHouseholdResidents() {
  clearTimeout(householdResidentTimer);
  householdMemberLookupVersion++;
  householdResidentTimer = setTimeout(() => loadHouseholdResidents(1), 250);
}

async function loadHouseholdResidents(page = 1) {
  const version = ++householdMemberLookupVersion;
  const query = new URLSearchParams({ search: document.getElementById('household-resident-search').value.trim(), page, per_page: 15 });
  try {
    const payload = await householdApi(`/staff/case-residents?${query}`);
    if (version !== householdMemberLookupVersion) return;
    const select = document.getElementById('household-resident-id');
    select.replaceChildren(new Option('Select a resident', ''));
    householdResidentOptions.clear();
    const householdId = document.getElementById('household-edit-id').value;
    payload.data.filter(resident => (!householdId || String(resident.household_id || '') !== householdId) && (householdId || !draftHouseholdMembers.has(resident.id))).forEach(resident => {
      householdResidentOptions.set(resident.id, resident);
      select.add(new Option(`${resident.full_name} — ${resident.resident_number}${resident.household ? ` — currently ${resident.household.household_number}` : ''}`, String(resident.id)));
    });
    householdPagination('household-resident-pagination', payload, 'loadHouseholdResidents', ['resident', 'residents']);
    if (!householdId) renderDraftHouseholdMembers();
  } catch (error) { if (version === householdMemberLookupVersion) showToast(error.message, 'red'); }
}

async function addManagedHouseholdMember() {
  const id = Number(document.getElementById('household-edit-id').value);
  const residentId = Number(document.getElementById('household-resident-id').value);
  if (!residentId) return showToast('Select a resident to add.', 'red');
  const label = document.getElementById('household-resident-id').selectedOptions[0].textContent;
  if (label.includes(' — currently ') && !(await confirmAction('Move this resident from their current household? Any previous head designation will be cleared.', { title: 'Move resident', confirmLabel: 'Move resident' }))) return;
  const isHead = document.getElementById('household-resident-head').checked;
  if (!id) {
    const resident = householdResidentOptions.get(residentId);
    if (!resident) return showToast('Search and select the resident again.', 'red');
    if (isHead && resident.status !== 'active') return showToast('The household head must be active.', 'red');
    draftHouseholdMembers.set(residentId, { id: residentId, full_name: resident.full_name, status: resident.status, relationship_to_household_head: document.getElementById('household-resident-relationship').value.trim() });
    renderDraftHouseholdMembers(isHead ? String(residentId) : document.getElementById('household-head').value);
    document.getElementById('household-resident-relationship').value = '';
    document.getElementById('household-resident-head').checked = false;
    void loadHouseholdResidents();
    return;
  }
  try {
    const payload = await householdApi(`/staff/households/${id}/members/${residentId}`, 'PATCH', {
      relationship_to_household_head: document.getElementById('household-resident-relationship').value.trim() || null,
      is_household_head: isHead
    });
    showToast(payload.message, 'green');
    await editManagedHousehold(id, null, { focus: false });
    await loadManagedHouseholds();
    await loadResidents(residentCurrentPage);
    await refreshHouseholdDemographics();
  } catch (error) { showToast(error.message, 'red'); }
}

async function removeManagedHouseholdMember(id, residentId) {
  const supervisorPassword = await confirmDestructiveAction('Remove this household membership? The resident record will be kept.', { title: 'Remove household member', confirmLabel: 'Confirm remove', danger: true });
  if (!supervisorPassword) return;
  try {
    const payload = await householdApi(`/staff/households/${id}/members/${residentId}`, 'DELETE', { super_admin_password: supervisorPassword });
    showToast(payload.message, 'green');
    await editManagedHousehold(id, null, { focus: false });
    await loadManagedHouseholds();
    await loadResidents(residentCurrentPage);
    await refreshHouseholdDemographics();
  } catch (error) { showToast(error.message, 'red'); }
}

async function populateManualResidentDropdown() {
  const select = document.getElementById('manual-resident-id');
  if (!select) return;
  try {
    const response = await fetch('/staff/case-residents?per_page=100', { headers: { 'Accept': 'application/json' } });
    if (!response.ok) return;
    const payload = await response.json();
    manualResidentsById.clear();
    select.innerHTML = '<option value="">Manual / legacy issuance</option>';
    payload.data.forEach(resident => {
      manualResidentsById.set(String(resident.id), resident);
      const option = document.createElement('option');
      option.value = resident.id;
      option.textContent = `${resident.resident_number} — ${resident.full_name}`;
      select.appendChild(option);
    });
    populateEligResidentDropdown(currentEligResidentId);
  } catch (error) {
    console.error('Resident selector failed:', error);
  }
}

function selectManualResident() {
  const resident = manualResidentsById.get(document.getElementById('manual-resident-id')?.value);
  if (!resident) return;
  document.getElementById('manual-resident-name').value = resident.full_name;
  document.getElementById('manual-resident-address').value = resident.address;
}

async function openViewResidentRequests(residentNumber) {
  const resident = RESIDENTS.find(item => item.id === residentNumber);
  if (!resident) return;
  try {
    const response = await fetch(`/staff/residents/${resident.databaseId}`, { headers: { 'Accept': 'application/json' } });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.message || 'Unable to load request history.');
    const requests = payload.document_requests || [];
    const rows = requests.length === 0
      ? workspaceStateRow(5, 'No linked document requests.')
      : requests.map(request => `<tr>
          <td>${escapeText(request.reference_code)}</td>
          <td>${escapeText(request.document_type)}</td>
          <td>${escapeText(String(request.created_at || '').slice(0, 10))}</td>
          <td><span class="badge badge-blue">${escapeText(request.status)}</span></td>
          <td>${escapeText(request.source || 'online')}</td>
        </tr>`).join('');
    document.getElementById('rr-detail-title').textContent = `${resident.name} — Request History`;
    document.getElementById('rr-detail-content').innerHTML = `<div class="table-scroll"><table class="tbl"><thead><tr><th>Code</th><th>Document</th><th>Date</th><th>Status</th><th>Source</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    closeModal('modal-view-resident');
    openModal('modal-rr-detail');
  } catch (error) {
    showToast(error.message, 'red');
  }
}

async function runEligibilityCheck() {
  const residentNumber = document.getElementById('elig-resident-select')?.value;
  const certificateCode = document.getElementById('elig-doc-select')?.value;
  const certificateType = CERTIFICATE_TYPES.find(type => type.id === certificateCode)?.label;
  const errors = {};
  if (!residentNumber) errors['elig-resident-select'] = ['Select a resident.'];
  if (!certificateCode) errors['elig-doc-select'] = ['Select a document type.'];
  if (Object.keys(errors).length > 0) {
    window.FormFeedback?.showErrors(errors, document.getElementById('modal-eligibility-check'));
    return;
  }

  const resident = findEligibilityResident(residentNumber);
  if (!resident?.databaseId || !certificateType) {
    window.FormFeedback?.showErrors({ 'elig-resident-select': ['The selected resident could not be matched. Select the resident again.'] }, document.getElementById('modal-eligibility-check'));
    return;
  }

  try {
    const query = new URLSearchParams({ certificate_type: certificateType });
    const response = await fetch(`/staff/residents/${resident.databaseId}/eligibility?${query}`, { headers: { 'Accept': 'application/json' } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 422 && payload?.errors) {
        const fieldErrors = {};
        if (payload.errors.certificate_type) fieldErrors['elig-doc-select'] = payload.errors.certificate_type;
        if (Object.keys(fieldErrors).length > 0) {
          window.FormFeedback?.showErrors(fieldErrors, document.getElementById('modal-eligibility-check'));
          return;
        }
      }
      throw new Error(payload?.message || 'Unable to check eligibility.');
    }
    const result = document.getElementById('elig-result');
    result.style.display = 'block';
    result.innerHTML = eligibilityResultHtml(payload);
    result.querySelector?.('[data-eligibility-complete]')?.addEventListener('click', () => {
      closeModal('modal-eligibility-check');
      void openResidentRecordForm({ id: payload.resident.id, resident_number: payload.resident.resident_number }, missingDetailKey(payload.missing_details?.[0]));
    });
    document.getElementById('elig-proceed-btn').style.display = eligibilityOutcome(payload) === 'eligible' ? 'block' : 'none';
    currentEligResidentId = resident.id;
  } catch (error) {
    showToast(error.message, 'red');
  }
}

/**
 * eligible: can be issued now. incomplete: nothing disqualifies the resident, but a staff verification or a record
 * detail is still missing. ineligible: a disqualification (standing, inactive record, prior certificate, hold).
 */
function eligibilityOutcome(payload) {
  const disqualified = Array.isArray(payload.disqualifications) ? payload.disqualifications.length > 0 : !payload.eligible;
  if (disqualified) return 'ineligible';
  return (payload.verifications || []).length || (payload.missing_details || []).length ? 'incomplete' : 'eligible';
}

function missingDetailKey(label) {
  return Object.keys(CERTIFICATE_DETAIL_LABELS).find(key => CERTIFICATE_DETAIL_LABELS[key] === label) || '';
}

function eligibilityResultHtml(payload) {
  const outcome = eligibilityOutcome(payload);
  const headings = { eligible: 'Eligible', incomplete: 'Eligible once completed', ineligible: 'Not eligible' };
  const list = (title, items) => items.length ? `<div class="eligibility-group"><span>${escapeText(adminText(title))}</span><ul>${items.map(item => `<li>${escapeText(item)}</li>`).join('')}</ul></div>` : '';
  const disqualifications = Array.isArray(payload.disqualifications) ? payload.disqualifications : (payload.eligible ? [] : payload.reasons || []);
  const missing = (payload.missing_details || []).map(label => adminText(label));
  const complete = missing.length && hasStaffPermission('records.update')
    ? `<button type="button" class="btn btn-xs btn-primary" data-eligibility-complete>${escapeText(adminText('Complete missing information'))}</button>`
    : '';
  return `<div class="eligibility-result ${outcome}" role="status">
      <strong>${escapeText(adminText(headings[outcome]))}</strong>
      <div>${escapeText(payload.resident.full_name)} — ${escapeText(payload.certificate_type)}</div>
      ${outcome === 'eligible' ? `<div>${escapeText(adminText('Every requirement on record is met.'))}</div>` : ''}
      ${list('Not eligible because', disqualifications)}
      ${list('Needs staff verification', payload.verifications || [])}
      ${list('Missing from the resident record', missing)}
      ${complete}
    </div>`;
}

function elig_proceedRequest() {
  const resident = findEligibilityResident(currentEligResidentId);
  const certificateCode = document.getElementById('elig-doc-select')?.value;
  const certificateType = CERTIFICATE_TYPES.find(type => type.id === certificateCode)?.label;
  if (!resident || !certificateType) return;
  document.getElementById('manual-resident-id').value = String(resident.databaseId);
  document.getElementById('manual-certificate-type').value = certificateType;
  selectManualResident();
  updateManualCertificateFee();
  closeModal('modal-eligibility-check');
  openCertificateFees();
}

let voterCurrentPage = 1;
let voterLastPage = 1;
let voterEligibilityFilter = '';
let voterPurokFilter = '';
let voterSearchTimer = null;
let voterRegistrations = [];
let voterEligibleResidents = [];

/** Only the newest voter list request may render; a slower earlier search must not overwrite it. */
let voterLoadVersion = 0;

async function loadVoterRegistry(page = 1, { background = false } = {}) {
  const liveContext = background ? { app: document.getElementById('app'), url: window.location.href } : null;
  if (!hasStaffPermission('voters.view')) return;
  const tbody = document.getElementById('voter-registry-tbody');
  if (!tbody) return;
  const version = ++voterLoadVersion;
  const columns = hasStaffPermission('voters.update') ? 8 : 7;
  if (!background && voterRegistrations.length === 0) tbody.innerHTML = workspaceStateRow(columns, 'Loading voter list...', 'loading');

  const query = new URLSearchParams({ page: String(page), per_page: '15' });
  const search = document.getElementById('voter-search')?.value.trim();
  if (search) query.set('search', search);
  if (voterEligibilityFilter) query.set('eligibility', voterEligibilityFilter);
  if (voterPurokFilter) query.set('purok', voterPurokFilter);

  try {
    const response = await fetch(`/staff/voter-registrations?${query}`, {
      signal: background ? window.SiteLiveUpdates?.signal : undefined, credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    });
    handleWorkspaceLiveAccess(response, background, liveContext);
    const payload = await response.json();
    if (version !== voterLoadVersion) return;
    if (!response.ok) throw new Error(payload?.message || 'Unable to load the voters list.');

    if (!acceptWorkspaceSnapshot('voters', payload, background, liveContext)) return;
    voterRegistrations = payload.data || [];
    voterEligibleResidents = payload.eligible_residents || [];
    voterCurrentPage = Number(payload.current_page || 1);
    voterLastPage = Number(payload.last_page || 1);
    populateVoterPurokFilter(payload.puroks || []);
    renderVoterRegistry(payload.total || 0);
    updateVoterSummary(payload.summary || {});
  } catch (error) {
    if (background) return;
    if (version === voterLoadVersion) {
      tbody.innerHTML = workspaceErrorRow(columns, error, 'loadVoterRegistry(voterCurrentPage || 1)');
      markStatsUnavailable(['voter-stat-total', 'voter-stat-sk-only', 'voter-stat-sk-regular', 'voter-stat-regular-only']);
    }
  }
}

function renderVoterRegistry(total) {
  const tbody = document.getElementById('voter-registry-tbody');
  if (!tbody) return;

  const canEdit = hasStaffPermission('voters.update');
  if (voterRegistrations.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${canEdit ? 8 : 7}" class="voter-empty-state"><strong>Walang nakitang botante.</strong><span>Subukang baguhin ang purok, age group, o search.</span></td></tr>`;
  } else {
    tbody.innerHTML = voterRegistrations.map(registration => {
      const eligibilityTone = registration.voter_eligibility === 'sk_only'
        ? 'amber'
        : registration.voter_eligibility === 'sk_and_regular' ? 'green' : 'blue';

      return `<tr>
        <td><span class="resident-number" data-no-admin-translate>${escapeText(registration.resident_number)}</span></td>
        <td><strong data-no-admin-translate>${escapeText(registration.resident_name)}</strong></td>
        <td><strong>${Number(registration.age)}</strong></td>
        <td data-no-admin-translate>${escapeText(registration.purok)}</td>
        <td>${workspaceBadge(registration.voter_eligibility_label, eligibilityTone)}</td>
        <td data-no-admin-translate>${escapeText(registration.precinct_number)}</td>
        <td data-no-admin-translate>${escapeText(registration.cluster_number)}</td>
        ${canEdit ? `<td><div class="resident-actions">${registration.integrity_valid === false
          ? '<span class="badge badge-red" title="Updates are blocked until an administrator reviews this record.">Locked for review</span>'
          : `<button type="button" class="btn btn-xs" onclick="openEditVoter(${Number(registration.id)})" aria-label="Edit voter record of ${escapeText(registration.resident_name)}">Edit</button>`}</div></td>` : ''}
      </tr>`;
    }).join('');
  }

  renderPager('voter-pagination', { page: voterCurrentPage, lastPage: voterLastPage, total, loader: 'loadVoterRegistry' });
}

function updateVoterSummary(summary) {
  const values = {
    'voter-stat-total': summary.total || 0,
    'voter-stat-sk-only': summary.sk_only || 0,
    'voter-stat-sk-regular': summary.sk_and_regular || 0,
    'voter-stat-regular-only': summary.regular_only || 0
  };
  Object.entries(values).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (element) element.textContent = Number(value).toLocaleString();
  });
}

function filterVoterRegistry() {
  clearTimeout(voterSearchTimer);
  voterSearchTimer = setTimeout(() => loadVoterRegistry(1), 250);
}

function filterVoterEligibility(eligibility, element) {
  document.querySelectorAll('#screen-voters .status-pill').forEach(pill => { pill.classList.remove('active'); pill.setAttribute?.('aria-pressed', 'false'); });
  element?.classList.add('active');
  element?.setAttribute?.('aria-pressed', 'true');
  voterEligibilityFilter = eligibility;
  loadVoterRegistry(1);
}

/** Voter KPI cards count every active registration, so search and purok are cleared before the age group is applied. */
function showVoterKpi(eligibility) {
  const search = document.getElementById('voter-search');
  if (search) search.value = '';
  const purok = document.getElementById('voter-purok-filter');
  if (purok) purok.value = '';
  voterPurokFilter = '';
  clearTimeout(voterSearchTimer);
  const pill = [...document.querySelectorAll('#screen-voters .voter-filter-pills .status-pill')]
    .find(button => (button.getAttribute('onclick') || '').includes(`'${eligibility}'`));
  filterVoterEligibility(eligibility, pill);
  revealKpiResults(document.querySelector('#screen-voters .voter-search-row'));
}

/** Demographics "Registered Voters" counts the same registry as the Voters module's total. */
async function openVoterRegistryFromDemographics() {
  await showScreen('voters', findNavItem('voters'));
  showVoterKpi('');
}

function filterVoterPurok(purok) {
  voterPurokFilter = purok;
  loadVoterRegistry(1);
}

function populateVoterPurokFilter(puroks) {
  const select = document.getElementById('voter-purok-filter');
  if (!select || select.options.length > 1) return;

  puroks.forEach(purok => {
    const option = document.createElement('option');
    option.value = purok;
    option.textContent = purok;
    select.appendChild(option);
  });
}

function populateVoterResidentSelect() {
  const select = document.getElementById('voter-resident-id');
  if (!select) return;

  select.innerHTML = '<option value="">Pumili ng resident edad 15 pataas...</option>';
  voterEligibleResidents.forEach(resident => {
    const option = document.createElement('option');
    option.value = resident.id;
    option.textContent = `${resident.resident_number} — ${resident.full_name}, ${resident.age} (${resident.purok}) — ${resident.voter_eligibility_label}`;
    select.appendChild(option);
  });
}

/** The registration being edited, or null while the dialog adds a new voter. */
let editingVoterRegistration = null;

/** Switch the shared voter dialog between adding a voter and editing an existing registration. */
function setVoterDialogMode(registration) {
  editingVoterRegistration = registration;
  const editing = registration !== null;
  document.getElementById('voter-modal-title').textContent = adminText(editing ? 'Edit Voter' : 'Add Voter');
  const subtitle = document.getElementById('voter-modal-sub');
  if (subtitle) {
    subtitle.dataset.addText ??= subtitle.textContent;
    subtitle.textContent = editing ? adminText('Update the voter information of this resident. Every change is recorded in the audit log.') : subtitle.dataset.addText;
  }
  document.getElementById('voter-resident-group').hidden = editing;
  document.getElementById('voter-resident-readonly').hidden = !editing;
  document.getElementById('voter-status-group').hidden = !editing;
  document.getElementById('voter-comelec-label').textContent = adminText(editing ? 'COMELEC / Voter Number' : 'COMELEC / Voter Number *');
  const hint = document.getElementById('voter-comelec-hint');
  hint.hidden = !editing;
  hint.textContent = editing ? adminText('Saved as :number. Leave blank to keep it.', { number: registration.masked_comelec_voter_number || '—' }) : '';
}

async function openVoterRegistration() {
  if (voterEligibleResidents.length === 0) await loadVoterRegistry(1);
  setVoterDialogMode(null);
  populateVoterResidentSelect();
  document.getElementById('voter-resident-id').value = '';
  document.getElementById('voter-comelec-number').value = '';
  document.getElementById('voter-precinct').value = '';
  document.getElementById('voter-cluster').value = '';
  document.getElementById('voter-registration-date').value = '';
  openModal('modal-voter-registration');
}

function openEditVoter(registrationId) {
  const registration = voterRegistrations.find(item => Number(item.id) === Number(registrationId));
  if (!registration) return;
  setVoterDialogMode(registration);
  document.getElementById('voter-resident-name').textContent = `${registration.resident_name} — ${registration.resident_number}`;
  document.getElementById('voter-comelec-number').value = '';
  document.getElementById('voter-precinct').value = registration.precinct_number || '';
  document.getElementById('voter-cluster').value = registration.cluster_number || '';
  document.getElementById('voter-registration-date').value = registration.registration_date || '';
  document.getElementById('voter-status').value = registration.status || 'active';
  openModal('modal-voter-registration');
}

async function saveVoterRegistration() {
  const editing = editingVoterRegistration;
  const fields = {
    comelec_voter_number: document.getElementById('voter-comelec-number')?.value.trim(),
    precinct_number: document.getElementById('voter-precinct')?.value.trim(),
    cluster_number: document.getElementById('voter-cluster')?.value.trim(),
    registration_date: document.getElementById('voter-registration-date')?.value,
  };
  const payload = editing
    ? { ...fields, status: document.getElementById('voter-status')?.value, version: Number(editing.version) }
    : { resident_id: Number(document.getElementById('voter-resident-id')?.value), ...fields, status: 'active' };
  const button = document.getElementById('voter-save-button');
  if (button) button.disabled = true;

  try {
    const response = await fetch(editing ? `/staff/voter-registrations/${Number(editing.id)}` : '/staff/voter-registrations', {
      method: editing ? 'PATCH' : 'POST',
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', ...csrfRequestHeaders() },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) {
      const message = result?.errors ? Object.values(result.errors).flat()[0] : result?.message;
      throw new Error(message || 'Hindi ma-save ang voter record.');
    }

    closeModal('modal-voter-registration');
    showToast(editing ? 'Voter record updated.' : 'Naidagdag na ang botante.', 'green');
    await loadVoterRegistry(editing ? voterCurrentPage : 1);
  } catch (error) {
    showToast(error.message || 'Hindi ma-save ang voter record.', 'red');
  } finally {
    if (button) button.disabled = false;
  }
}

function exportVoterRegistry() {
  const query = new URLSearchParams();
  const search = document.getElementById('voter-search')?.value.trim();
  if (search) query.set('search', search);
  if (voterEligibilityFilter) query.set('eligibility', voterEligibilityFilter);
  if (voterPurokFilter) query.set('purok', voterPurokFilter);
  window.location.href = `/staff/voter-registrations-export?${query}`;
}

function openRejectRequest(requestId, referenceCode, event) {
  event?.stopPropagation();
  document.getElementById('reject-request-id').value = String(requestId);
  document.getElementById('reject-request-code').textContent = `${referenceCode} — the reason will be saved in the request audit record.`;
  document.getElementById('reject-request-reason').value = '';
  openModal('modal-reject-request');
}

async function confirmRejectRequest() {
  const requestId = document.getElementById('reject-request-id')?.value;
  const reason = document.getElementById('reject-request-reason')?.value.trim();
  if (!requestId || !reason || reason.length < 10) {
    const field = document.getElementById('reject-request-reason');
    if (field && window.FormFeedback) {
      window.FormFeedback.markInvalid(field, adminText('Enter a clear rejection reason of at least 10 characters.'));
      field.focus();
    } else {
      showToast('Enter a clear rejection reason of at least 10 characters.', 'red');
    }
    return;
  }

  const button = document.getElementById('reject-request-submit');
  if (button) button.disabled = true;

  try {
    const response = await fetch(`/staff/document-requests/${requestId}/status`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', ...csrfRequestHeaders() },
      body: JSON.stringify({ status: 'rejected', rejection_reason: reason })
    });
    const payload = await response.json();
    if (!response.ok) {
      const message = payload?.errors ? Object.values(payload.errors).flat()[0] : payload?.message;
      throw new Error(message || 'Unable to reject the request.');
    }
    closeModal('modal-reject-request');
    showToast(payload.message, 'green');
    await refreshDocumentRequestsLive();
  } catch (error) {
    showToast(error.message, 'red');
  } finally {
    if (button) button.disabled = false;
  }
}

let workspaceInitializationVersion = 0;

async function initializePersonnelWorkspace() {
  const workspace = document.getElementById('app');
  if (!workspace) return;
  const initializationVersion = ++workspaceInitializationVersion;
  isLightMode = document.body.classList.contains('light-mode');
  const authenticatedUser = window.AUTHENTICATED_USER;
  if (authenticatedUser) {
    // Browser Back or Forward can restore the workspace as it was first loaded while the address names a screen
    // opened in place later (showScreen() pushes its URL), so the address decides, as it does for popstate.
    const screen = screenForAddress() || window.ADMIN_ACTIVE_SCREEN || 'dashboard';
    launchApp(authenticatedUser.name, authenticatedUser.role);
    const navigation = findNavItem(screen);
    if (navigation && navigation.style.display !== 'none') showScreen(screen, navigation, false);

    restoreAdminFiltersFromUrl();
    if (['demographics.view', 'records.view', 'households.view', 'voters.view', 'documents.view'].some(hasStaffPermission)) await loadPuroks();
    if (initializationVersion !== workspaceInitializationVersion || document.getElementById('app') !== workspace) return;
    if (hasStaffPermission('dashboard.view')) startDashboardLiveRefresh();
    if (hasStaffPermission('documents.view')) { startDocumentRequestLiveRefresh(); void refreshIssuedCertificates(); }
    if (hasStaffPermission('records.view')) await loadResidents(residentCurrentPage);
    else if (['documents.view', 'voters.view', 'households.view'].some(hasStaffPermission)) {
      const lookup = await householdApi('/staff/case-residents?per_page=100');
      RESIDENTS.splice(0, RESIDENTS.length, ...lookup.data.map(residentFromApi));
    }
    if (initializationVersion !== workspaceInitializationVersion || document.getElementById('app') !== workspace) return;
    populateManualResidentDropdown();
    if (hasStaffPermission('voters.view')) loadVoterRegistry();
  }
}

document.addEventListener('livewire:navigated', initializePersonnelWorkspace);
document.addEventListener('livewire:navigating', () => {
  workspaceInitializationVersion++;
  [clockTimer, auditRefreshTimer, documentRequestLiveTimer, dashboardLiveTimer].forEach(timer => {
    if (timer !== null) clearInterval(timer);
  });
  clockTimer = auditRefreshTimer = documentRequestLiveTimer = dashboardLiveTimer = null;
});

function restoreAdminFiltersFromUrl() {
  const query = new URLSearchParams(window.location?.search || '');
  if (window.ADMIN_ACTIVE_SCREEN === 'records') {
    const search = document.getElementById('residents-search');
    if (search) search.value = query.get('search') || '';
    residentStatusFilter = ['active', 'inactive', 'senior', 'archived'].includes(query.get('status')) ? query.get('status') : '';
    residentSpecialGroupFilter = SPECIAL_GROUP_META[query.get('special_group')] ? query.get('special_group') : '';
    renderResidentGroupFilter();
    const page = Number(query.get('page'));
    residentCurrentPage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  }
  if (window.ADMIN_ACTIVE_SCREEN === 'audit') {
    const search = document.getElementById('audit-search');
    if (search) search.value = query.get('search') || '';
    auditCurrentSearch = (query.get('search') || '').toLowerCase();
    const date = document.getElementById('audit-date-filter');
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '')) date.value = query.get('date');
  }
}

/** The workspace screen whose URL is the current address, if any. */
function screenForAddress() {
  const entry = Object.entries(window.ADMIN_SCREEN_ROUTES || {}).find(([, url]) => new URL(url, window.location.href).pathname === window.location.pathname);
  return entry ? entry[0] : null;
}

window.addEventListener('popstate', event => {
  if (event?.state?.alpine) return;
  const screen = screenForAddress();
  if (screen) showScreen(screen, findNavItem(screen), false);
});

/**
 * Phones and tablets (below 1024px): the sidebar is a drawer opened by the Menu button. Opening moves focus into
 * it; closing with Escape returns focus to Menu. On wider screens the sidebar is always shown and this only
 * keeps aria-expanded in step.
 */
function toggleNavigation(force, { restoreFocus = false } = {}) {
  const sidebar = document.getElementById('admin-navigation');
  if (!sidebar) return;
  const wasOpen = sidebar.classList.contains('is-open');
  const open = force ?? !wasOpen;
  sidebar.classList.toggle('is-open', open);
  const button = document.querySelector('.mobile-menu-button');
  button?.setAttribute('aria-expanded', String(open));
  const isDrawer = button && getComputedStyle(button).display !== 'none';
  if (open && !wasOpen && isDrawer) sidebar.querySelector('.nav-item')?.focus();
  if (!open && wasOpen && isDrawer && restoreFocus) button.focus();
}

// A click outside the open drawer closes it, as Escape does.
document.addEventListener('click', event => {
  const sidebar = document.getElementById('admin-navigation');
  if (!sidebar?.classList.contains('is-open') || sidebar.contains(event.target) || event.target.closest?.('.mobile-menu-button')) return;
  toggleNavigation(false);
});

document.addEventListener('keydown', event => {
  const modal = topOpenModal();
  if (event.key === 'Escape') {
    if (modal) closeModal(modal.id);
    else toggleNavigation(false, { restoreFocus: true });
  }
  if (event.key === 'Tab' && modal) {
    const controls = [...modal.querySelectorAll('button, a[href], input, select, textarea, [tabindex="0"]')].filter(element => !element.disabled && element.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
});

document.addEventListener('livewire:navigated', () => {
  if (!document.getElementById('app')) return;
  const themeLabel = document.getElementById('theme-label');
  if (themeLabel) themeLabel.textContent = isLightMode ? 'Dark Mode' : 'Light Mode';
  document.querySelectorAll('.nav-item[onclick], .dark-mode-toggle, .notif-badge-wrap, .modal-close:not(button)').forEach(element => {
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
    element.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); element.click(); } });
  });
  document.querySelectorAll('.form-group').forEach((group, index) => {
    const label = group.querySelector('.form-label');
    const field = group.querySelector('input:not([type="hidden"]), select, textarea');
    if (label && field && !field.labels?.length) { label.id ||= `field-label-${index}`; field.setAttribute('aria-labelledby', label.id); }
  });
});


async function loadResidentPortalAccount(residentId) {
  const panel = document.getElementById('resident-portal-account');
  try {
    const resident = await adminRequest(`/staff/residents/${residentId}`);
    if (!panel?.isConnected) return;
    const account = resident.portal_account;
    panel.innerHTML = `<h3>Resident Portal account</h3><p>Resident record: ${escapeText(resident.status)}</p>`;
    if (account.registered) {
      panel.innerHTML += `<p>Account: <strong>${account.is_active ? 'Active' : 'Suspended'}</strong></p><p>${escapeText(account.email)} &middot; Created ${escapeText(account.created_at)}</p><p>Last login: ${escapeText(account.last_login || 'Not yet recorded')}</p>
        <p>Email confirmed: <strong>${account.email_verified ? 'Yes' : 'Not yet (document requests are closed until it is)'}</strong></p>
        <p>Activated with: <strong>${escapeText(({ staff_code: 'Staff-issued code', email_self_service: 'Email self-service (identity not checked by staff)', unknown: 'Not recorded' })[account.activation] || 'Not recorded')}</strong></p>
        ${account.activation === 'email_self_service' ? `<p class="resident-detail-hint">${escapeText('This account was created through the removed email self-service step. Check the resident\'s valid ID in person; suspend the account if their identity cannot be confirmed.')}</p>` : ''}`;
      // The server lets every administrator (Super Admin or active Captain) suspend or reactivate; show the button to both.
      if (window.AUTHENTICATED_USER?.is_administrator) panel.innerHTML += `<button class="btn btn-sm" onclick="changePortalAccountStatus(${residentId}, ${!account.is_active}, this)">${account.is_active ? 'Suspend' : 'Reactivate'} portal account</button>`;
    } else {
      panel.innerHTML += '<p>Not registered. Verify the resident in person before issuing their private activation code.</p>';
      if (resident.status === 'active' && hasStaffPermission('records.activate')) panel.innerHTML += `<button class="btn btn-sm btn-primary" onclick="issuePortalActivation(${residentId}, this)">Issue activation code</button><div id="resident-activation-result"></div>`;
    }
  } catch (error) { if (panel?.isConnected) panel.textContent = error.message; }
}

async function issuePortalActivation(residentId, button) {
  if (button.disabled) return;
  button.disabled = true;
  if (!(await confirmAction('Confirm that you checked this resident\'s valid ID in person. The code works once and expires in 24 hours; any previous code stops working.', { title: 'Issue activation code', confirmLabel: 'I checked the ID, issue code' }))) {
    button.disabled = false;
    return;
  }
  const output = document.getElementById('resident-activation-result');
  try {
    const result = await adminRequest(`/staff/residents/${residentId}/portal-activation`, { method: 'POST', body: JSON.stringify({ identity_checked: true }) });
    if (output?.isConnected && button.closest('.modal-overlay')?.classList.contains('show')) output.innerHTML = `<p>${escapeText(result.message)}</p><label for="resident-activation-code">Private activation code</label><input id="resident-activation-code" class="form-input" readonly autocomplete="off" value="${escapeText(result.activation_code)}"><p>Expires: ${escapeText(result.expires_at)}</p>`;
  } catch (error) { showToast(error.message, 'red'); }
  finally { button.disabled = false; }
}

async function changePortalAccountStatus(residentId, active, button) {
  if (button.disabled) return;
  button.disabled = true;
  if (!(await confirmAction(`${active ? 'Reactivate' : 'Suspend'} this portal account? Resident records and request history will be retained.`, { title: `${active ? 'Reactivate' : 'Suspend'} portal account`, confirmLabel: active ? 'Reactivate' : 'Suspend', danger: !active }))) {
    button.disabled = false;
    return;
  }
  try {
    await adminRequest(`/admin/residents/${residentId}/portal-account`, { method: 'PATCH', body: JSON.stringify({ is_active: active }) });
    await loadResidentPortalAccount(residentId);
  } catch (error) { showToast(error.message, 'red'); button.disabled = false; }
}


function openVotersImport() {
  document.getElementById('voters-import-file').value = '';
  const result = document.getElementById('voters-import-result');
  result.textContent = '';
  result.hidden = true;
  openModal('modal-voters-import');
}

async function importVotersCsv() {
  const button = document.getElementById('voters-import-button');
  if (!button || button.disabled) return;
  const file = document.getElementById('voters-import-file')?.files?.[0];
  const result = document.getElementById('voters-import-result');
  if (!file) {
    result.textContent = adminText('Pumili muna ng CSV file.');
    result.hidden = false;
    return;
  }
  const data = new FormData();
  data.append('file', file);
  button.disabled = true;
  result.textContent = 'Importing voters...';
  result.hidden = false;
  try {
    const response = await fetch('/staff/voter-registrations-import', {
      method: 'POST', credentials: 'same-origin',
      headers: { Accept: 'application/json', ...csrfRequestHeaders() }, body: data
    });
    const payload = await response.json();
    if (!response.ok) {
      const messages = payload.errors ? Object.values(payload.errors).flat() : [payload.message || 'Import failed.'];
      throw new Error(messages.join(' '));
    }
    const skippedRows = Array.isArray(payload.skipped) ? payload.skipped : [];
    result.textContent = `${adminText('Imported voter records:')} ${Number(payload.imported)}.`
      + (skippedRows.length ? ` ${adminText('Skipped existing records:')} ${skippedRows.length} (${skippedRows.map(row => `${adminText('row')} ${Number(row.row)}`).join(', ')}).` : '');
    document.getElementById('voters-import-file').value = '';
    await loadVoterRegistry(1);
  } catch (error) {
    result.textContent = error.message || adminText('Hindi natapos ang import. Tingnan ang voters list bago subukan ulit.');
  } finally {
    button.disabled = false;
  }
}

if (typeof MutationObserver !== 'undefined') {
const staffActionObserver = new MutationObserver(records => {
  records.forEach(record => record.addedNodes.forEach(node => {
    if (node.nodeType === 1) {
      if (node.matches('[data-action-permission]') && !node.dataset.actionPermission.split('|').some(hasStaffPermission)) { node.hidden = true; node.style.display = 'none'; }
      applyStaffActionVisibility(node);
    }
  }));
});
staffActionObserver.observe(document.body, { childList: true, subtree: true });

}


/** Compare data before painting a background refresh, preserving the last successful view on failures. */
const workspaceLiveSnapshots = new Map();
function acceptWorkspaceSnapshot(key, payload, background, context) {
  if (background && (context.app !== document.getElementById('app') || context.url !== window.location.href || window.SiteLiveUpdates?.isPaused())) return false;
  const signature = JSON.stringify(payload);
  const changed = workspaceLiveSnapshots.get(key) !== signature;
  workspaceLiveSnapshots.set(key, signature);
  return !background || changed;
}

/** The shared scheduler refreshes only the visible module and leaves its filters and page number intact. */
async function refreshWorkspaceLive() {
  if (auditRefreshTimer !== null) { clearInterval(auditRefreshTimer); auditRefreshTimer = null; }
  const screen = document.querySelector('#app .content.active')?.id;
  const options = { background: true };
  switch (screen) {
    case 'screen-dashboard':
      if (['demographics.view', 'records.view', 'households.view', 'voters.view', 'documents.view'].some(hasStaffPermission)) await loadPuroks(options);
      break;
    case 'screen-records': if (hasStaffPermission('records.view')) await loadResidents(residentCurrentPage, options); break;
    case 'screen-voters': await loadVoterRegistry(voterCurrentPage, options); break;
    case 'screen-incidents': await loadIncidents(incidentCurrentPage, options); break;
    case 'screen-request-records':
      await loadRequestRecords(rrCurrentPage, options);
      if (typeof loadRestrictions === 'function') await loadRestrictions(restrictionCurrentPage, options);
      break;
    case 'screen-users': await reloadUsers(options); break;
    case 'screen-audit': await reloadAuditLog(options); break;
    case 'screen-demographics': await loadPuroks(options); break;
    case 'screen-certificates': await refreshIssuedCertificates(issuedCertificatesPage, options); break;
  }
  if (screen !== 'screen-dashboard' && hasStaffPermission('dashboard.view') && !window.SiteLiveUpdates?.isPaused()) {
    await refreshDashboardStats(options);
  }
}


/** A changed account or permission requires the server to choose the next authorized page. */
function handleWorkspaceLiveAccess(response, background, context) {
  if (background && [401, 403, 419].includes(response.status) && context.app === document.getElementById('app') && context.url === window.location.href) {
    window.SiteLiveUpdates?.accessChanged();
  }
}
