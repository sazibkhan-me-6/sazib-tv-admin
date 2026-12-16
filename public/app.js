/**
 * Sazib TV Admin Control Center
 * Complete Channel & Customer Control Suite
 */

const STORAGE_KEY = 'sazibtv_admin_channels_v7';
const CUST_STORAGE_KEY = 'sazibtv_admin_customers_v2';
const API_URL = '/api/channels';
const API_CUST_URL = '/api/customers';

// Application State
let channels = [];
let filteredChannels = [];
let customers = [];
let filteredCustomers = [];
let isServerMode = false;

// Channel UI State
let currentPage = 1;
let pageSize = 15;
let currentSort = 'default';
let currentCategoryFilter = 'all';
let currentStatusFilter = 'all';
let searchQuery = '';

// Customer UI State
let customerSearchQuery = '';
let customerPlanFilter = 'all';
let customerStatusFilter = 'all';
let customerAgentFilter = 'all';
let selectedCustomerForRenew = null;

function isAgentManager() {
  return !!(currentAdmin && currentAdmin.role === 'Agent Manager' && !currentAdmin.isPrimary);
}

function canManageCustomer(c) {
  if (!c) return false;
  if (isAgentManager()) {
    if (c.agentId !== currentAdmin.id) {
      showToast('⛔ Access Denied: You can only manage your own customers.', 'error');
      return false;
    }
  }
  return true;
}

// Video Player Instance
let hlsInstance = null;

// DOM Helper
const $ = (id) => document.getElementById(id);

// Safe String Escaping
function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, m => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[m]));
}

// Toast Notifications
function showToast(message, type = 'info') {
  const container = $('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const icon = type === 'success' ? '✅' : type === 'error' ? '❌' : 'ℹ️';
  toast.innerHTML = `<span>${icon}</span> <span>${esc(message)}</span>`;

  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// Initialize Application
async function initApp() {
  $('backend-status-text').textContent = 'Connecting...';
  
  // 1. Always load persisted localStorage customers FIRST (with permanent backup fallback) so reload NEVER wipes data
  const savedLocalCustomers = loadFromLocalStorage(CUST_STORAGE_KEY) || loadFromLocalStorage('sazibtv_admin_customers_permanent_backup');
  const deletedIds = new Set(loadFromLocalStorage('sazibtv_deleted_customers_v1') || []);
  if (Array.isArray(savedLocalCustomers) && savedLocalCustomers.length > 0) {
    customers = savedLocalCustomers.filter(c => !deletedIds.has(c.id));
    // Re-sync warm customer list to main site /api/customers on reload so customers never lose session
    fetch('https://tofun-tv.vercel.app/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync', customers })
    }).catch(() => {});
  }

  // Try loading channels & customers from API
  try {
    const [chRes, custRes] = await Promise.all([
      fetch(API_URL),
      fetch(API_CUST_URL)
    ]);

    if (chRes.ok) {
      const data = await chRes.json();
      if (Array.isArray(data) && data.length > 0) {
        channels = data;
        isServerMode = true;
        setServerStatus(true);
        saveToLocalStorage(STORAGE_KEY, channels);
      }
    }

    // Only merge server customers that are NOT already in localStorage & NOT deleted
    if (custRes.ok) {
      const custData = await custRes.json();
      if (Array.isArray(custData)) {
        if (!customers || customers.length === 0) {
          customers = custData.filter(c => !deletedIds.has(c.id));
        } else {
          for (const item of custData) {
            if (!item || deletedIds.has(item.id)) continue;
            const exists = customers.some(c =>
              c.id === item.id ||
              (item.phone && c.phone && String(c.phone).trim() === String(item.phone).trim())
            );
            if (!exists) customers.push(item);
          }
        }
        saveToLocalStorage(CUST_STORAGE_KEY, customers);
      }
    }
  } catch (err) {
    console.log('Backend API unreachable, running in Local / Offline Mode.');
  }

  // Fallback to local storage or bundled files if API failed
  if (!channels || channels.length === 0) {
    const localChannels = loadFromLocalStorage(STORAGE_KEY);
    if (localChannels && localChannels.length > 0) {
      channels = localChannels;
    } else if (window.INITIAL_CHANNELS && window.INITIAL_CHANNELS.length > 0) {
      channels = window.INITIAL_CHANNELS;
      saveToLocalStorage(STORAGE_KEY, channels);
    } else {
      try {
        const res = await fetch('defaultChannels.json');
        if (res.ok) {
          const data = await res.json();
          channels = data.map((c, idx) => ({
            id: c.id || `ch-${idx}`,
            name: c.name || 'Unnamed Channel',
            url: c.url || '',
            category: c.group || c.category || 'General',
            group: c.group || c.category || 'General',
            logo: c.logo || '',
            webUrl: c.webUrl || '',
            active: c.active !== undefined ? c.active : true
          }));
          saveToLocalStorage(STORAGE_KEY, channels);
        }
      } catch (e) {
        channels = [];
      }
    }
  }

  if (!customers || customers.length === 0) {
    const localCust = loadFromLocalStorage(CUST_STORAGE_KEY);
    if (localCust && localCust.length > 0) {
      customers = localCust;
    } else if (window.INITIAL_CUSTOMERS && window.INITIAL_CUSTOMERS.length > 0) {
      customers = window.INITIAL_CUSTOMERS;
      saveToLocalStorage(CUST_STORAGE_KEY, customers);
    } else {
      try {
        const res = await fetch('customers.json');
        if (res.ok) {
          customers = await res.json();
          saveToLocalStorage(CUST_STORAGE_KEY, customers);
        }
      } catch (e) {
        customers = [];
      }
    }
  }

  if (!isServerMode) setServerStatus(false);

  setupCategoriesDatalist();
  render();
  renderCustomers();
}

function setServerStatus(online) {
  const dot = document.querySelector('.status-dot');
  const text = $('backend-status-text');
  const label = $('app-mode-label');

  if (online) {
    if (dot) dot.style.background = '#10b981';
    if (text) text.textContent = 'Server Online (Port 3000)';
    if (label) {
      label.textContent = 'Node Server API Connected';
      label.className = 'badge badge-server';
    }
  } else {
    if (dot) dot.style.background = '#f59e0b';
    if (text) text.textContent = 'Browser Standalone Mode';
    if (label) {
      label.textContent = 'Standalone Browser Mode';
      label.className = 'badge badge-local';
    }
  }
}

function loadFromLocalStorage(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function saveToLocalStorage(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {}
}

// Persist Channels
async function persistChannels(silent = false) {
  saveToLocalStorage(STORAGE_KEY, channels);

  if (isServerMode) {
    try {
      await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(channels)
      });
      if (!silent) showToast('Channels saved to server!', 'success');
    } catch (err) {
      if (!silent) showToast('Saved locally in browser', 'info');
    }
  } else {
    if (!silent) showToast('Saved to browser storage', 'success');
  }

  setupCategoriesDatalist();
  render();
}

// Persist Customers (Permanent LocalStorage Backup + Main Site Live Sync + Google Sheet Auto-Sync)
async function persistCustomers(silent = false) {
  saveToLocalStorage(CUST_STORAGE_KEY, customers);
  saveToLocalStorage('sazibtv_admin_customers_permanent_backup', customers);

  if (isServerMode) {
    try {
      await fetch(API_CUST_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(customers)
      });
    } catch (err) {}
  }

  // Immediately sync updated customer list to main website (/api/customers) for live access control
  try {
    fetch('https://tofun-tv.vercel.app/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync', customers })
    }).catch(() => {});
  } catch {}

  // Auto-push ALL customers to Google Sheet whenever configured
  if (typeof pushAllCustomersToGoogleSheet === 'function') {
    const cfg = loadGoogleSheetConfig();
    if (cfg.scriptUrl) {
      pushAllCustomersToGoogleSheet(true);
    }
  }

  if (!silent) showToast('Customers saved & synced!', 'success');
  renderCustomers();
}

// ==========================================
// CUSTOMER MANAGEMENT LOGIC
// ==========================================

function renderCustomers() {
  const today = new Date().toISOString().split('T')[0];
  const agentOnly = isAgentManager();

  // Base list: Agent Manager sees ONLY their own customers; Admin sees all
  const scopedCustomers = agentOnly
    ? customers.filter(c => c.agentId === currentAdmin.id)
    : customers;

  // Update Agent Personal Summary Banner
  const agentBanner = $('agent-self-banner');
  if (agentBanner) {
    if (agentOnly) {
      agentBanner.style.display = 'flex';
      if ($('agent-self-title')) $('agent-self-title').textContent = `${currentAdmin.name} (${currentAdmin.username}) — My Customer Panel`;
      const agActive = scopedCustomers.filter(c => c.status === 'active' && (!c.expiresAt || c.expiresAt >= today)).length;
      const agExpired = scopedCustomers.filter(c => c.status !== 'blocked' && c.expiresAt && c.expiresAt < today).length;
      const agBlocked = scopedCustomers.filter(c => c.status === 'blocked').length;
      if ($('agent-self-total')) $('agent-self-total').textContent = scopedCustomers.length;
      if ($('agent-self-active')) $('agent-self-active').textContent = agActive;
      if ($('agent-self-expired')) $('agent-self-expired').textContent = agExpired;
      if ($('agent-self-blocked')) $('agent-self-blocked').textContent = agBlocked;
    } else {
      agentBanner.style.display = 'none';
    }
  }

  // Hide global Google Sheet box & Agent filter dropdown from Agent Managers
  const gsheetBox = document.querySelector('.gsheet-box');
  if (gsheetBox) gsheetBox.style.display = agentOnly ? 'none' : '';
  if ($('cust-filter-agent')) $('cust-filter-agent').style.display = agentOnly ? 'none' : '';

  // 1. Filter
  filteredCustomers = scopedCustomers.filter(c => {
    const q = customerSearchQuery;
    const nameMatch = (c.name || '').toLowerCase().includes(q);
    const phoneMatch = (c.phone || '').toLowerCase().includes(q);
    const emailMatch = (c.email || '').toLowerCase().includes(q);
    const codeMatch = (c.code || '').toLowerCase().includes(q);
    const agentNameMatch = (c.agentName || '').toLowerCase().includes(q);
    const matched = nameMatch || phoneMatch || emailMatch || codeMatch || agentNameMatch;

    const planMatched = customerPlanFilter === 'all' || c.plan === customerPlanFilter;

    let agentMatched = true;
    if (!agentOnly && customerAgentFilter !== 'all') {
      if (customerAgentFilter === 'direct') agentMatched = !c.agentId;
      else agentMatched = c.agentId === customerAgentFilter;
    }

    let statusMatched = true;
    const isExpired = c.expiresAt && c.expiresAt < today;
    if (customerStatusFilter === 'active') statusMatched = c.status === 'active' && !isExpired;
    if (customerStatusFilter === 'expired') statusMatched = isExpired || c.status === 'expired';
    if (customerStatusFilter === 'blocked') statusMatched = c.status === 'blocked';

    return matched && planMatched && agentMatched && statusMatched;
  });

  // 2. Stats (Scoped to Agent when logged in as Agent Manager)
  $('cust-total').textContent = scopedCustomers.length;
  $('cust-active').textContent = scopedCustomers.filter(c => c.status === 'active' && (!c.expiresAt || c.expiresAt >= today)).length;

  // Keep Agent Management Table & Dropdowns live-synced
  if (typeof renderAgentManagement === 'function') renderAgentManagement();
  if (typeof populateAgentDropdowns === 'function') populateAgentDropdowns();

  const rows = $('cust-rows');
  const empty = $('cust-empty');

  if (filteredCustomers.length === 0) {
    rows.innerHTML = '';
    empty.hidden = false;
    return;
  }

  empty.hidden = true;
  rows.innerHTML = filteredCustomers.map(c => {
    const isExpired = c.expiresAt && c.expiresAt < today;
    const isBlocked = c.status === 'blocked';
    
    // Status text & badge
    let statusBadge = '<span class="status">🟢 Active</span>';
    if (isBlocked) {
      statusBadge = '<span class="status off" style="color:#ef4444; background:#fef2f2;">⚪ Blocked</span>';
    } else if (isExpired) {
      statusBadge = '<span class="status off" style="color:#b91c1c; background:#fee2e2;">🔴 Expired</span>';
    }

    // Days calculation
    let daysHtml = '';
    if (c.expiresAt) {
      const diffTime = new Date(c.expiresAt) - new Date(today);
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      if (diffDays < 0) {
        daysHtml = `<span class="days-left days-expired">Expired ${Math.abs(diffDays)}d ago</span>`;
      } else if (diffDays <= 7) {
        daysHtml = `<span class="days-left days-warning">${diffDays} days left</span>`;
      } else {
        daysHtml = `<span class="days-left days-active">${diffDays} days left</span>`;
      }
    }

    const planClass = `plan-${c.plan?.replace(/\s+/g, '') || 'Premium'}`;
    const initial = (c.name || 'U').charAt(0).toUpperCase();
    const origin = window.location.origin;
    const m3uUrl = `${origin}/playlist.m3u?token=${c.token || 'tok_' + c.id}`;

    return `
      <tr>
        <td>
          <div style="display:flex; align-items:center; gap:12px;">
            <div class="cust-avatar">${initial}</div>
            <div>
              <strong style="display:block; color:#0f172a;">${esc(c.name)}</strong>
              <small style="color:#64748b; display:block;">${c.email ? esc(c.email) : 'No email'}</small>
              ${c.address ? `<small style="color:#475569; display:block; font-size:11px;">📍 ${esc(c.address)}</small>` : ''}
              ${c.nid ? `<small style="color:#0369a1; display:block; font-size:11px; font-family:monospace;">🪪 NID: ${esc(c.nid)}</small>` : ''}
              ${c.platform ? `<span style="display:inline-block; margin-top:3px; margin-right:4px; font-size:10px; font-weight:700; padding:2px 7px; border-radius:999px; background:${c.platform.includes('Android') ? '#dcfce7' : c.platform.includes('PC') ? '#dbeafe' : '#f1f5f9'}; color:${c.platform.includes('Android') ? '#15803d' : c.platform.includes('PC') ? '#1d4ed8' : '#475569'};">${c.platform.includes('Android') ? '📱 ' : c.platform.includes('PC') ? '💻 ' : '🌐 '}${esc(c.platform)}</span>` : ''}
              ${c.agentName ? `<span class="role-badge role-agent" style="margin-top:3px; font-size:10px; padding:2px 7px;">🤝 Agent: ${esc(c.agentName)}</span>` : ''}
            </div>
          </div>
        </td>
        <td>
          <div style="font-weight:600; color:#334155;">${esc(c.phone)}</div>
          <div style="margin-top:2px;">
            <span class="cust-code-badge" title="Customer Activation Code">${esc(c.code || 'N/A')}</span>
          </div>
        </td>
        <td>
          <span class="plan-badge ${planClass}">${esc(c.plan || 'Standard')}</span>
        </td>
        <td>
          <span style="font-size:12px; color:#475569; font-weight:500;">
            ${(c.allowedCategories || ['all']).includes('all') ? `All Channels (${channels.length})` : (c.allowedCategories || []).join(', ')}
          </span>
        </td>
        <td>
          <span style="font-weight:600; font-size:13px;">${c.expiresAt || 'Lifetime'}</span>
          ${daysHtml}
        </td>
        <td>
          <div onclick="toggleCustomerStatus('${c.id}')" style="cursor:pointer;" title="Click to Toggle Block/Active">
            ${statusBadge}
          </div>
        </td>
        <td>
          <div class="actions">
            <button onclick="openRenewModal('${c.id}')" title="Renew Subscription" style="background:#ecfdf5; color:#047857; border-color:#a7f3d0;">
              🔄 Renew
            </button>
            <button onclick="copyCustomerM3u('${m3uUrl}')" title="Copy IPTV M3U URL">
              📋 M3U
            </button>
            <button onclick="editCustomer('${c.id}')" title="Edit Customer Details">
              ✏️
            </button>
            <button onclick="toggleCustomerStatus('${c.id}')" title="${isBlocked ? 'Unblock' : 'Block'} Customer">
              ${isBlocked ? '🔓' : '🔒'}
            </button>
            <button class="btn-del" onclick="deleteCustomer('${c.id}')" title="Delete Customer">
              🗑️
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function handleCustomerSearch() {
  customerSearchQuery = $('cust-search').value.trim().toLowerCase();
  $('clear-cust-search').hidden = customerSearchQuery.length === 0;
  renderCustomers();
}

function clearCustomerSearch() {
  $('cust-search').value = '';
  handleCustomerSearch();
}

function handleCustomerFilters() {
  if ($('cust-filter-agent')) customerAgentFilter = $('cust-filter-agent').value;
  customerPlanFilter = $('cust-filter-plan').value;
  customerStatusFilter = $('cust-filter-status').value;
  renderCustomers();
}

// Customer Modal (Add / Edit)
function openCustomerModal(c = null) {
  if (!requirePermission('customers')) return;
  if (c && !canManageCustomer(c)) return;
  $('custForm').reset();
  if (typeof populateAgentDropdowns === 'function') populateAgentDropdowns();

  $('cust-id').value = c?.id || '';
  $('cust-name').value = c?.name || '';
  $('cust-phone').value = c?.phone || '';
  $('cust-email').value = c?.email || '';
  if ($('cust-address')) $('cust-address').value = c?.address || '';
  if ($('cust-nid')) $('cust-nid').value = c?.nid || '';
  $('cust-plan').value = c?.plan || 'VIP';
  $('cust-devices').value = c?.deviceLimit || 2;
  $('cust-status').value = c?.status || 'active';
  $('cust-notes').value = c?.notes || '';

  const agentSelect = $('cust-agent');
  const agentWrap = $('cust-agent-wrap');
  if (agentSelect) {
    if (isAgentManager()) {
      agentSelect.value = currentAdmin.id;
      agentSelect.disabled = true;
      if (agentWrap) agentWrap.style.display = 'none';
    } else {
      agentSelect.disabled = false;
      if (agentWrap) agentWrap.style.display = '';
      agentSelect.value = c?.agentId || (customerAgentFilter !== 'all' && customerAgentFilter !== 'direct' ? customerAgentFilter : '');
    }
  }

  if (c?.expiresAt) {
    $('cust-expiry').value = c.expiresAt;
  } else {
    setExpiryQuick(30);
  }

  $('cust-code').value = c?.code || `SZB-${Math.floor(1000 + Math.random() * 9000)}`;
  $('custModalTitle').textContent = c ? 'Edit Customer' : 'Add New Customer';
  $('customerModal').classList.add('show');
}

function closeCustomerModal() {
  $('customerModal').classList.remove('show');
}

function setExpiryQuick(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  $('cust-expiry').value = d.toISOString().split('T')[0];
}

function editCustomer(id) {
  const c = customers.find(x => x.id === id);
  if (c) openCustomerModal(c);
}

function copyCustomerM3u(url) {
  navigator.clipboard.writeText(url).then(() => {
    showToast('Customer IPTV M3U URL copied!', 'success');
  });
}

async function toggleCustomerStatus(id) {
  if (!requirePermission('customers')) return;
  const c = customers.find(x => x.id === id);
  if (!c || !canManageCustomer(c)) return;

  c.status = c.status === 'active' ? 'blocked' : 'active';
  persistCustomers(true);
  showToast(`Customer "${c.name}" is now ${c.status === 'active' ? 'Active' : 'Blocked'}`, 'info');
}

async function deleteCustomer(id) {
  if (!requirePermission('customers')) return;
  const c = customers.find(x => x.id === id);
  if (!c || !canManageCustomer(c)) return;

  if (confirm(`Are you sure you want to remove customer "${c.name}"?`)) {
    const deleted = loadFromLocalStorage('sazibtv_deleted_customers_v1') || [];
    if (!deleted.includes(id)) {
      deleted.push(id);
      saveToLocalStorage('sazibtv_deleted_customers_v1', deleted);
    }
    customers = customers.filter(x => x.id !== id);
    // Immediately revoke customer on main website /api/customers
    try {
      fetch('https://tofun-tv.vercel.app/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove', id: c.id, phone: c.phone, email: c.email })
      }).catch(() => {});
    } catch {}
    persistCustomers();
    showToast(`Removed customer "${c.name}" & revoked access`, 'info');
  }
}

// Renew Modal Handlers
function openRenewModal(id) {
  if (!requirePermission('customers')) return;
  const c = customers.find(x => x.id === id);
  if (!c || !canManageCustomer(c)) return;
  selectedCustomerForRenew = c;
  $('renew-cust-name').textContent = c.name;
  $('renew-current-expiry').textContent = `Current Expiry: ${c.expiresAt || 'N/A'}`;
  $('renewModal').classList.add('show');
}

function closeRenewModal() {
  selectedCustomerForRenew = null;
  $('renewModal').classList.remove('show');
}

function executeRenew(days) {
  if (!selectedCustomerForRenew) return;
  const c = selectedCustomerForRenew;

  let baseDate = new Date();
  if (c.expiresAt && new Date(c.expiresAt) > baseDate) {
    baseDate = new Date(c.expiresAt);
  }
  baseDate.setDate(baseDate.getDate() + days);
  c.expiresAt = baseDate.toISOString().split('T')[0];
  c.status = 'active';

  persistCustomers();
  showToast(`Renewed "${c.name}" until ${c.expiresAt}!`, 'success');
  closeRenewModal();
}

// Save Customer Form Submission
$('custForm').onsubmit = e => {
  e.preventDefault();

  const id = $('cust-id').value.trim();
  const name = $('cust-name').value.trim();
  const phone = $('cust-phone').value.trim();
  const email = $('cust-email').value.trim();
  const address = $('cust-address') ? $('cust-address').value.trim() : '';
  const nid = $('cust-nid') ? $('cust-nid').value.trim() : '';
  const plan = $('cust-plan').value;
  const deviceLimit = parseInt($('cust-devices').value, 10);
  const expiresAt = $('cust-expiry').value;
  const code = $('cust-code').value.trim() || `SZB-${Math.floor(1000 + Math.random() * 9000)}`;
  const status = $('cust-status').value;
  const notes = $('cust-notes').value.trim();

  // Assign Agent (auto-assigned when Agent Manager adds/edits, selectable by Super Admin)
  let agentId = '';
  let agentName = '';
  if (isAgentManager()) {
    agentId = currentAdmin.id;
    agentName = currentAdmin.name;
  } else if ($('cust-agent') && $('cust-agent').value) {
    agentId = $('cust-agent').value;
    const matchedAgent = adminUsers.find(u => u.id === agentId);
    agentName = matchedAgent ? matchedAgent.name : '';
  }

  let allowedCategories = ['all'];
  if (plan === 'Free') allowedCategories = ['Bangladesh'];
  if (plan === 'Sports Special') allowedCategories = ['Sports', 'Bangladesh'];
  if (plan === 'Premium') allowedCategories = ['Bangladesh', 'Indian TV', 'News'];

  const custObj = {
    id: id || `cust-${Date.now()}`,
    name,
    phone,
    email,
    address,
    nid,
    plan,
    agentId,
    agentName,
    allowedCategories,
    status,
    expiresAt,
    deviceLimit,
    activeDevices: 0,
    code,
    token: id ? (customers.find(x => x.id === id)?.token || `tok_${Date.now()}`) : `tok_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
    createdAt: new Date().toISOString().split('T')[0],
    notes
  };

  if (id) {
    const idx = customers.findIndex(x => x.id === id);
    if (idx !== -1) {
      customers[idx] = { ...customers[idx], ...custObj };
      showToast(`Updated customer "${name}"`, 'success');
    }
  } else {
    customers.unshift(custObj);
    showToast(`Added customer "${name}"`, 'success');
  }

  persistCustomers();
  closeCustomerModal();
};

// ==========================================
// CHANNELS LOGIC
// ==========================================

function render() {
  filteredChannels = channels.filter(c => {
    const nameMatch = (c.name || '').toLowerCase().includes(searchQuery);
    const catMatch = (c.category || c.group || '').toLowerCase().includes(searchQuery);
    const urlMatch = (c.url || '').toLowerCase().includes(searchQuery);
    const queryMatched = nameMatch || catMatch || urlMatch;

    const cat = c.category || c.group || 'General';
    const categoryMatched = currentCategoryFilter === 'all' || cat === currentCategoryFilter;

    let statusMatched = true;
    if (currentStatusFilter === 'on') statusMatched = !!c.active;
    if (currentStatusFilter === 'off') statusMatched = !c.active;

    return queryMatched && categoryMatched && statusMatched;
  });

  if (currentSort === 'name-asc') {
    filteredChannels.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } else if (currentSort === 'name-desc') {
    filteredChannels.sort((a, b) => (b.name || '').localeCompare(a.name || ''));
  } else if (currentSort === 'cat-asc') {
    filteredChannels.sort((a, b) => (a.category || a.group || '').localeCompare(b.category || b.group || ''));
  }

  $('total').textContent = channels.length;
  $('enabled').textContent = channels.filter(c => c.active !== false).length;

  const allCategories = [...new Set(channels.map(c => c.category || c.group || 'General'))].filter(Boolean);

  renderCategoryFilterOptions(allCategories);
  renderCategoriesGrid(allCategories);

  const totalItems = filteredChannels.length;
  const isAll = pageSize === 'all';
  const effectivePageSize = isAll ? Math.max(1, totalItems) : parseInt(pageSize, 10);
  const totalPages = Math.max(1, Math.ceil(totalItems / effectivePageSize));

  if (currentPage > totalPages) currentPage = totalPages;
  if (currentPage < 1) currentPage = 1;

  const startIndex = isAll ? 0 : (currentPage - 1) * effectivePageSize;
  const endIndex = isAll ? totalItems : Math.min(startIndex + effectivePageSize, totalItems);
  const pageItems = filteredChannels.slice(startIndex, endIndex);

  const rowsEl = $('rows');
  const emptyEl = $('empty');

  if (totalItems === 0) {
    rowsEl.innerHTML = '';
    emptyEl.hidden = false;
    $('pagination').style.display = 'none';
  } else {
    emptyEl.hidden = true;
    $('pagination').style.display = 'flex';

    rowsEl.innerHTML = pageItems.map(c => {
      const cat = c.category || c.group || 'General';
      const isActive = c.active !== false;
      const logoHtml = c.logo
        ? `<img src="${esc(c.logo)}" alt="${esc(c.name)}" onerror="this.onerror=null;this.parentElement.innerHTML='<div class=\\'placeholder\\'>▶</div>'">`
        : `<div class="placeholder">▶</div>`;

      return `
        <tr>
          <td>
            <div class="channel">
              ${logoHtml}
              <div>
                <span>${esc(c.name)}</span>
                ${c.webUrl ? `<small style="display:block"><a href="${esc(c.webUrl)}" target="_blank" style="color:#64748b;font-size:11px;text-decoration:none">Web link ↗</a></small>` : ''}
              </div>
            </div>
          </td>
          <td>
            <span class="cat-badge" onclick="filterByCategory('${esc(cat)}')">${esc(cat)}</span>
          </td>
          <td class="url" title="${esc(c.url)}">
            ${esc(c.url)}
          </td>
          <td>
            <span class="status ${isActive ? '' : 'off'}" onclick="toggleStatus('${c.id}')" title="Click to toggle status">
              ${isActive ? '🟢 Active' : '⚪ Hidden'}
            </span>
          </td>
          <td>
            <div class="actions">
              <button class="btn-play" onclick="playChannelStream('${c.id}')" title="Test & Watch Stream">
                ▶ Test
              </button>
              <button onclick="editChannel('${c.id}')" title="Edit details">
                ✏️ Edit
              </button>
              <button onclick="toggleStatus('${c.id}')" title="Toggle visibility">
                ${isActive ? 'Hide' : 'Show'}
              </button>
              <button class="btn-del" onclick="deleteChannel('${c.id}')" title="Delete channel">
                🗑️
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    $('page-info').textContent = `Showing ${totalItems === 0 ? 0 : startIndex + 1}-${endIndex} of ${totalItems} channels`;
    $('current-page-tag').textContent = `Page ${currentPage} of ${totalPages}`;
    $('btn-prev').disabled = currentPage <= 1;
    $('btn-next').disabled = currentPage >= totalPages;
  }
}

function renderCategoryFilterOptions(cats) {
  const select = $('filter-cat');
  let html = `<option value="all">All Categories (${channels.length})</option>`;
  cats.sort().forEach(c => {
    const count = channels.filter(x => (x.category || x.group) === c).length;
    html += `<option value="${esc(c)}" ${c === currentCategoryFilter ? 'selected' : ''}>${esc(c)} (${count})</option>`;
  });
  select.innerHTML = html;
}

function renderCategoriesGrid(cats) {
  const container = $('categorylist');
  if (!container) return;

  if (cats.length === 0) {
    container.innerHTML = '<p class="note">No categories found.</p>';
    return;
  }

  container.innerHTML = cats.sort().map(c => {
    const count = channels.filter(x => (x.category || x.group) === c).length;
    return `
      <div class="catcard" onclick="filterByCategory('${esc(c)}')">
        <strong>${esc(c)}</strong>
        <span class="catcount">${count} channels</span>
      </div>
    `;
  }).join('');
}

function setupCategoriesDatalist() {
  const datalist = $('category-datalist');
  if (!datalist) return;
  const cats = [...new Set(channels.map(c => c.category || c.group || 'General'))].filter(Boolean);
  datalist.innerHTML = cats.map(c => `<option value="${esc(c)}">`).join('');
}

// Parse & Import M3U / M3U8 Playlist from Admin Categories Section
function parseM3uPlaylistText(text, fallbackCategory = '', sourceUrl = '') {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const parsed = [];
  let pendingMeta = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('#EXTINF')) {
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      const chName = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : '';
      pendingMeta = {
        name: chName || 'Imported Channel',
        logo: logoMatch ? logoMatch[1].trim() : '',
        category: (fallbackCategory || (groupMatch ? groupMatch[1].trim() : '') || 'Imported').trim()
      };
    } else if (!line.startsWith('#') && /^https?:\/\//i.test(line)) {
      const meta = pendingMeta || {
        name: 'Channel ' + (parsed.length + 1),
        logo: '',
        category: (fallbackCategory || 'Imported').trim()
      };
      parsed.push({
        id: `m3u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: meta.name,
        category: meta.category,
        group: meta.category,
        url: line,
        logo: meta.logo,
        webUrl: '',
        active: true
      });
      pendingMeta = null;
    }
  }

  // If the URL is a direct single .m3u8 media stream (no #EXTINF entries)
  if (parsed.length === 0 && sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
    const cleanName = prompt('Single .m3u8 stream detected. Enter channel name:', 'New Live Channel');
    if (cleanName && cleanName.trim()) {
      const cat = (fallbackCategory || 'General').trim();
      parsed.push({
        id: `m3u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName.trim(),
        category: cat,
        group: cat,
        url: sourceUrl.trim(),
        logo: '',
        webUrl: '',
        active: true
      });
    }
  }
  return parsed;
}

function mergeImportedM3uChannels(imported) {
  if (!Array.isArray(imported) || imported.length === 0) return 0;
  const existingUrls = new Set(channels.map(c => String(c.url || '').trim()));
  let added = 0;
  const toPrepend = [];
  for (const ch of imported) {
    if (!ch.url || existingUrls.has(ch.url)) continue;
    existingUrls.add(ch.url);
    toPrepend.push(ch);
    added++;
  }
  if (added > 0) {
    channels = [...toPrepend, ...channels];
    persistChannels(true);
    if (typeof logAdminAction === 'function') {
      logAdminAction('M3U_IMPORT', `Imported ${added} channel(s) from M3U / M3U8 into Categories`);
    }
  }
  return added;
}

async function importM3uFromCategories() {
  if (!requirePermission('channels')) return;
  const urlEl = $('cat-m3u-url');
  const catEl = $('cat-m3u-category');
  const statusEl = $('cat-m3u-status');
  const btnEl = $('cat-m3u-btn');

  const url = (urlEl ? urlEl.value.trim() : '');
  const targetCat = (catEl ? catEl.value.trim() : '');
  if (!url || !/^https?:\/\//i.test(url)) {
    showToast('Please enter a valid http/https M3U or M3U8 URL', 'error');
    return;
  }

  if (btnEl) { btnEl.disabled = true; btnEl.textContent = '⏳ Loading...'; }
  if (statusEl) statusEl.textContent = 'Fetching M3U / M3U8 playlist...';

  try {
    let text = '';
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) text = await res.text();
    } catch {}

    if (!text) {
      const proxyRes = await fetch(`https://tofun-tv.vercel.app/api/stream?url=${encodeURIComponent(url)}`, { cache: 'no-store' });
      if (proxyRes.ok) text = await proxyRes.text();
    }

    if (!text) {
      throw new Error('Could not fetch playlist URL');
    }

    const parsed = parseM3uPlaylistText(text, targetCat, url);
    const added = mergeImportedM3uChannels(parsed);
    if (added > 0) {
      if (urlEl) urlEl.value = '';
      if (statusEl) statusEl.textContent = `✅ Imported ${added} new channel(s)! Remember to click Live Publish if needed.`;
      showToast(`✅ Imported ${added} channel(s) from M3U / M3U8!`, 'success');
    } else {
      if (statusEl) statusEl.textContent = 'ℹ️ No new channels added (all channels already exist or canceled).';
      showToast('No new channels were added', 'info');
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = '❌ Failed to load URL: ' + err.message;
    showToast('Failed to load M3U / M3U8 URL: ' + err.message, 'error');
  } finally {
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = '📥 Load Playlist'; }
  }
}

function importM3uFileFromCategories(event) {
  if (!requirePermission('channels')) return;
  const file = event?.target?.files?.[0];
  if (!file) return;
  const catEl = $('cat-m3u-category');
  const statusEl = $('cat-m3u-status');
  const targetCat = (catEl ? catEl.value.trim() : '');

  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parseM3uPlaylistText(String(reader.result || ''), targetCat, '');
    const added = mergeImportedM3uChannels(parsed);
    if (statusEl) {
      statusEl.textContent = added > 0
        ? `✅ Imported ${added} channel(s) from "${file.name}"!`
        : `ℹ️ No new channels found in "${file.name}".`;
    }
    showToast(added > 0 ? `✅ Imported ${added} channel(s) from ${file.name}!` : 'No new channels found in file', added > 0 ? 'success' : 'info');
  };
  reader.readAsText(file);
  event.target.value = '';
}

function handleSearch() {
  searchQuery = $('search').value.trim().toLowerCase();
  $('clear-search').hidden = searchQuery.length === 0;
  currentPage = 1;
  render();
}

function clearSearch() {
  $('search').value = '';
  handleSearch();
}

function handleCategoryFilter() {
  currentCategoryFilter = $('filter-cat').value;
  currentPage = 1;
  render();
}

function filterByCategory(cat) {
  currentCategoryFilter = cat;
  $('filter-cat').value = cat;
  window.location.hash = '#channels';
  currentPage = 1;
  render();
  showToast(`Filtered by: ${cat}`, 'info');
}

function handleFilter() {
  currentStatusFilter = $('filter').value;
  currentPage = 1;
  render();
}

function handleSort() {
  currentSort = $('sort-by').value;
  currentPage = 1;
  render();
}

function handlePageSize() {
  pageSize = $('page-size').value;
  currentPage = 1;
  render();
}

function prevPage() {
  if (currentPage > 1) {
    currentPage--;
    render();
    window.scrollTo({ top: $('channels').offsetTop - 30, behavior: 'smooth' });
  }
}

function nextPage() {
  currentPage++;
  render();
  window.scrollTo({ top: $('channels').offsetTop - 30, behavior: 'smooth' });
}

function openModal(channel = null) {
  if (!requirePermission('channels')) return;
  $('form').reset();
  $('id').value = channel?.id || '';
  $('name').value = channel?.name || '';
  $('category').value = channel?.category || channel?.group || 'Bangladesh';
  $('url').value = channel?.url || '';
  $('logo').value = channel?.logo || '';
  $('webUrl').value = channel?.webUrl || '';
  $('active').checked = channel?.active !== undefined ? channel.active : true;

  previewModalLogo();
  $('modalTitle').textContent = channel ? 'Edit Channel' : 'Add New Channel';
  $('modal').classList.add('show');
}

function closeModal() {
  $('modal').classList.remove('show');
}

function previewModalLogo() {
  const url = $('logo').value.trim();
  const img = $('logo-preview-img');
  if (url) {
    img.src = url;
    img.style.display = 'block';
    img.onerror = () => { img.style.display = 'none'; };
  } else {
    img.style.display = 'none';
  }
}

function editChannel(id) {
  const c = channels.find(x => x.id === id);
  if (c) openModal(c);
}

function toggleStatus(id) {
  if (!requirePermission('channels')) return;
  const c = channels.find(x => x.id === id);
  if (c) {
    c.active = c.active === false ? true : false;
    persistChannels(true);
    showToast(`"${c.name}" is now ${c.active ? 'Active' : 'Hidden'}`, 'info');
  }
}

function deleteChannel(id) {
  if (!requirePermission('channels')) return;
  const c = channels.find(x => x.id === id);
  if (!c) return;

  if (confirm(`Are you sure you want to delete "${c.name}"?`)) {
    channels = channels.filter(x => x.id !== id);
    persistChannels();
    showToast(`Deleted "${c.name}"`, 'info');
  }
}

$('form').onsubmit = e => {
  e.preventDefault();

  const id = $('id').value.trim();
  const name = $('name').value.trim();
  const category = $('category').value.trim();
  const url = $('url').value.trim();
  const logo = $('logo').value.trim();
  const webUrl = $('webUrl').value.trim();
  const active = $('active').checked;

  if (!name || !url || !category) {
    showToast('Name, Category, and Stream URL are required', 'error');
    return;
  }

  const channelObj = {
    id: id || `ch-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
    name,
    category,
    group: category,
    url,
    logo,
    webUrl,
    active
  };

  if (id) {
    const idx = channels.findIndex(x => x.id === id);
    if (idx !== -1) {
      channels[idx] = channelObj;
      showToast(`Updated "${name}"`, 'success');
    }
  } else {
    channels.unshift(channelObj);
    showToast(`Added channel "${name}"`, 'success');
  }

  persistChannels();
  closeModal();
};

function playChannelStream(id) {
  const c = channels.find(x => x.id === id);
  if (!c) return;

  $('playerTitle').textContent = c.name;
  $('playerCategory').textContent = `${c.category || c.group} • Live Stream Test`;
  $('playerUrlDisplay').value = c.url;

  const logoImg = $('playerLogo');
  if (c.logo) {
    logoImg.src = c.logo;
    logoImg.style.display = 'block';
  } else {
    logoImg.style.display = 'none';
  }

  loadStream(c.url);
  $('playerModal').classList.add('show');
}

function testCurrentModalStream() {
  const url = $('url').value.trim();
  const name = $('name').value.trim() || 'Stream Test';
  if (!url) {
    showToast('Please enter a Stream URL first', 'error');
    return;
  }
  $('playerTitle').textContent = name;
  $('playerCategory').textContent = 'Testing Stream URL';
  $('playerUrlDisplay').value = url;
  $('playerLogo').style.display = 'none';

  loadStream(url);
  $('playerModal').classList.add('show');
}

function loadStream(url) {
  const video = $('videoPlayer');
  const overlay = $('playerStatus');
  const statusText = $('playerStatusText');

  overlay.style.display = 'flex';
  statusText.textContent = 'Connecting to stream...';

  if (hlsInstance) {
    hlsInstance.destroy();
    hlsInstance = null;
  }

  video.pause();
  video.removeAttribute('src');
  video.load();

  if (window.Hls && Hls.isSupported()) {
    let retries = 0;
    hlsInstance = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      startLevel: -1,
      capLevelToPlayerSize: true,
      abrEwmaDefaultEstimate: 500000,
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      backBufferLength: 30,
      liveSyncDurationCount: 3,
      liveMaxLatencyDurationCount: 6,
      fragLoadingMaxRetry: 6,
      manifestLoadingMaxRetry: 4,
      levelLoadingMaxRetry: 4
    });
    hlsInstance.loadSource(url);
    hlsInstance.attachMedia(video);

    hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
      retries = 0;
      overlay.style.display = 'none';
      video.play().catch(() => {
        statusText.textContent = 'Autoplay prevented. Click Play on video.';
        overlay.style.display = 'flex';
      });
    });

    hlsInstance.on(Hls.Events.ERROR, (event, data) => {
      if (data.fatal) {
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retries < 3) {
          retries++;
          statusText.textContent = `Reconnecting (${retries}/3)...`;
          overlay.style.display = 'flex';
          hlsInstance.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && retries < 3) {
          retries++;
          hlsInstance.recoverMediaError();
        } else {
          statusText.textContent = 'Stream unavailable or CORS blocked.';
          overlay.style.display = 'flex';
        }
      }
    });
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url;
    video.addEventListener('loadedmetadata', () => {
      overlay.style.display = 'none';
      video.play();
    });
  }
}

function closePlayerModal() {
  const video = $('videoPlayer');
  if (video) {
    video.pause();
    video.removeAttribute('src');
  }
  if (hlsInstance) {
    hlsInstance.destroy();
    hlsInstance = null;
  }
  $('playerModal').classList.remove('show');
}

function copyPlayerUrl() {
  const input = $('playerUrlDisplay');
  input.select();
  navigator.clipboard.writeText(input.value).then(() => {
    showToast('Stream URL copied to clipboard!', 'success');
  });
}

async function syncWithTvApp() {
  if (!requirePermission('sync')) return;
  showToast('Syncing with TOFUN...', 'info');

  if (isServerMode) {
    try {
      const res = await fetch('/api/sync-tv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(channels)
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || 'Synced with TOFUN successfully!', 'success');
      } else {
        showToast(`Sync failed: ${data.error}`, 'error');
      }
    } catch (err) {
      downloadSazibTvJson();
    }
  } else {
    downloadSazibTvJson();
  }
}

function downloadSazibTvJson() {
  const formatted = channels
    .filter(c => c.active !== false)
    .map(c => ({
      id: c.id,
      name: c.name,
      url: c.url,
      group: c.category || c.group || 'General',
      logo: c.logo || '',
      ...(c.webUrl ? { webUrl: c.webUrl } : {})
    }));

  const blob = new Blob([JSON.stringify(formatted, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'defaultChannels.json';
  a.click();
  URL.revokeObjectURL(a.href);
  showToast(`Exported ${formatted.length} channels as defaultChannels.json`, 'success');
}

function openExportModal() {
  downloadSazibTvJson();
}

function handleImportFile(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = e => {
    try {
      const data = JSON.parse(e.target.result);
      if (!Array.isArray(data)) {
        showToast('Invalid file: Expected array of channels', 'error');
        return;
      }
      const imported = data.map((c, idx) => ({
        id: c.id || `imp-${idx}-${Date.now()}`,
        name: c.name || 'Unnamed Channel',
        url: c.url || '',
        category: c.group || c.category || 'General',
        group: c.group || c.category || 'General',
        logo: c.logo || '',
        webUrl: c.webUrl || '',
        active: c.active !== undefined ? c.active : true
      }));

      const existingIds = new Set(channels.map(x => x.id));
      let added = 0;
      imported.forEach(ch => {
        if (!existingIds.has(ch.id)) {
          channels.push(ch);
          added++;
        }
      });
      persistChannels();
      showToast(`Imported ${added} new channels!`, 'success');
    } catch (err) {
      showToast('Error parsing file: ' + err.message, 'error');
    }
  };
  reader.readAsText(file);
  event.target.value = '';
}

async function resetToDefaults() {
  if (!requirePermission('sync')) return;
  if (!confirm('Reset all channels to original Sazib TV defaults (153 channels)?')) return;

  if (isServerMode) {
    try {
      const res = await fetch('/api/reset-channels', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.channels) {
        channels = data.channels;
        persistChannels(true);
        showToast('Reset to official 153 Sazib TV channels!', 'success');
        return;
      }
    } catch (e) {}
  }

  try {
    const res = await fetch('defaultChannels.json');
    if (res.ok) {
      const data = await res.json();
      channels = data.map((c, idx) => ({
        id: c.id || `ch-${idx}`,
        name: c.name || 'Unnamed Channel',
        url: c.url || '',
        category: c.group || c.category || 'General',
        group: c.group || c.category || 'General',
        logo: c.logo || '',
        webUrl: c.webUrl || '',
        active: true
      }));
      persistChannels(true);
      showToast('Reset to original default channels!', 'success');
    }
  } catch (err) {
    showToast('Could not reload defaultChannels.json', 'error');
  }
}

// Global Nav Links
document.querySelectorAll('.nav-link').forEach(link => {
  link.addEventListener('click', () => {
    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
    link.classList.add('active');
  });
});

window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeModal();
    closePlayerModal();
    closeCustomerModal();
    closeRenewModal();
    if (typeof closeAddAdminModal === 'function') closeAddAdminModal();
  }
});

// ==========================================
// ADMIN CONTROL SYSTEM (AUTH, ROLES, MASTER SWITCHES, AUDIT LOGS)
// ==========================================
const ADMIN_USERS_KEY = 'sazibtv_admin_users_v1';
const ADMIN_SESSION_KEY = 'sazibtv_admin_session_v1';
const ADMIN_SETTINGS_KEY = 'sazibtv_admin_settings_v1';
const ADMIN_LOGS_KEY = 'sazibtv_admin_logs_v1';

const DEFAULT_ADMINS = [
  {
    id: 'adm-super-1',
    name: 'Sazib Khan',
    username: 'admin',
    password: 'sazib2026',
    role: 'Super Admin',
    status: 'active',
    isPrimary: true
  }
];

const DEFAULT_ADVERTISING = {
  enabled: false,
  type: 'banner',
  title: '',
  subtitle: '',
  mediaUrl: '',
  clickUrl: '',
  ctaText: 'বিস্তারিত দেখুন',
  height: 'medium',
  widthPercent: 100,
  heightPx: 150,
  titleSize: 18,
  subtitleSize: 13,
  animation: 'pulse-glow',
  transitionStyle: 'slide',
  slideIntervalSec: 5,
  ads: [],
  dismissible: true,
  muted: true,
  updatedAt: ''
};

let adPlaylist = [];
let editingAdId = null;
let adPreviewSlideIdx = 0;
let adPreviewTimer = null;

const DEFAULT_ADMIN_SETTINGS = {
  maintenanceMode: false,
  maintenanceMessage: 'System is under scheduled maintenance. We will be back shortly!',
  masterStreaming: true,
  showDemoAccounts: true,
  announcementEnabled: false,
  announcementText: '',
  supportContact: 'WhatsApp: 01614703406',
  advertising: { ...DEFAULT_ADVERTISING }
};

let adminUsers = [];
let currentAdmin = null;
let adminSettings = { ...DEFAULT_ADMIN_SETTINGS };
let auditLogs = [];

function loadAdminUsers() {
  try {
    const raw = localStorage.getItem(ADMIN_USERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (e) {}
  localStorage.setItem(ADMIN_USERS_KEY, JSON.stringify(DEFAULT_ADMINS));
  return JSON.parse(JSON.stringify(DEFAULT_ADMINS));
}

function saveAdminUsers() {
  localStorage.setItem(ADMIN_USERS_KEY, JSON.stringify(adminUsers));
  renderAdminUsers();
  if (typeof renderAgentManagement === 'function') renderAgentManagement();
  if (typeof populateAgentDropdowns === 'function') populateAgentDropdowns();
}

function loadAdminSettings() {
  try {
    const raw = localStorage.getItem(ADMIN_SETTINGS_KEY);
    if (raw) {
      return { ...DEFAULT_ADMIN_SETTINGS, ...JSON.parse(raw) };
    }
  } catch (e) {}
  return { ...DEFAULT_ADMIN_SETTINGS };
}

function loadAuditLogs() {
  try {
    const raw = localStorage.getItem(ADMIN_LOGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
}

function logAdminAction(action, details) {
  const entry = {
    time: new Date().toLocaleString(),
    admin: currentAdmin ? currentAdmin.username : 'system',
    action,
    details
  };
  auditLogs.unshift(entry);
  if (auditLogs.length > 100) auditLogs = auditLogs.slice(0, 100);
  localStorage.setItem(ADMIN_LOGS_KEY, JSON.stringify(auditLogs));
  renderAuditLogs();
}

function fillDefaultAdminLogin() {
  const u = $('admin-login-user');
  const p = $('admin-login-pass');
  if (u) u.value = 'admin';
  if (p) p.value = 'sazib2026';
}

function toggleInputPassword(inputId, btn) {
  const input = $(inputId);
  if (!input) return;
  const showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  if (btn) btn.textContent = showing ? '👁️' : '🙈';
}

function showAdminGate() {
  document.body.classList.add('admin-locked');
  if ($('admin-login-user')) $('admin-login-user').value = '';
  if ($('admin-login-pass')) {
    $('admin-login-pass').value = '';
    $('admin-login-pass').type = 'password';
  }
  const screen = $('admin-login-screen');
  if (screen) screen.classList.remove('hidden');
}

function hideAdminGate() {
  document.body.classList.remove('admin-locked');
  const screen = $('admin-login-screen');
  if (screen) screen.classList.add('hidden');
}

function updateSidebarAdminProfile() {
  if (!currentAdmin) return;
  const nameEl = $('current-admin-name');
  const roleEl = $('current-admin-role');
  if (nameEl) nameEl.textContent = currentAdmin.name;
  if (roleEl) roleEl.textContent = currentAdmin.role;
}

function adminLogout() {
  logAdminAction('LOGOUT', `Admin "${currentAdmin?.username || 'admin'}" signed out`);
  currentAdmin = null;
  localStorage.removeItem(ADMIN_SESSION_KEY);
  sessionStorage.removeItem(ADMIN_SESSION_KEY);
  showAdminGate();
  showToast('Admin Panel locked safely', 'info');
}

function applySettingsToUI() {
  if ($('ctrl-maintenance')) $('ctrl-maintenance').checked = !!adminSettings.maintenanceMode;
  if ($('ctrl-streaming')) $('ctrl-streaming').checked = adminSettings.masterStreaming !== false;
  if ($('ctrl-demo-mode')) $('ctrl-demo-mode').checked = adminSettings.showDemoAccounts !== false;
  if ($('ctrl-maintenance-msg')) $('ctrl-maintenance-msg').value = adminSettings.maintenanceMessage || '';
  if ($('ctrl-announce-on')) $('ctrl-announce-on').checked = !!adminSettings.announcementEnabled;
  if ($('ctrl-announce-text')) $('ctrl-announce-text').value = adminSettings.announcementText || '';
  if ($('ctrl-support-contact')) $('ctrl-support-contact').value = adminSettings.supportContact || '';
  if ($('ctrl-gh-token')) $('ctrl-gh-token').value = localStorage.getItem('sazibtv_gh_publish_token') || '';
  applyAdToUI(adminSettings.advertising || DEFAULT_ADVERTISING);
}

function escapeHtml(str) {
  return esc(str);
}

const LIVE_TV_ADS_API = 'https://tofun-tv.vercel.app/api/ads';

function stepAdRange(id, delta) {
  const el = $(id);
  if (!el) return;
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const next = Math.max(min, Math.min(max, Number(el.value || 0) + delta));
  el.value = String(next);
  updateAdPreview();
}

function applyAdToUI(ad) {
  const cfg = { ...DEFAULT_ADVERTISING, ...(ad || {}) };
  if ($('ad-enabled')) $('ad-enabled').checked = !!cfg.enabled;
  if ($('ad-type')) $('ad-type').value = cfg.type || 'banner';
  if ($('ad-animation')) $('ad-animation').value = cfg.animation || 'pulse-glow';
  if ($('ad-transition')) $('ad-transition').value = cfg.transitionStyle || 'slide';
  if ($('ad-interval')) $('ad-interval').value = String(cfg.slideIntervalSec || 5);
  if ($('ad-width')) $('ad-width').value = String(cfg.widthPercent || 100);
  const fallbackH = cfg.height === 'compact' ? 95 : cfg.height === 'large' ? 210 : 150;
  if ($('ad-height-px')) $('ad-height-px').value = String(cfg.heightPx || fallbackH);
  if ($('ad-title-size')) $('ad-title-size').value = String(cfg.titleSize || 18);
  if ($('ad-subtitle-size')) $('ad-subtitle-size').value = String(cfg.subtitleSize || 13);
  if ($('ad-title')) $('ad-title').value = cfg.title || '';
  if ($('ad-subtitle')) $('ad-subtitle').value = cfg.subtitle || '';
  if ($('ad-media-url')) $('ad-media-url').value = cfg.mediaUrl || '';
  if ($('ad-click-url')) $('ad-click-url').value = cfg.clickUrl || '';
  if ($('ad-cta-text')) $('ad-cta-text').value = cfg.ctaText || 'বিস্তারিত দেখুন';
  if ($('ad-dismissible')) $('ad-dismissible').checked = cfg.dismissible !== false;
  if ($('ad-muted')) $('ad-muted').checked = cfg.muted !== false;

  if (Array.isArray(cfg.ads)) {
    adPlaylist = cfg.ads.map((item, idx) => ({
      id: item.id || `ad-${Date.now()}-${idx}`,
      active: item.active !== false,
      type: item.type || 'banner',
      title: item.title || '',
      subtitle: item.subtitle || '',
      mediaUrl: item.mediaUrl || '',
      clickUrl: item.clickUrl || '',
      ctaText: item.ctaText || 'বিস্তারিত দেখুন'
    }));
  } else {
    adPlaylist = [];
  }
  editingAdId = null;
  renderAdPlaylist();
  updateAdPreview();
}

function collectAdConfig() {
  const widthPercent = $('ad-width') ? Number($('ad-width').value) : 100;
  const heightPx = $('ad-height-px') ? Number($('ad-height-px').value) : 150;
  const titleSize = $('ad-title-size') ? Number($('ad-title-size').value) : 18;
  const subtitleSize = $('ad-subtitle-size') ? Number($('ad-subtitle-size').value) : 13;
  const slideIntervalSec = $('ad-interval') ? Number($('ad-interval').value) : 5;
  const transitionStyle = $('ad-transition') ? $('ad-transition').value : 'slide';
  return {
    enabled: $('ad-enabled') ? $('ad-enabled').checked : false,
    type: $('ad-type') ? $('ad-type').value : 'banner',
    height: heightPx <= 110 ? 'compact' : heightPx >= 190 ? 'large' : 'medium',
    widthPercent,
    heightPx,
    titleSize,
    subtitleSize,
    animation: $('ad-animation') ? $('ad-animation').value : 'pulse-glow',
    transitionStyle,
    slideIntervalSec,
    ads: adPlaylist,
    title: $('ad-title') ? $('ad-title').value.trim() : '',
    subtitle: $('ad-subtitle') ? $('ad-subtitle').value.trim() : '',
    mediaUrl: $('ad-media-url') ? $('ad-media-url').value.trim() : '',
    clickUrl: $('ad-click-url') ? $('ad-click-url').value.trim() : '',
    ctaText: $('ad-cta-text') ? $('ad-cta-text').value.trim() : 'বিস্তারিত দেখুন',
    dismissible: $('ad-dismissible') ? $('ad-dismissible').checked : true,
    muted: $('ad-muted') ? $('ad-muted').checked : true,
    updatedAt: new Date().toISOString()
  };
}

function addOrUpdateAdItem() {
  const type = $('ad-type') ? $('ad-type').value : 'banner';
  const title = $('ad-title') ? $('ad-title').value.trim() : '';
  const subtitle = $('ad-subtitle') ? $('ad-subtitle').value.trim() : '';
  const mediaUrl = $('ad-media-url') ? $('ad-media-url').value.trim() : '';
  const clickUrl = $('ad-click-url') ? $('ad-click-url').value.trim() : '';
  const ctaText = $('ad-cta-text') ? $('ad-cta-text').value.trim() : 'বিস্তারিত দেখুন';

  if (type !== 'promo' && !mediaUrl && !title) {
    showToast('অনুগ্রহ করে ব্যানার ছবি/ভিডিও লিংক অথবা শিরোনাম দিন।', 'error');
    return;
  }
  if (type === 'promo' && !title) {
    showToast('প্রোমো ব্যানারের জন্য শিরোনাম (Title) লিখুন।', 'error');
    return;
  }

  if (editingAdId) {
    adPlaylist = adPlaylist.map(it => it.id === editingAdId ? { ...it, type, title, subtitle, mediaUrl, clickUrl, ctaText } : it);
    editingAdId = null;
    showToast('অ্যাড আপডেট হয়েছে! লাইভ করতে "Save & Publish All Ads Live" ক্লিক করুন।', 'success');
  } else {
    if (adPlaylist.length >= 20) {
      showToast('সর্বোচ্চ ২০টি অ্যাড একসাথে রাখা যাবে।', 'error');
      return;
    }
    adPlaylist.push({
      id: `ad-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      active: true,
      type,
      title,
      subtitle,
      mediaUrl,
      clickUrl,
      ctaText: ctaText || 'বিস্তারিত দেখুন'
    });
    if ($('ad-enabled')) $('ad-enabled').checked = true;
    showToast(`নতুন অ্যাড লিস্টে যুক্ত হয়েছে (মোট ${adPlaylist.length}টি)!`, 'success');
  }

  // Clear editor inputs for quick addition of the next ad
  if ($('ad-title')) $('ad-title').value = '';
  if ($('ad-subtitle')) $('ad-subtitle').value = '';
  if ($('ad-media-url')) $('ad-media-url').value = '';
  if ($('ad-click-url')) $('ad-click-url').value = '';
  if ($('ad-add-item-btn')) $('ad-add-item-btn').textContent = '➕ লিস্টে নতুন অ্যাড যুক্ত করুন';
  if ($('ad-cancel-edit-btn')) $('ad-cancel-edit-btn').style.display = 'none';

  renderAdPlaylist();
  updateAdPreview();
}

function editAdItem(id) {
  const item = adPlaylist.find(x => x.id === id);
  if (!item) return;
  editingAdId = id;
  if ($('ad-type')) $('ad-type').value = item.type || 'banner';
  if ($('ad-title')) $('ad-title').value = item.title || '';
  if ($('ad-subtitle')) $('ad-subtitle').value = item.subtitle || '';
  if ($('ad-media-url')) $('ad-media-url').value = item.mediaUrl || '';
  if ($('ad-click-url')) $('ad-click-url').value = item.clickUrl || '';
  if ($('ad-cta-text')) $('ad-cta-text').value = item.ctaText || 'বিস্তারিত দেখুন';
  if ($('ad-add-item-btn')) $('ad-add-item-btn').textContent = '💾 সিলেক্টেড অ্যাড আপডেট করুন';
  if ($('ad-cancel-edit-btn')) $('ad-cancel-edit-btn').style.display = 'inline-flex';
  updateAdPreview();
}

function cancelAdItemEdit() {
  editingAdId = null;
  if ($('ad-title')) $('ad-title').value = '';
  if ($('ad-subtitle')) $('ad-subtitle').value = '';
  if ($('ad-media-url')) $('ad-media-url').value = '';
  if ($('ad-click-url')) $('ad-click-url').value = '';
  if ($('ad-add-item-btn')) $('ad-add-item-btn').textContent = '➕ লিস্টে নতুন অ্যাড যুক্ত করুন';
  if ($('ad-cancel-edit-btn')) $('ad-cancel-edit-btn').style.display = 'none';
  updateAdPreview();
}

function toggleAdItemActive(id) {
  adPlaylist = adPlaylist.map(it => it.id === id ? { ...it, active: !it.active } : it);
  renderAdPlaylist();
  updateAdPreview();
}

function moveAdItem(id, dir) {
  const idx = adPlaylist.findIndex(x => x.id === id);
  if (idx === -1) return;
  const target = idx + dir;
  if (target < 0 || target >= adPlaylist.length) return;
  const copy = [...adPlaylist];
  const [moved] = copy.splice(idx, 1);
  copy.splice(target, 0, moved);
  adPlaylist = copy;
  renderAdPlaylist();
  updateAdPreview();
}

function deleteAdItem(id) {
  adPlaylist = adPlaylist.filter(x => x.id !== id);
  if (editingAdId === id) cancelAdItemEdit();
  renderAdPlaylist();
  updateAdPreview();
}

function renderAdPlaylist() {
  const listEl = $('ad-items-list');
  const countEl = $('ad-items-count');
  if (countEl) countEl.textContent = String(adPlaylist.length);
  if (!listEl) return;

  if (adPlaylist.length === 0) {
    listEl.innerHTML = '<div style="padding:10px 14px; border-radius:10px; background:rgba(15,23,42,0.5); border:1px dashed rgba(148,163,184,0.25); color:#94a3b8; font-size:12.5px;">এখনো কোনো অ্যাড লিস্টে যুক্ত করা হয়নি। উপরে ছবি/ভিডিও/শিরোনাম দিয়ে <strong>"➕ লিস্টে নতুন অ্যাড যুক্ত করুন"</strong> বাটনে ক্লিক করে একাধিক অ্যাড যোগ করুন।</div>';
    return;
  }

  listEl.innerHTML = adPlaylist.map((item, i) => {
    const typeLabel = item.type === 'video' ? '🎬 Video' : item.type === 'promo' ? '✨ Promo' : '🖼️ Banner';
    const thumb = item.type === 'banner' && item.mediaUrl
      ? `<img src="${escapeHtml(item.mediaUrl)}" style="width:64px; height:38px; object-fit:cover; border-radius:6px; border:1px solid rgba(255,255,255,0.12);" />`
      : `<div style="width:64px; height:38px; border-radius:6px; background:linear-gradient(135deg,#1d4ed8,#7c3aed); display:grid; place-items:center; font-size:11px; color:#fff; font-weight:700;">${item.type === 'video' ? 'VIDEO' : 'PROMO'}</div>`;
    return `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; padding:8px 12px; border-radius:10px; background:${item.active ? 'rgba(15,23,42,0.82)' : 'rgba(15,23,42,0.35)'}; border:1px solid ${item.active ? 'rgba(56,189,248,0.35)' : 'rgba(148,163,184,0.2)'}; opacity:${item.active ? '1' : '0.6'};">
        <div style="display:flex; align-items:center; gap:10px; min-width:200px; flex:1;">
          <span style="font-size:12px; font-weight:800; color:#38bdf8; min-width:22px;">#${i + 1}</span>
          ${thumb}
          <div style="min-width:0;">
            <div style="font-size:13px; font-weight:700; color:#f8fafc; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:300px;">${escapeHtml(item.title || item.mediaUrl || 'Untitled Ad')}</div>
            <div style="font-size:11px; color:#94a3b8;">${typeLabel}${item.clickUrl ? ' • 🔗 Link Active' : ''}</div>
          </div>
        </div>
        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
          <button type="button" class="staff-pw-btn" onclick="moveAdItem('${item.id}', -1)" title="উপরে নিন">▲</button>
          <button type="button" class="staff-pw-btn" onclick="moveAdItem('${item.id}', 1)" title="নিচে নিন">▼</button>
          <button type="button" class="staff-pw-btn" onclick="toggleAdItemActive('${item.id}')">${item.active ? '✅ ON' : '⏸️ OFF'}</button>
          <button type="button" class="staff-pw-btn" onclick="editAdItem('${item.id}')">✏️ Edit</button>
          <button type="button" class="staff-pw-btn" style="color:#ef4444;" onclick="deleteAdItem('${item.id}')">🗑️</button>
        </div>
      </div>`;
  }).join('');
}

function extractYtIdForAd(url) {
  if (!url) return null;
  try {
    const u = new URL(url.startsWith('http') ? url : 'https://' + url);
    if (u.hostname.includes('youtu.be')) return u.pathname.replace('/', '').split('/')[0] || null;
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && parts[1]) return parts[1];
    }
  } catch (e) {}
  return null;
}

function updateAdPreview() {
  const box = $('ad-live-preview');
  const cfg = collectAdConfig();
  if ($('ad-width-val')) $('ad-width-val').textContent = `${cfg.widthPercent}%`;
  if ($('ad-height-px-val')) $('ad-height-px-val').textContent = `${cfg.heightPx}px`;
  if ($('ad-title-size-val')) $('ad-title-size-val').textContent = `${cfg.titleSize}px`;
  if ($('ad-subtitle-size-val')) $('ad-subtitle-size-val').textContent = `${cfg.subtitleSize}px`;
  if ($('ad-interval-val')) $('ad-interval-val').textContent = `${cfg.slideIntervalSec}s`;
  if (!box) return;

  if (adPreviewTimer) {
    clearInterval(adPreviewTimer);
    adPreviewTimer = null;
  }

  if (!cfg.enabled) {
    box.innerHTML = '<span style="color:#64748b;">⏸️ বিজ্ঞাপন বর্তমানে বন্ধ (OFF) আছে। চালু করতে উপরের সুইচ ON করুন।</span>';
    return;
  }

  const activeItems = adPlaylist.filter(x => x.active);
  const itemsToPreview = activeItems.length > 0 ? activeItems : [{
    type: cfg.type,
    title: cfg.title,
    subtitle: cfg.subtitle,
    mediaUrl: cfg.mediaUrl,
    clickUrl: cfg.clickUrl,
    ctaText: cfg.ctaText
  }];

  const renderSinglePreview = () => {
    const idx = adPreviewSlideIdx % itemsToPreview.length;
    const item = itemsToPreview[idx];
    const hPx = `${cfg.heightPx}px`;
    const wPct = `${cfg.widthPercent}%`;
    const animCls = cfg.animation && cfg.animation !== 'none' ? `ad-anim-${cfg.animation}` : '';
    const transCls = `ad-trans-${cfg.transitionStyle || 'slide'}`;
    const counterBadge = itemsToPreview.length > 1
      ? `<span style="position:absolute; top:8px; right:10px; background:rgba(0,0,0,0.72); color:#f8fafc; font-size:10px; font-weight:700; padding:3px 8px; border-radius:999px; z-index:20;">${idx + 1} / ${itemsToPreview.length}</span>`
      : '';

    if (item.type === 'banner' && item.mediaUrl) {
      box.innerHTML = `
        <div class="ad-preview-stage ${animCls} ${transCls}" style="position:relative; width:${wPct}; margin:0 auto; height:${hPx}; border-radius:12px; overflow:hidden; background:#0f172a;">
          <img src="${escapeHtml(item.mediaUrl)}" alt="Ad Banner" style="width:100%; height:100%; object-fit:cover; display:block;" />
          <span style="position:absolute; top:8px; left:10px; background:rgba(0,0,0,0.68); color:#38bdf8; font-size:10px; font-weight:800; padding:3px 8px; border-radius:999px;">AD • SPONSORED</span>
          ${counterBadge}
          ${(item.title || item.subtitle || item.clickUrl) ? `
            <div style="position:absolute; inset:auto 0 0 0; padding:10px 14px; background:linear-gradient(transparent, rgba(2,6,23,0.9)); display:flex; align-items:center; justify-content:space-between; gap:10px;">
              <div class="${cfg.animation === 'marquee-text' ? 'ad-marquee-text' : ''}" style="min-width:0; flex:1;">
                ${item.title ? `<div style="color:#fff; font-weight:800; font-size:${cfg.titleSize}px; line-height:1.25;">${escapeHtml(item.title)}</div>` : ''}
                ${item.subtitle ? `<div style="color:#cbd5e1; font-size:${cfg.subtitleSize}px; margin-top:2px;">${escapeHtml(item.subtitle)}</div>` : ''}
              </div>
              ${item.clickUrl ? `<span style="background:#2563eb; color:#fff; padding:6px 12px; border-radius:8px; font-size:12px; font-weight:700; white-space:nowrap;">${escapeHtml(item.ctaText || 'বিস্তারিত')}</span>` : ''}
            </div>
          ` : ''}
        </div>`;
      return;
    }

    if (item.type === 'video' && item.mediaUrl) {
      const ytId = extractYtIdForAd(item.mediaUrl);
      box.innerHTML = ytId
        ? `<div class="ad-preview-stage ${animCls} ${transCls}" style="position:relative; width:${wPct}; margin:0 auto; height:${hPx}; border-radius:12px; overflow:hidden; background:#000;"><iframe src="https://www.youtube.com/embed/${ytId}?autoplay=0&mute=1&rel=0" style="width:100%; height:100%; border:none;" allowfullscreen></iframe><span style="position:absolute; top:8px; left:10px; background:rgba(0,0,0,0.72); color:#34d399; font-size:10px; font-weight:800; padding:3px 8px; border-radius:999px;">VIDEO AD</span>${counterBadge}</div>`
        : `<div class="ad-preview-stage ${animCls} ${transCls}" style="position:relative; width:${wPct}; margin:0 auto; height:${hPx}; border-radius:12px; overflow:hidden; background:#000;"><video src="${escapeHtml(item.mediaUrl)}" muted controls playsinline style="width:100%; height:100%; object-fit:cover;"></video><span style="position:absolute; top:8px; left:10px; background:rgba(0,0,0,0.72); color:#34d399; font-size:10px; font-weight:800; padding:3px 8px; border-radius:999px;">VIDEO AD</span>${counterBadge}</div>`;
      return;
    }

    box.innerHTML = `
      <div class="ad-preview-stage ${animCls} ${transCls}" style="width:${wPct}; margin:0 auto; min-height:${hPx}; border-radius:12px; padding:16px 20px; background:linear-gradient(135deg, #1d4ed8, #7c3aed, #db2777); display:flex; align-items:center; justify-content:space-between; gap:14px; flex-wrap:wrap; overflow:hidden; position:relative;">
        ${counterBadge}
        <div class="${cfg.animation === 'marquee-text' ? 'ad-marquee-text' : ''}" style="min-width:0; flex:1;">
          <span style="background:rgba(255,255,255,0.2); color:#fff; font-size:10px; font-weight:800; padding:2px 8px; border-radius:999px;">SPONSORED</span>
          <div style="color:#fff; font-size:${cfg.titleSize}px; font-weight:800; margin-top:6px; line-height:1.25;">${escapeHtml(item.title || 'আপনার বিজ্ঞাপনের শিরোনাম এখানে দেখাবে')}</div>
          ${item.subtitle ? `<div style="color:#e2e8f0; font-size:${cfg.subtitleSize}px; margin-top:3px;">${escapeHtml(item.subtitle)}</div>` : ''}
        </div>
        <span style="background:#ffffff; color:#1e1b4b; padding:9px 16px; border-radius:10px; font-size:13px; font-weight:800; white-space:nowrap;">${escapeHtml(item.ctaText || 'বিস্তারিত দেখুন')} ↗</span>
      </div>`;
  };

  renderSinglePreview();
  if (itemsToPreview.length > 1) {
    adPreviewTimer = setInterval(() => {
      adPreviewSlideIdx = (adPreviewSlideIdx + 1) % itemsToPreview.length;
      renderSinglePreview();
    }, Math.max(3, cfg.slideIntervalSec || 5) * 1000);
  }
}

function handleAdImageUpload(event) {
  const file = event.target && event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    const img = new Image();
    img.onload = function () {
      const maxW = 1200;
      const scale = img.width > maxW ? (maxW / img.width) : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      if ($('ad-media-url')) $('ad-media-url').value = dataUrl;
      if ($('ad-type')) $('ad-type').value = 'banner';
      if ($('ad-enabled')) $('ad-enabled').checked = true;
      updateAdPreview();
      showToast('ব্যানার ছবি আপলোড হয়েছে! এখন "Save & Publish Ad Live" ক্লিক করুন।', 'success');
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

async function saveAndPublishAd() {
  if (!requirePermission('adminControl')) return;
  const adCfg = collectAdConfig();
  adminSettings.advertising = adCfg;
  adminSettings.updatedAt = new Date().toISOString();
  localStorage.setItem(ADMIN_SETTINGS_KEY, JSON.stringify(adminSettings));

  const statusEl = $('ad-publish-status');
  if (statusEl) statusEl.textContent = '⏳ মেইন টিভিতে লাইভ আপডেট হচ্ছে...';

  let liveSynced = false;
  try {
    const r = await fetch(LIVE_TV_ADS_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ advertising: adCfg })
    });
    if (r.ok) liveSynced = true;
  } catch (e) {}

  // Also permanently commit to site-control.json if GitHub Publish Token is set
  const token = ($('ctrl-gh-token') ? $('ctrl-gh-token').value.trim() : '') || localStorage.getItem('sazibtv_gh_publish_token') || '';
  if (token) {
    try {
      await githubUpdateFile(token, 'public/site-control.json', adminSettings, 'chore(admin): live update Main TV advertising');
    } catch (e) {}
  }

  logAdminAction('AD_UPDATED', `Main TV Ad ${adCfg.enabled ? 'ENABLED' : 'DISABLED'} (${adCfg.type})`);
  if (statusEl) {
    statusEl.innerHTML = liveSynced
      ? '✅ <strong>লাইভ হয়েছে!</strong> <code>tofun-tv.vercel.app</code>-এ এখনই দেখা যাবে।'
      : '✅ সেভ হয়েছে! (সার্ভার কানেক্ট হলেই লাইভ হয়ে যাবে)';
  }
  showToast(adCfg.enabled ? '📢 মেইন টিভিতে বিজ্ঞাপন লাইভ হয়েছে!' : '⏸️ মেইন টিভির বিজ্ঞাপন বন্ধ করা হয়েছে।', 'success');
}

async function clearAdvertising() {
  if (!requirePermission('adminControl')) return;
  applyAdToUI({ ...DEFAULT_ADVERTISING, enabled: false });
  await saveAndPublishAd();
}

async function fetchLiveAdConfig() {
  try {
    const r = await fetch(`${LIVE_TV_ADS_API}?t=${Date.now()}`);
    if (r.ok) {
      const data = await r.json();
      if (data && data.advertising) {
        adminSettings.advertising = { ...DEFAULT_ADVERTISING, ...data.advertising };
        applyAdToUI(adminSettings.advertising);
      }
    }
  } catch (e) {}
}

function saveGithubToken() {
  const tok = $('ctrl-gh-token') ? $('ctrl-gh-token').value.trim() : '';
  if (tok) {
    localStorage.setItem('sazibtv_gh_publish_token', tok);
    showToast('GitHub Publish Token saved in this browser', 'info');
  } else {
    localStorage.removeItem('sazibtv_gh_publish_token');
  }
}

async function githubUpdateFile(token, repoPath, jsonObj, commitMessage) {
  const apiUrl = `https://api.github.com/repos/sazibkhan-me-6/sazib-tv-admin/contents/${repoPath}`;
  const headers = {
    'Authorization': `Bearer ${token}`,
    'Accept': 'application/vnd.github+json',
    'Content-Type': 'application/json'
  };
  let sha = undefined;
  const getRes = await fetch(apiUrl, { headers });
  if (getRes.ok) {
    const existing = await getRes.json();
    sha = existing.sha;
  }
  const contentStr = JSON.stringify(jsonObj, null, 2);
  const b64 = btoa(unescape(encodeURIComponent(contentStr)));
  const putRes = await fetch(apiUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ message: commitMessage, content: b64, sha, branch: 'main' })
  });
  if (!putRes.ok) {
    const err = await putRes.json().catch(() => ({}));
    throw new Error(err.message || `GitHub HTTP ${putRes.status}`);
  }
  return putRes.json();
}

async function publishLiveToSazibTv() {
  if (!requirePermission('adminControl')) return;
  await saveAdminSettings(false);
  const statusEl = $('publish-live-status');
  const token = ($('ctrl-gh-token') ? $('ctrl-gh-token').value.trim() : '') || localStorage.getItem('sazibtv_gh_publish_token') || '';

  if (token) {
    localStorage.setItem('sazibtv_gh_publish_token', token);
    if (statusEl) statusEl.textContent = '⏳ Publishing live settings & channels to tofun-tv.vercel.app...';
    showToast('Publishing live changes to tofun-tv.vercel.app...', 'info');
    try {
      await githubUpdateFile(token, 'public/site-control.json', adminSettings, 'chore(admin): live update site-control settings');
      await githubUpdateFile(token, 'public/channels.json', channels, `chore(admin): live update ${channels.length} channels`);
      if (statusEl) statusEl.innerHTML = '✅ <strong>Published Live!</strong> <code>tofun-tv.vercel.app</code> will reflect changes within ~15 seconds.';
      logAdminAction('LIVE_PUBLISH', `Published ${channels.length} channels & site controls to tofun-tv.vercel.app`);
      showToast('Published live to tofun-tv.vercel.app!', 'success');
      return;
    } catch (err) {
      if (statusEl) statusEl.textContent = `❌ Publish failed: ${err.message}`;
      showToast('Live publish failed: ' + err.message, 'error');
      return;
    }
  }

  if (isServerMode) {
    await syncWithTvApp();
    if (statusEl) statusEl.textContent = '✅ Synced locally with Sazib TV source!';
    return;
  }

  if (statusEl) statusEl.textContent = 'ℹ️ Enter a GitHub token above to push live from Vercel, or run locally.';
  showToast('Paste your GitHub token in Live Publish to push changes directly to tofun-tv.vercel.app', 'info');
}

async function saveAdminSettings(showSuccessToast = false) {
  if (!requirePermission('adminControl')) return;
  adminSettings = {
    maintenanceMode: $('ctrl-maintenance') ? $('ctrl-maintenance').checked : false,
    masterStreaming: $('ctrl-streaming') ? $('ctrl-streaming').checked : true,
    showDemoAccounts: $('ctrl-demo-mode') ? $('ctrl-demo-mode').checked : true,
    maintenanceMessage: $('ctrl-maintenance-msg') ? $('ctrl-maintenance-msg').value.trim() : '',
    announcementEnabled: $('ctrl-announce-on') ? $('ctrl-announce-on').checked : false,
    announcementText: $('ctrl-announce-text') ? $('ctrl-announce-text').value.trim() : '',
    supportContact: $('ctrl-support-contact') ? $('ctrl-support-contact').value.trim() : '',
    advertising: collectAdConfig(),
    updatedAt: new Date().toISOString()
  };

  localStorage.setItem(ADMIN_SETTINGS_KEY, JSON.stringify(adminSettings));

  if (isServerMode) {
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(adminSettings)
      });
    } catch (e) {}
  }

  logAdminAction(
    'SETTINGS_UPDATED',
    `Maintenance: ${adminSettings.maintenanceMode ? 'ON' : 'OFF'}, Streaming: ${adminSettings.masterStreaming ? 'ON' : 'OFF'}, Announcement: ${adminSettings.announcementEnabled ? 'ON' : 'OFF'}`
  );
  showToast(showSuccessToast ? 'Settings saved & broadcast to Customer Portal!' : 'Platform control updated!', 'success');
}

function bulkSetChannelsStatus(active) {
  if (!requirePermission('channels')) return;
  const label = active ? 'enable' : 'disable';
  if (!confirm(`Are you sure you want to ${label} ALL ${channels.length} channels?`)) return;
  channels.forEach(c => { c.active = active; });
  persistChannels(true);
  logAdminAction('BULK_CHANNELS', `${active ? 'Enabled' : 'Disabled'} all ${channels.length} channels`);
  showToast(`All ${channels.length} channels ${active ? 'enabled' : 'disabled'}!`, 'success');
}

// ==========================================
// ROLE-BASED ACCESS CONTROL (RBAC) ENGINE
// ==========================================
const ROLE_DEFAULT_PERMS = {
  'Super Admin': ['dashboard', 'channels', 'customers', 'sync', 'adminControl'],
  'Agent Manager': ['dashboard', 'customers'],
  'Channel Manager': ['dashboard', 'channels'],
  'Customer Support': ['dashboard', 'customers'],
  'Custom Role': ['dashboard']
};

const PERM_LABELS = {
  dashboard: '📊 Dashboard',
  channels: '📺 Channels',
  customers: '👥 Customers',
  sync: '⚡ Sync & Backup',
  adminControl: '🛡️ Admin Control'
};

function getAdminPermissions(user) {
  if (!user) return [];
  if (user.isPrimary || user.role === 'Super Admin') {
    return ['dashboard', 'channels', 'customers', 'sync', 'adminControl'];
  }
  if (Array.isArray(user.permissions) && user.permissions.length > 0) {
    return user.permissions;
  }
  return ROLE_DEFAULT_PERMS[user.role] || ['dashboard'];
}

function hasPermission(perm) {
  if (!currentAdmin) return false;
  return getAdminPermissions(currentAdmin).includes(perm);
}

function requirePermission(perm) {
  if (!hasPermission(perm)) {
    showToast(`⛔ Access Denied: You do not have "${PERM_LABELS[perm] || perm}" permission.`, 'error');
    return false;
  }
  return true;
}

function applyRolePermissions() {
  if (!currentAdmin) return;
  const perms = getAdminPermissions(currentAdmin);
  const can = p => perms.includes(p);

  // 1. Strictly show/hide Main Page Sections (Users cannot even SEE sections they lack permission for)
  const sectionMap = {
    'dashboard': can('dashboard'),
    'channels': can('channels'),
    'categories': can('channels'),
    'customers-section': can('customers'),
    'admin-control': can('adminControl'),
    'sync-section': can('sync'),
    'settings': can('sync')
  };
  Object.entries(sectionMap).forEach(([id, visible]) => {
    const el = $(id);
    if (el) el.style.display = visible ? '' : 'none';
  });

  // 2. Strictly show/hide Sidebar Navigation Links
  const navMap = {
    '#dashboard': can('dashboard'),
    '#channels': can('channels'),
    '#categories': can('channels'),
    '#customers-section': can('customers'),
    '#admin-control': can('adminControl'),
    '#sync-section': can('sync'),
    '#settings': can('sync')
  };
  let firstVisibleLink = null;
  document.querySelectorAll('#sidebar-nav .nav-link').forEach(link => {
    const href = link.getAttribute('href');
    const visible = navMap[href] !== false;
    link.style.display = visible ? '' : 'none';
    link.classList.remove('active');
    if (visible && !firstVisibleLink) firstVisibleLink = link;
  });
  if (firstVisibleLink) firstVisibleLink.classList.add('active');

  // 3. Strictly show/hide Header Action Buttons
  const portalBtn = document.querySelector('.btn-customer-portal');
  if (portalBtn) portalBtn.style.display = can('customers') ? '' : 'none';
  const syncBtn = document.querySelector('.btn-sync');
  if (syncBtn) syncBtn.style.display = can('sync') ? '' : 'none';

  // 4. Inside Dashboard Stats: hide Channel stats if no channels perm, hide Customer stats if no customers perm
  const statCards = document.querySelectorAll('#dashboard .stat-card');
  if (statCards.length >= 4) {
    statCards[0].style.display = can('channels') ? '' : 'none';
    statCards[1].style.display = can('channels') ? '' : 'none';
    statCards[2].style.display = can('customers') ? '' : 'none';
    statCards[3].style.display = can('customers') ? '' : 'none';
  }

  // Refresh scoped customer view & agent dashboard immediately on role switch
  if (typeof renderCustomers === 'function') renderCustomers();
  if (typeof renderAgentManagement === 'function') renderAgentManagement();
}

// ==========================================
// AGENT MANAGEMENT SYSTEM (PER-AGENT CUSTOMER TRACKING & CONTROL)
// ==========================================
function openAddAgentModal() {
  if (!requirePermission('adminControl')) return;
  openAddAdminModal(null);
  if ($('new-admin-role')) {
    $('new-admin-role').value = 'Agent Manager';
    applyRolePresetCheckboxes('Agent Manager');
  }
  if ($('addAdminModalTitle')) $('addAdminModalTitle').textContent = 'Add New Agent Manager';
  if ($('addAdminSubmitBtn')) $('addAdminSubmitBtn').textContent = 'Create Agent Account';
}

function viewAgentCustomers(agentId) {
  customerAgentFilter = agentId || 'all';
  if ($('cust-filter-agent')) $('cust-filter-agent').value = customerAgentFilter;
  renderCustomers();
  const sec = $('customers-section');
  if (sec) sec.scrollIntoView({ behavior: 'smooth' });
  const ag = adminUsers.find(u => u.id === agentId);
  showToast(ag ? `Showing customers of Agent: ${ag.name}` : 'Showing all customers', 'info');
}

function populateAgentDropdowns() {
  const agents = adminUsers.filter(u => u.role === 'Agent Manager');

  const filterSelect = $('cust-filter-agent');
  if (filterSelect) {
    const directCount = customers.filter(c => !c.agentId).length;
    let html = `<option value="all">All Agents (${customers.length})</option>`;
    html += `<option value="direct" ${customerAgentFilter === 'direct' ? 'selected' : ''}>Direct / Admin (${directCount})</option>`;
    agents.forEach(a => {
      const cnt = customers.filter(c => c.agentId === a.id).length;
      html += `<option value="${esc(a.id)}" ${customerAgentFilter === a.id ? 'selected' : ''}>🤝 ${esc(a.name)} (${cnt})</option>`;
    });
    filterSelect.innerHTML = html;
  }

  const modalSelect = $('cust-agent');
  if (modalSelect) {
    const prev = modalSelect.value;
    let html = `<option value="">Direct / Super Admin (No Agent)</option>`;
    agents.forEach(a => {
      html += `<option value="${esc(a.id)}">🤝 ${esc(a.name)} (@${esc(a.username)})</option>`;
    });
    modalSelect.innerHTML = html;
    if (prev) modalSelect.value = prev;
  }
}

function renderAgentManagement() {
  const tbody = $('agent-mgmt-rows');
  if (!tbody) return;

  const agents = adminUsers.filter(u => u.role === 'Agent Manager');
  const today = new Date().toISOString().split('T')[0];

  if (agents.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align:center; padding:24px; color:#64748b;">
          এখনো কোনো এজেন্ট তৈরি করা হয়নি। নতুন এজেন্ট যোগ করতে উপরের <strong>＋ Add New Agent</strong> বাটনে ক্লিক করুন।
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = agents.map(a => {
    const agCustomers = customers.filter(c => c.agentId === a.id);
    const total = agCustomers.length;
    const active = agCustomers.filter(c => c.status === 'active' && (!c.expiresAt || c.expiresAt >= today)).length;
    const expired = agCustomers.filter(c => c.status !== 'blocked' && c.expiresAt && c.expiresAt < today).length;
    const blocked = agCustomers.filter(c => c.status === 'blocked').length;
    const isActive = a.status !== 'suspended';

    return `
      <tr>
        <td>
          <strong style="color:#0f172a;">🤝 ${esc(a.name)}</strong>
        </td>
        <td><span class="cust-code-badge">${esc(a.username)}</span></td>
        <td>
          <strong style="font-size:16px; color:#7c3aed;">${total}</strong>
          <small style="color:#64748b;"> customers</small>
        </td>
        <td>
          <span class="log-action-badge" style="background:#ecfdf5; color:#047857;">🟢 ${active} Active</span>
          <span class="log-action-badge" style="background:#fef2f2; color:#b91c1c;">🔴 ${expired} Expired</span>
          <span class="log-action-badge" style="background:#f1f5f9; color:#475569;">⚪ ${blocked} Blocked</span>
        </td>
        <td>
          <span class="status ${isActive ? '' : 'off'}" onclick="toggleAdminUserStatus('${a.id}')">
            ${isActive ? '🟢 Active' : '⚪ Suspended'}
          </span>
        </td>
        <td>
          <div class="actions">
            <button onclick="viewAgentCustomers('${a.id}')" style="background:#f5f3ff; color:#7c3aed; border-color:#ddd6fe;" title="View & Control this Agent's Customers">
              👁️ Customers (${total})
            </button>
            <button onclick="editAdminUser('${a.id}')" title="Edit Agent">✏️</button>
            <button onclick="toggleAdminUserStatus('${a.id}')" title="${isActive ? 'Suspend Agent' : 'Activate Agent'}">${isActive ? '🔒' : '🔓'}</button>
            <button class="btn-del" onclick="deleteAdminUser('${a.id}')" title="Delete Agent">🗑️</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function applyRolePresetCheckboxes(role) {
  const perms = ROLE_DEFAULT_PERMS[role] || ['dashboard'];
  ['dashboard', 'channels', 'customers', 'sync', 'adminControl'].forEach(p => {
    const cb = $(`perm-${p}`);
    if (cb) cb.checked = perms.includes(p);
  });
}

const revealedStaffPasswords = new Set();

function toggleStaffPassword(userId) {
  if (!requirePermission('adminControl')) return;
  if (revealedStaffPasswords.has(userId)) {
    revealedStaffPasswords.delete(userId);
  } else {
    revealedStaffPasswords.add(userId);
  }
  renderAdminUsers();
}

function renderAdminUsers() {
  const tbody = $('admin-users-rows');
  if (!tbody) return;
  tbody.innerHTML = adminUsers.map(u => {
    const roleClass = u.role === 'Super Admin' ? 'role-super' : u.role === 'Agent Manager' ? 'role-agent' : u.role === 'Channel Manager' ? 'role-manager' : 'role-support';
    const isActive = u.status !== 'suspended';
    const isSelf = currentAdmin && currentAdmin.id === u.id;
    const perms = getAdminPermissions(u);
    const permBadges = perms.map(p => `<span class="log-action-badge" style="margin:2px;">${PERM_LABELS[p] || p}</span>`).join(' ');
    const isRevealed = revealedStaffPasswords.has(u.id);
    const pwDisplay = isRevealed ? esc(u.password || '') : '••••••••';
    return `
      <tr>
        <td><strong>${esc(u.name)}</strong> ${isSelf ? '<small style="color:#2563eb;">(You)</small>' : ''}</td>
        <td><span class="cust-code-badge">${esc(u.username)}</span></td>
        <td>
          <div class="staff-pw-cell">
            <code class="cust-code-badge" style="min-width:78px; text-align:center;">${pwDisplay}</code>
            <button type="button" class="staff-pw-btn" onclick="toggleStaffPassword('${u.id}')" title="Show / Hide Password">
              ${isRevealed ? '🙈 Hide' : '👁️ Show'}
            </button>
          </div>
        </td>
        <td><span class="role-badge ${roleClass}">${esc(u.role)}</span></td>
        <td><div style="display:flex; flex-wrap:wrap; gap:3px;">${permBadges}</div></td>
        <td>
          <span class="status ${isActive ? '' : 'off'}" ${u.isPrimary ? '' : `onclick="toggleAdminUserStatus('${u.id}')"`}>
            ${isActive ? '🟢 Active' : '⚪ Suspended'}
          </span>
        </td>
        <td>
          <div class="actions">
            ${u.isPrimary
              ? '<span style="font-size:12px; color:#64748b;">Primary Protected</span>'
              : `<button onclick="editAdminUser('${u.id}')" title="Edit Role & Permissions">✏️ Edit</button>
                 <button onclick="toggleAdminUserStatus('${u.id}')">${isActive ? '🔒' : '🔓'}</button>
                 <button class="btn-del" onclick="deleteAdminUser('${u.id}')">🗑️</button>`
            }
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function openAddAdminModal(userToEdit = null) {
  if (!requirePermission('adminControl')) return;
  const form = $('addAdminForm');
  if (form) form.reset();
  if ($('edit-admin-id')) $('edit-admin-id').value = userToEdit ? userToEdit.id : '';
  if ($('addAdminModalTitle')) $('addAdminModalTitle').textContent = userToEdit ? 'Edit Staff Admin & Permissions' : 'Add Staff Admin';
  if ($('addAdminSubmitBtn')) $('addAdminSubmitBtn').textContent = userToEdit ? 'Save Changes' : 'Create Admin Account';

  if (userToEdit) {
    $('new-admin-name').value = userToEdit.name || '';
    $('new-admin-username').value = userToEdit.username || '';
    $('new-admin-password').value = userToEdit.password || '';
    $('new-admin-role').value = userToEdit.role || 'Custom Role';
    const perms = getAdminPermissions(userToEdit);
    ['dashboard', 'channels', 'customers', 'sync', 'adminControl'].forEach(p => {
      const cb = $(`perm-${p}`);
      if (cb) cb.checked = perms.includes(p);
    });
  } else {
    $('new-admin-role').value = 'Channel Manager';
    applyRolePresetCheckboxes('Channel Manager');
  }

  if ($('addAdminModal')) $('addAdminModal').classList.add('show');
}

function editAdminUser(id) {
  if (!requirePermission('adminControl')) return;
  const u = adminUsers.find(x => x.id === id);
  if (u && !u.isPrimary) openAddAdminModal(u);
}

function closeAddAdminModal() {
  if ($('addAdminModal')) $('addAdminModal').classList.remove('show');
}

function toggleAdminUserStatus(id) {
  if (!requirePermission('adminControl')) return;
  const u = adminUsers.find(x => x.id === id);
  if (!u || u.isPrimary) return;
  u.status = u.status === 'suspended' ? 'active' : 'suspended';
  saveAdminUsers();
  logAdminAction('ADMIN_STATUS', `${u.username} set to ${u.status}`);
  showToast(`Admin "${u.username}" is now ${u.status}`, 'info');
}

function deleteAdminUser(id) {
  if (!requirePermission('adminControl')) return;
  const u = adminUsers.find(x => x.id === id);
  if (!u || u.isPrimary) return;
  if (!confirm(`Delete admin account "${u.name}" (${u.username})?`)) return;
  adminUsers = adminUsers.filter(x => x.id !== id);
  saveAdminUsers();
  logAdminAction('ADMIN_DELETED', `Deleted staff admin "${u.username}"`);
  showToast(`Removed admin "${u.username}"`, 'info');
}

function renderAuditLogs() {
  const tbody = $('audit-log-rows');
  if (!tbody) return;
  if (auditLogs.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:#64748b; padding:18px;">No activity logs recorded yet.</td></tr>';
    return;
  }
  tbody.innerHTML = auditLogs.map(l => `
    <tr>
      <td style="font-size:12px; color:#64748b;">${esc(l.time)}</td>
      <td><strong>${esc(l.admin)}</strong></td>
      <td><span class="log-action-badge">${esc(l.action)}</span></td>
      <td style="font-size:13px; color:#334155;">${esc(l.details)}</td>
    </tr>
  `).join('');
}

function clearAuditLogs() {
  if (!confirm('Clear all admin activity audit logs?')) return;
  auditLogs = [];
  localStorage.setItem(ADMIN_LOGS_KEY, '[]');
  renderAuditLogs();
  showToast('Audit logs cleared', 'info');
}

function exportAuditLogs() {
  const blob = new Blob([JSON.stringify(auditLogs, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sazibtv-audit-logs-${new Date().toISOString().split('T')[0]}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast('Exported admin audit logs!', 'success');
}

function initAdminControl() {
  adminUsers = loadAdminUsers();
  adminSettings = loadAdminSettings();
  auditLogs = loadAuditLogs();

  // Check existing session
  const savedSession = localStorage.getItem(ADMIN_SESSION_KEY) || sessionStorage.getItem(ADMIN_SESSION_KEY);
  if (savedSession) {
    try {
      const parsed = JSON.parse(savedSession);
      const valid = adminUsers.find(u => u.id === parsed.id && u.status !== 'suspended');
      if (valid) {
        currentAdmin = valid;
        hideAdminGate();
        updateSidebarAdminProfile();
        applyRolePermissions();
      } else {
        showAdminGate();
      }
    } catch (e) {
      showAdminGate();
    }
  } else {
    showAdminGate();
  }

  // Bind Admin Login Form
  const loginForm = $('admin-login-form');
  if (loginForm) {
    loginForm.onsubmit = e => {
      e.preventDefault();
      const username = $('admin-login-user').value.trim().toLowerCase();
      const password = $('admin-login-pass').value;
      const remember = $('admin-login-remember').checked;
      const errBox = $('admin-login-error');

      const matched = adminUsers.find(u => u.username.toLowerCase() === username && u.password === password);
      if (!matched) {
        errBox.textContent = 'Invalid username or password. Please try again.';
        errBox.hidden = false;
        return;
      }
      if (matched.status === 'suspended') {
        errBox.textContent = 'This admin account is suspended by Super Admin.';
        errBox.hidden = false;
        return;
      }

      errBox.hidden = true;
      currentAdmin = matched;
      const payload = JSON.stringify({ id: matched.id, username: matched.username });
      if (remember) localStorage.setItem(ADMIN_SESSION_KEY, payload);
      else sessionStorage.setItem(ADMIN_SESSION_KEY, payload);

      hideAdminGate();
      updateSidebarAdminProfile();
      applyRolePermissions();
      logAdminAction('LOGIN', `Signed in as ${matched.username} (${matched.role})`);
      showToast(`Welcome back, ${matched.name}!`, 'success');
    };
  }

  // Bind Change Password Form
  const pwForm = $('change-password-form');
  if (pwForm) {
    pwForm.onsubmit = e => {
      e.preventDefault();
      if (!currentAdmin) return;
      const oldPw = $('sec-old-pass').value;
      const newPw = $('sec-new-pass').value;
      const confirmPw = $('sec-confirm-pass').value;

      if (oldPw !== currentAdmin.password) {
        showToast('Current password is incorrect!', 'error');
        return;
      }
      if (newPw !== confirmPw) {
        showToast('New passwords do not match!', 'error');
        return;
      }

      const idx = adminUsers.findIndex(u => u.id === currentAdmin.id);
      if (idx !== -1) {
        adminUsers[idx].password = newPw;
        currentAdmin.password = newPw;
        saveAdminUsers();
        pwForm.reset();
        logAdminAction('PASSWORD_CHANGED', `Updated password for ${currentAdmin.username}`);
        showToast('Admin password updated successfully!', 'success');
      }
    };
  }

  // Bind Add / Edit Sub-Admin Form with Granular Permissions
  const addAdminForm = $('addAdminForm');
  if (addAdminForm) {
    addAdminForm.onsubmit = e => {
      e.preventDefault();
      if (!requirePermission('adminControl')) return;

      const editId = $('edit-admin-id') ? $('edit-admin-id').value.trim() : '';
      const name = $('new-admin-name').value.trim();
      const username = $('new-admin-username').value.trim().toLowerCase();
      const password = $('new-admin-password').value;
      const role = $('new-admin-role').value;

      const permissions = ['dashboard', 'channels', 'customers', 'sync', 'adminControl']
        .filter(p => $(`perm-${p}`) && $(`perm-${p}`).checked);
      if (permissions.length === 0) {
        showToast('Please select at least 1 permission!', 'error');
        return;
      }

      if (adminUsers.some(u => u.username.toLowerCase() === username && u.id !== editId)) {
        showToast('Username already exists!', 'error');
        return;
      }

      if (editId) {
        const idx = adminUsers.findIndex(u => u.id === editId);
        if (idx !== -1) {
          adminUsers[idx] = { ...adminUsers[idx], name, username, password, role, permissions };
          saveAdminUsers();
          if (currentAdmin && currentAdmin.id === editId) {
            currentAdmin = adminUsers[idx];
            updateSidebarAdminProfile();
            applyRolePermissions();
          }
          closeAddAdminModal();
          logAdminAction('ADMIN_UPDATED', `Updated "${username}" (${role}) perms: ${permissions.join(', ')}`);
          showToast(`Updated permissions for ${name}!`, 'success');
        }
      } else {
        adminUsers.push({
          id: `adm-${Date.now()}`,
          name,
          username,
          password,
          role,
          permissions,
          status: 'active',
          isPrimary: false
        });
        saveAdminUsers();
        closeAddAdminModal();
        logAdminAction('ADMIN_CREATED', `Created ${role} "${username}" perms: ${permissions.join(', ')}`);
        showToast(`Added ${role}: ${name}`, 'success');
      }
    };
  }

  applySettingsToUI();
  fetchLiveAdConfig();
  renderAdminUsers();
  renderAuditLogs();
}

// Auto-Sync New Customer Signups from Main Sazib TV Site (https://tofun-tv.vercel.app/api/customers)
async function syncLiveSignupsFromMainSite(silent = true) {
  let addedCount = 0;
  const sources = [
    `https://tofun-tv.vercel.app/api/customers?t=${Date.now()}`,
    `/customers.json?t=${Date.now()}`
  ];

  for (const url of sources) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const list = await res.json();
      if (!Array.isArray(list)) continue;

      for (const item of list) {
        if (!item || (!item.phone && !item.email)) continue;
        const exists = customers.some(c =>
          c.id === item.id ||
          (item.phone && c.phone && String(c.phone).trim() === String(item.phone).trim()) ||
          (item.email && c.email && String(c.email).toLowerCase() === String(item.email).toLowerCase())
        );
        if (!exists) {
          customers.unshift({
            id: item.id || `cust-${Date.now()}`,
            name: item.name || 'New Subscriber',
            phone: item.phone || '',
            email: item.email || '',
            address: item.address || '',
            nid: item.nid || '',
            code: item.code || item.activationCode || `SZB-${Math.floor(100000 + Math.random() * 900000)}`,
            token: item.token || `tok_${Date.now()}`,
            plan: item.plan || 'Free',
            allowedCategories: item.allowedCategories || ['all'],
            status: item.status || 'active',
            expiresAt: item.expiresAt || new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
            deviceLimit: item.deviceLimit || 2,
            activeDevices: item.activeDevices || 1,
            platform: item.platform || '',
            createdAt: item.createdAt || new Date().toISOString().split('T')[0],
            notes: item.notes || (item.platform ? `Signed up via ${item.platform}` : 'Signed up via tofun-tv.vercel.app')
          });
          addedCount++;
        }
      }
    } catch {}
  }

  if (addedCount > 0) {
    saveToLocalStorage(CUST_STORAGE_KEY, customers);
    renderCustomers();
    // Auto-push newly synced signups to Google Sheet immediately
    const cfg = loadGoogleSheetConfig();
    if (cfg.scriptUrl) pushAllCustomersToGoogleSheet(true);
    if (typeof logAdminAction === 'function') {
      logAdminAction('NEW_SIGNUP_SYNC', `Auto-synced ${addedCount} new customer(s) from tofun-tv.vercel.app`);
    }
    showToast(`🎉 ${addedCount} new customer signup(s) synced automatically!`, 'success');
  } else if (!silent) {
    showToast('Customer list is already up to date!', 'info');
  }
}

// ==========================================
// GOOGLE SHEET LIVE 2-WAY AUTO-SYNC ENGINE
// ==========================================
const GSHEET_CONFIG_KEY = 'sazibtv_gsheet_config_v1';

const GOOGLE_APPS_SCRIPT_TEMPLATE = `// Sazib TV - Customer Portal Google Sheet Auto-Sync Script
// 1. Paste in Extensions -> Apps Script
// 2. Deploy -> New deployment -> Web app -> Execute as: Me -> Who has access: Anyone
// 3. Copy the Web App URL into Admin Panel -> Customer & User Management

const HEADERS = ['id','name','phone','email','address','code','plan','status','expiresAt','deviceLimit','createdAt','notes','token'];

function doGet(e) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) {
    return ContentService.createTextOutput(JSON.stringify([])).setMimeType(ContentService.MimeType.JSON);
  }
  const headers = rows[0];
  const customers = rows.slice(1).filter(r => r[0] || r[2]).map(r => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = r[i] !== undefined ? String(r[i]) : ''; });
    obj.allowedCategories = ['all'];
    return obj;
  });
  return ContentService.createTextOutput(JSON.stringify(customers)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  const payload = JSON.parse(e.postData.contents || '{}');
  const list = Array.isArray(payload.customers) ? payload.customers : (Array.isArray(payload) ? payload : [payload]);

  sheet.clearContents();
  sheet.appendRow(HEADERS);
  list.forEach(c => {
    sheet.appendRow(HEADERS.map(h => c[h] !== undefined && c[h] !== null ? String(c[h]) : ''));
  });

  return ContentService.createTextOutput(JSON.stringify({ success: true, count: list.length }))
    .setMimeType(ContentService.MimeType.JSON);
}`;

function loadGoogleSheetConfig() {
  try {
    const raw = localStorage.getItem(GSHEET_CONFIG_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return { sheetUrl: '', scriptUrl: '' };
}

function initGoogleSheetUI() {
  const cfg = loadGoogleSheetConfig();
  if ($('gsheet-url')) $('gsheet-url').value = cfg.sheetUrl || '';
  if ($('gscript-url')) $('gscript-url').value = cfg.scriptUrl || '';
  if ($('apps-script-code-box')) $('apps-script-code-box').value = GOOGLE_APPS_SCRIPT_TEMPLATE;
  if ($('gsheet-status')) {
    if (cfg.scriptUrl) {
      $('gsheet-status').textContent = '✅ Connected: Auto-syncing all customer changes to Google Sheet';
    } else if (cfg.sheetUrl) {
      $('gsheet-status').textContent = '✅ Sheet Link saved (Add Apps Script URL for 2-way auto-write)';
    }
  }
}

function saveGoogleSheetConfig() {
  const sheetUrl = ($('gsheet-url') ? $('gsheet-url').value.trim() : '');
  const scriptUrl = ($('gscript-url') ? $('gscript-url').value.trim() : '');
  const cfg = { sheetUrl, scriptUrl, updatedAt: new Date().toISOString() };
  localStorage.setItem(GSHEET_CONFIG_KEY, JSON.stringify(cfg));

  // Also save inside adminSettings so Customer Portal & site-control share it
  adminSettings.googleSheetUrl = sheetUrl;
  adminSettings.googleScriptUrl = scriptUrl;
  localStorage.setItem(ADMIN_SETTINGS_KEY, JSON.stringify(adminSettings));

  if ($('gsheet-status')) {
    $('gsheet-status').textContent = scriptUrl
      ? '✅ Saved! Auto-sync to Google Sheet is ACTIVE.'
      : '✅ Google Sheet Link saved!';
  }
  showToast('Google Sheet configuration saved!', 'success');
  if (scriptUrl) pushAllCustomersToGoogleSheet(false);
}

function openGoogleSheetLink() {
  const url = ($('gsheet-url') ? $('gsheet-url').value.trim() : '') || loadGoogleSheetConfig().sheetUrl;
  if (!url) {
    showToast('Please paste your Google Sheet link first', 'error');
    return;
  }
  window.open(url, '_blank', 'noopener');
}

function openSheetScriptModal() {
  if ($('apps-script-code-box')) $('apps-script-code-box').value = GOOGLE_APPS_SCRIPT_TEMPLATE;
  if ($('sheetScriptModal')) $('sheetScriptModal').classList.add('show');
}

function closeSheetScriptModal() {
  if ($('sheetScriptModal')) $('sheetScriptModal').classList.remove('show');
}

function copyAppsScriptCode() {
  navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_TEMPLATE).then(() => {
    showToast('Apps Script code copied! Paste in Google Sheet -> Extensions -> Apps Script', 'success');
  });
}

async function pushAllCustomersToGoogleSheet(silent = false) {
  const cfg = loadGoogleSheetConfig();
  const scriptUrl = ($('gscript-url') ? $('gscript-url').value.trim() : '') || cfg.scriptUrl;
  if (!scriptUrl) {
    if (!silent) showToast('Add your Google Apps Script Web App URL first (click "Apps Script কোড")', 'error');
    return;
  }
  if ($('gsheet-status')) $('gsheet-status').textContent = `⏳ Syncing ${customers.length} customers to Google Sheet...`;
  try {
    await fetch(scriptUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ customers })
    });
    if ($('gsheet-status')) {
      $('gsheet-status').textContent = `✅ Auto-synced ${customers.length} customers to Google Sheet (${new Date().toLocaleTimeString()})`;
    }
    if (!silent) showToast(`Synced all ${customers.length} customers to Google Sheet!`, 'success');
  } catch (err) {
    if ($('gsheet-status')) $('gsheet-status').textContent = `⚠️ Sync error: ${err.message}`;
    if (!silent) showToast('Google Sheet sync error: ' + err.message, 'error');
  }
}

function parseCsvRows(csvText) {
  const lines = csvText.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map(h => h.replace(/^"|"$/g, '').trim());
  return lines.slice(1).map(line => {
    const vals = line.match(/(".*?"|[^",\s]+)(?=\s*,|\s*$)/g) || line.split(',');
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = (vals[i] || '').replace(/^"|"$/g, '').trim();
    });
    return obj;
  });
}

async function pullCustomersFromGoogleSheet(silent = false) {
  const cfg = loadGoogleSheetConfig();
  const scriptUrl = ($('gscript-url') ? $('gscript-url').value.trim() : '') || cfg.scriptUrl;
  const sheetUrl = ($('gsheet-url') ? $('gsheet-url').value.trim() : '') || cfg.sheetUrl;

  let loadedList = [];
  try {
    if (scriptUrl) {
      const res = await fetch(`${scriptUrl}?t=${Date.now()}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) loadedList = data;
      }
    } else if (sheetUrl) {
      const match = sheetUrl.match(/\/d\/([a-zA-Z0-9-_]+)/);
      if (match) {
        const csvUrl = `https://docs.google.com/spreadsheets/d/${match[1]}/export?format=csv`;
        const res = await fetch(csvUrl);
        if (res.ok) loadedList = parseCsvRows(await res.text());
      }
    } else {
      if (!silent) showToast('Paste a Google Sheet Link or Apps Script URL first', 'error');
      return;
    }

    if (loadedList.length > 0) {
      const deletedIds = new Set(loadFromLocalStorage('sazibtv_deleted_customers_v1') || []);
      let added = 0;
      for (const item of loadedList) {
        if (!item || (!item.phone && !item.email) || deletedIds.has(item.id)) continue;
        const idx = customers.findIndex(c =>
          c.id === item.id || (item.phone && c.phone === item.phone)
        );
        const normalized = {
          id: item.id || `cust-gs-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: item.name || 'Customer',
          phone: item.phone || '',
          email: item.email || '',
          address: item.address || '',
          code: item.code || `SZB-${Math.floor(100000 + Math.random() * 900000)}`,
          token: item.token || `tok_${Date.now()}`,
          plan: item.plan || 'Premium',
          allowedCategories: item.allowedCategories || ['all'],
          status: item.status || 'active',
          expiresAt: item.expiresAt || new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
          deviceLimit: parseInt(item.deviceLimit, 10) || 2,
          activeDevices: 1,
          createdAt: item.createdAt || new Date().toISOString().split('T')[0],
          notes: item.notes || ''
        };
        if (idx === -1) {
          customers.unshift(normalized);
          added++;
        } else {
          customers[idx] = { ...customers[idx], ...normalized };
        }
      }
      saveToLocalStorage(CUST_STORAGE_KEY, customers);
      renderCustomers();
      if ($('gsheet-status')) $('gsheet-status').textContent = `✅ Loaded ${loadedList.length} customers from Google Sheet`;
      if (!silent) showToast(`Loaded ${loadedList.length} customers from Google Sheet (${added} new)!`, 'success');
    } else if (!silent) {
      showToast('Google Sheet is empty or not publicly readable yet', 'info');
    }
  } catch (err) {
    if (!silent) showToast('Could not read Google Sheet: ' + err.message, 'error');
  }
}

function exportCustomersCsv() {
  const headers = ['id','name','phone','email','address','code','plan','status','expiresAt','deviceLimit','createdAt','notes'];
  const rows = [headers.join(',')];
  customers.forEach(c => {
    rows.push(headers.map(h => `"${String(c[h] || '').replace(/"/g, '""')}"`).join(','));
  });
  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sazibtv-customers-${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast(`Exported ${customers.length} customers to CSV (ready for Google Sheets)!`, 'success');
}

// Boot Application
window.addEventListener('DOMContentLoaded', () => {
  initAdminControl();
  initGoogleSheetUI();
  initApp().then(() => {
    pullCustomersFromGoogleSheet(true);
    syncLiveSignupsFromMainSite(true);
    setInterval(() => syncLiveSignupsFromMainSite(true), 5000);
  });
});

// Immediately sync new signups whenever Admin returns to this tab
window.addEventListener('focus', () => syncLiveSignupsFromMainSite(true));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) syncLiveSignupsFromMainSite(true);
});
