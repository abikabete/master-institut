/**
 * ============================================================================
 * MASTER INSTITUT — FRONTEND SPA v2 (INSTANT / ZERO-LAG EDITION)
 * - Stale-While-Revalidate cache di localStorage (buka ulang langsung tampil <50ms)
 * - 1-Call Login + Bootstrap & 1-Call Sync
 * - Pindah tab & filter jadwal 100% instan dari memori lokal (0ms loading)
 * - Update lokal langsung setelah simpan/verifikasi/approval
 * ============================================================================
 */

(function () {
  'use strict';

  const API_URL = window.MI_CONFIG.API_URL;
  const TOKEN_KEY = 'mi_portal_token';
  const REMEMBER_KEY = 'mi_portal_remember';
  const CACHE_KEY = 'mi_portal_bootstrap_v2';

  const state = {
    token: null,
    user: null,
    leaveBalance: { tahun: new Date().getFullYear(), kuota_tahunan: 0, cuti_terpakai: 0, cuti_pending: 0, sisa_cuti: 0 },
    branches: ['Pusat', 'Hasmi', 'Baron'],
    classes: [],
    mapel: [],
    tutorsAndStaff: [],
    announcements: [],
    activeTab: 'dashboard',
    isSyncing: false,
    jadwalFilter: {
      kode_minggu: '',
      cabang: '',
      tutor_id: '',
    },
    cache: {
      schedules: [],
      dailyAtt: [],
      teachAtt: [],
      leaves: [],
      payroll: [],
      crm: [],
      users: [],
    },
  };

  // ==========================================================================
  // STORAGE & CACHE HELPERS
  // ==========================================================================

  function getStoredToken() {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || '';
  }

  function saveToken(token, rememberMe) {
    clearToken();
    if (rememberMe) {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(REMEMBER_KEY, '1');
    } else {
      sessionStorage.setItem(TOKEN_KEY, token);
    }
    state.token = token;
  }

  function clearToken() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REMEMBER_KEY);
    localStorage.removeItem(CACHE_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    state.token = null;
  }

  function saveLocalCache() {
    try {
      const snapshot = {
        savedAt: Date.now(),
        token: state.token,
        user: state.user,
        leaveBalance: state.leaveBalance,
        branches: state.branches,
        classes: state.classes,
        mapel: state.mapel,
        tutorsAndStaff: state.tutorsAndStaff,
        announcements: state.announcements,
        cache: state.cache,
      };
      localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
    } catch (e) {}
  }

  function loadLocalCache(token) {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return false;
      const snap = JSON.parse(raw);
      if (!snap || snap.token !== token || !snap.user) return false;
      state.user = snap.user;
      state.leaveBalance = snap.leaveBalance || state.leaveBalance;
      state.branches = snap.branches || ['Pusat', 'Hasmi', 'Baron'];
      state.classes = snap.classes || [];
      state.mapel = snap.mapel || [];
      state.tutorsAndStaff = snap.tutorsAndStaff || [];
      state.announcements = snap.announcements || [];
      state.cache = Object.assign(state.cache, snap.cache || {});
      return true;
    } catch (e) {
      return false;
    }
  }

  function applyBootstrapPayload(boot) {
    if (!boot || !boot.ok) return;
    state.user = boot.user;
    state.leaveBalance = boot.leave_balance || state.leaveBalance;
    state.branches = boot.branches || ['Pusat', 'Hasmi', 'Baron'];
    state.classes = boot.classes || [];
    state.mapel = boot.mapel || [];
    state.tutorsAndStaff = boot.tutors_and_staff || [];
    state.announcements = boot.announcements || [];
    if (Array.isArray(boot.schedules)) state.cache.schedules = boot.schedules;
    if (Array.isArray(boot.daily_attendance)) state.cache.dailyAtt = boot.daily_attendance;
    if (Array.isArray(boot.teaching_attendance)) state.cache.teachAtt = boot.teaching_attendance;
    if (Array.isArray(boot.leave_requests)) state.cache.leaves = boot.leave_requests;
    if (Array.isArray(boot.payroll)) state.cache.payroll = boot.payroll;
    if (Array.isArray(boot.crm_leads)) state.cache.crm = boot.crm_leads;
    if (Array.isArray(boot.users_full)) state.cache.users = boot.users_full;
    saveLocalCache();
  }

  async function apiCall(action, payload = {}, opts = {}) {
    const body = {
      action,
      token: state.token || getStoredToken(),
      payload,
    };

    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
    });

    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('Respons server tidak valid. Pastikan Web App Apps Script sudah di-deploy ulang dengan akses "Anyone".');
    }

    if (json.code === 'UNAUTHORIZED' && !opts.skipAuthRedirect) {
      clearToken();
      showLoginView('Sesi Anda telah berakhir. Silakan login kembali.');
      throw new Error(json.error || 'Sesi tidak valid.');
    }

    return json;
  }

  // ==========================================================================
  // ROLE & FORMAT HELPERS
  // ==========================================================================

  function hasRole(roles = [], subRoles = []) {
    const u = state.user;
    if (!u) return false;
    if (u.Role === 'pimpinan_hr') return true;
    if (roles.includes(u.Role)) return true;
    if (u.Role === 'staff' && subRoles.length > 0) {
      const subs = u.Sub_Roles || [];
      return subRoles.some((r) => subs.includes(r));
    }
    return false;
  }

  function formatRoleLabel(u) {
    if (!u) return '';
    if (u.Role === 'pimpinan_hr') return 'Pimpinan / HR';
    if (u.Role === 'freelance') return 'Pengajar Freelance';
    const subMap = {
      admin: 'Admin',
      pembuat_jadwal: 'Pembuat Jadwal',
      pelihat_absensi: 'Pelihat Absensi',
      crm: 'Pegawai CRM',
    };
    const subs = (u.Sub_Roles || []).map((s) => subMap[s] || s).join(', ');
    return subs ? `Staff Tetap • ${subs}` : 'Staff Tetap';
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRp(num) {
    return 'Rp' + Number(num || 0).toLocaleString('id-ID');
  }

  function todayIso() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function getIsoWeekCode(dateObj) {
    const target = new Date(Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate()));
    const dayNum = target.getUTCDay() || 7;
    target.setUTCDate(target.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((target - yearStart) / 86400000 + 1) / 7);
    return `${target.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }

  function getNextWeekCode() {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return getIsoWeekCode(d);
  }

  function getCurrentWeekCode() {
    return getIsoWeekCode(new Date());
  }

  function statusBadge(status) {
    const s = String(status || '').toLowerCase();
    if (['disetujui', 'terverifikasi', 'dibayar', 'selesai', 'hadir', 'aktif', 'closing'].includes(s)) {
      return `<span class="mi-badge bg-emerald-100 text-emerald-800">${esc(status)}</span>`;
    }
    if (['menunggu', 'draft', 'terjadwal', 'follow up', 'trial', 'baru'].includes(s)) {
      return `<span class="mi-badge bg-amber-100 text-amber-800">${esc(status)}</span>`;
    }
    if (['ditolak', 'batal', 'nonaktif', 'alfa'].includes(s)) {
      return `<span class="mi-badge bg-rose-100 text-rose-800">${esc(status)}</span>`;
    }
    return `<span class="mi-badge bg-blue-100 text-blue-800">${esc(status || '-')}</span>`;
  }

  // ==========================================================================
  // UI FEEDBACK (LOADER, SYNC INDICATOR, TOAST, MODAL)
  // ==========================================================================

  function setLoader(visible, text = 'Memuat data...') {
    const el = document.getElementById('global-loader');
    const txt = document.getElementById('loader-text');
    if (txt) txt.textContent = text;
    el.classList.toggle('hidden', !visible);
  }

  function setSyncIndicator(syncing) {
    state.isSyncing = syncing;
    const btn = document.getElementById('btn-refresh-page');
    if (!btn) return;
    const icon = btn.querySelector('svg, i');
    if (icon) icon.classList.toggle('animate-spin', syncing);
    btn.title = syncing ? 'Sedang menyinkronkan data...' : 'Muat ulang data dari server';
  }

  function toast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    const colors = {
      success: 'bg-[#12134d] text-white border-sky-400/50',
      error: 'bg-rose-700 text-white border-rose-400/50',
      info: 'bg-blue-700 text-white border-blue-400/50',
    };
    const div = document.createElement('div');
    div.className = `mi-toast px-4 py-3 rounded-xl border shadow-xl text-sm font-medium flex items-center gap-2.5 ${colors[type] || colors.info}`;
    div.innerHTML = `<span class="flex-1">${esc(message)}</span>`;
    container.appendChild(div);
    setTimeout(() => div.remove(), 3500);
  }

  function openModal(title, htmlContent) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = htmlContent;
    const root = document.getElementById('modal-root');
    root.classList.remove('hidden');
    root.classList.add('flex');
    lucide.createIcons();
  }

  function closeModal() {
    const root = document.getElementById('modal-root');
    root.classList.add('hidden');
    root.classList.remove('flex');
  }

  // ==========================================================================
  // AUTH FLOW & INSTANT SWR BOOTSTRAP
  // ==========================================================================

  function showLoginView(errMsg = '') {
    document.getElementById('app-view').classList.add('hidden');
    document.getElementById('login-view').classList.remove('hidden');
    const errEl = document.getElementById('login-error');
    if (errMsg) {
      errEl.textContent = errMsg;
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }
    setLoader(false);
    lucide.createIcons();
  }

  function mountAppShell() {
    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('app-view').classList.remove('hidden');
    document.getElementById('sidebar-user-name').textContent = state.user.Nama_Lengkap;
    document.getElementById('sidebar-user-role').textContent = formatRoleLabel(state.user);
    if (!state.jadwalFilter.kode_minggu) {
      state.jadwalFilter.kode_minggu = getNextWeekCode();
    }
    renderSidebar();
    renderCurrentTab();
  }

  async function syncAllData({ silent = false, showToastOnDone = false, forceRefresh = false } = {}) {
    if (!silent) setLoader(true, 'Menyinkronkan data terbaru...');
    setSyncIndicator(true);
    try {
      const boot = await apiCall('get_bootstrap', forceRefresh ? { force_refresh: true } : {});
      if (!boot.ok) throw new Error(boot.error || 'Gagal memuat data.');
      applyBootstrapPayload(boot);
      mountAppShell();
      if (showToastOnDone) {
        toast(forceRefresh ? 'Data terbaru dari Google Sheets berhasil dimuat.' : 'Data berhasil diperbarui.', 'info');
      }
    } catch (err) {
      if (!silent) toast(err.message, 'error');
    } finally {
      setSyncIndicator(false);
      if (!silent) setLoader(false);
    }
  }

  async function initApp() {
    startLiveClock();
    bindGlobalEvents();

    const savedToken = getStoredToken();
    if (!savedToken) {
      showLoginView();
      return;
    }

    state.token = savedToken;

    // 1. Jika ada cache lokal, TAMPILKAN INSTAN (<50ms) lalu sync diam-diam di background!
    if (loadLocalCache(savedToken)) {
      mountAppShell();
      setLoader(false);
      syncAllData({ silent: true });
      return;
    }

    // 2. Jika belum ada cache lokal, cukup 1 kali panggil `get_bootstrap` (sekaligus verifikasi token!)
    setLoader(true, 'Memuat portal Master Institut...');
    try {
      const boot = await apiCall('get_bootstrap', {}, { skipAuthRedirect: true });
      if (boot.ok && boot.user) {
        applyBootstrapPayload(boot);
        mountAppShell();
      } else {
        clearToken();
        showLoginView();
      }
    } catch (e) {
      clearToken();
      showLoginView();
    } finally {
      setLoader(false);
    }
  }

  // ==========================================================================
  // SIDEBAR NAVIGATION (0ms INSTANT SWITCH)
  // ==========================================================================

  function getNavItems() {
    const items = [
      { id: 'dashboard', label: 'Beranda', icon: 'layout-dashboard', subtitle: 'Ringkasan operasional & pengumuman' },
      { id: 'jadwal', label: 'Jadwal Mengajar', icon: 'calendar-days', subtitle: 'Jadwal mengajar mingguan Pusat, Hasmi & Baron' },
    ];

    if (state.user.Role !== 'freelance') {
      items.push({ id: 'absen-harian', label: 'Absen Harian Staff', icon: 'fingerprint', subtitle: 'Check-in / check-out harian karyawan tetap' });
    }

    items.push({ id: 'absen-mengajar', label: 'Absen Mengajar & Siswa', icon: 'clipboard-check', subtitle: 'Laporan mengajar, mapel, materi & kehadiran siswa' });
    items.push({ id: 'cuti', label: 'Cuti & Sisa Cuti', icon: 'calendar-off', subtitle: 'Pengajuan cuti dan pemantauan kuota tahunan' });
    items.push({ id: 'payroll', label: 'Mutasi Gaji', icon: 'wallet', subtitle: 'Slip gaji karyawan tetap & honor mengajar' });

    if (hasRole(['pimpinan_hr'], ['crm', 'admin'])) {
      items.push({ id: 'crm', label: 'CRM Prospek', icon: 'users-round', subtitle: 'Pipeline calon siswa & follow-up orang tua' });
    }

    if (hasRole(['pimpinan_hr'], ['admin', 'pembuat_jadwal'])) {
      items.push({ id: 'master', label: 'Master Kelas & Mapel', icon: 'book-open', subtitle: 'Data kelas & siswa dari Pusat, Hasmi, Baron' });
    }

    if (state.user.Role === 'pimpinan_hr') {
      items.push({ id: 'users', label: 'Kelola Akun & HR', icon: 'shield-check', subtitle: 'Manajemen role, kuota cuti, gaji & tarif sesi' });
    }

    return items;
  }

  function renderSidebar() {
    const nav = document.getElementById('sidebar-nav');
    const items = getNavItems();
    nav.innerHTML = items
      .map(
        (it) => `
        <button class="mi-nav-item ${state.activeTab === it.id ? 'active' : ''}" data-tab="${it.id}">
          <i data-lucide="${it.icon}" class="w-4 h-4 shrink-0"></i>
          <span class="truncate">${it.label}</span>
        </button>`
      )
      .join('');

    nav.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeMobileSidebar();
        switchTab(btn.dataset.tab);
      });
    });
    renderMobileBottomNav();
    lucide.createIcons();
  }

  function renderMobileBottomNav() {
    const bar = document.getElementById('mobile-bottom-nav');
    if (!bar || !state.user) return;
    const quickTabs = [
      { id: 'dashboard', label: 'Beranda', icon: 'layout-dashboard' },
      { id: 'jadwal', label: 'Jadwal', icon: 'calendar-days' },
      { id: 'absen-mengajar', label: 'Absen', icon: 'clipboard-check' },
      { id: 'cuti', label: 'Cuti', icon: 'calendar-off' },
      { id: '__menu__', label: 'Menu', icon: 'menu' },
    ];
    bar.innerHTML = quickTabs
      .map((t) => `
        <button class="mi-bottom-item ${state.activeTab === t.id ? 'active' : ''}" data-btab="${t.id}">
          <i data-lucide="${t.icon}" class="w-5 h-5"></i>
          <span>${t.label}</span>
        </button>`)
      .join('');

    bar.querySelectorAll('[data-btab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.btab === '__menu__') {
          document.getElementById('sidebar').classList.remove('-translate-x-full');
          document.getElementById('sidebar-backdrop').classList.remove('hidden');
        } else {
          switchTab(btn.dataset.btab);
        }
      });
    });
  }

  function switchTab(tabId) {
    state.activeTab = tabId;
    renderSidebar();
    renderCurrentTab();
  }

  function renderCurrentTab(extraArg = null) {
    const tabId = state.activeTab;
    const item = getNavItems().find((i) => i.id === tabId) || { label: 'Beranda', subtitle: '' };
    document.getElementById('page-title').textContent = item.label;
    document.getElementById('page-subtitle').textContent = item.subtitle;

    switch (tabId) {
      case 'dashboard': renderDashboard(); break;
      case 'jadwal': renderJadwalTab(); break;
      case 'absen-harian': renderAbsenHarianTab(); break;
      case 'absen-mengajar': renderAbsenMengajarTab(extraArg); break;
      case 'cuti': renderCutiTab(); break;
      case 'payroll': renderPayrollTab(); break;
      case 'crm': renderCrmTab(); break;
      case 'master': renderMasterTab(); break;
      case 'users': renderUsersTab(); break;
      default: renderDashboard();
    }
    lucide.createIcons();
  }

  // ==========================================================================
  // TAB 1: DASHBOARD / BERANDA (INSTAN DARI CACHE)
  // ==========================================================================

  function renderDashboard() {
    const nextWeek = getNextWeekCode();
    const nextSchedules = state.cache.schedules.filter((s) => String(s.Kode_Minggu) === nextWeek);
    const teachLogs = state.cache.teachAtt;
    const leaves = state.cache.leaves;

    const pendingLeaves = leaves.filter((l) => String(l.Status).toLowerCase() === 'menunggu').length;
    const myMonthSessions = teachLogs.filter((t) => String(t.Tanggal || '').startsWith(todayIso().slice(0, 7))).length;
    const canPostAnn = hasRole(['pimpinan_hr'], ['admin']);

    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="space-y-6">
        <div class="mi-kpi-gradient rounded-2xl p-6 text-white shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div class="flex items-center gap-4">
            <img src="./assets/logo-master-institut.jpg" alt="Master Institut" class="w-16 h-16 rounded-2xl object-cover border-2 border-white/25 shadow-md hidden sm:block" />
            <div>
              <span class="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider bg-white/15 px-2.5 py-1 rounded-full text-amber-300 mb-1.5">
                ${esc(formatRoleLabel(state.user))} • Cabang ${esc(state.user.Cabang_Utama || 'Pusat')}
              </span>
              <h1 class="text-xl md:text-2xl font-extrabold">Halo, ${esc(state.user.Nama_Lengkap)}!</h1>
              <p class="text-xs md:text-sm text-sky-100 mt-0.5">Kelola jadwal mengajar, absensi, cuti tahunan, dan mutasi gaji dalam satu portal.</p>
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            ${state.user.Role !== 'freelance' ? `
              <button onclick="window._miGo('absen-harian')" class="px-4 py-2.5 rounded-xl bg-white text-[#12134d] font-bold text-xs shadow hover:bg-sky-50 flex items-center gap-1.5">
                <i data-lucide="fingerprint" class="w-4 h-4 text-blue-600"></i> Absen Harian
              </button>` : ''}
            <button onclick="window._miGo('absen-mengajar')" class="px-4 py-2.5 rounded-xl bg-amber-400 text-[#12134d] font-bold text-xs shadow hover:bg-amber-300 flex items-center gap-1.5">
              <i data-lucide="clipboard-check" class="w-4 h-4"></i> Absen Mengajar
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="mi-card p-5">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-bold text-slate-500 uppercase">Jadwal Minggu Depan</span>
              <span class="p-2 rounded-lg bg-blue-50 text-blue-600"><i data-lucide="calendar-days" class="w-4 h-4"></i></span>
            </div>
            <div class="text-2xl font-extrabold text-slate-900">${nextSchedules.length} <span class="text-xs font-semibold text-slate-400">Sesi</span></div>
            <div class="text-xs text-slate-500 mt-1">Kode pekan: ${esc(nextWeek)}</div>
          </div>

          <div class="mi-card p-5">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-bold text-slate-500 uppercase">Sisa Cuti Tahunan</span>
              <span class="p-2 rounded-lg bg-sky-50 text-sky-600"><i data-lucide="calendar-off" class="w-4 h-4"></i></span>
            </div>
            <div class="text-2xl font-extrabold text-slate-900">${state.leaveBalance.sisa_cuti} <span class="text-xs font-semibold text-slate-400">/ ${state.leaveBalance.kuota_tahunan} Hari</span></div>
            <div class="text-xs text-slate-500 mt-1">Terpakai: ${state.leaveBalance.cuti_terpakai} • Pending: ${state.leaveBalance.cuti_pending}</div>
          </div>

          <div class="mi-card p-5">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-bold text-slate-500 uppercase">Sesi Mengajar Bulan Ini</span>
              <span class="p-2 rounded-lg bg-indigo-50 text-indigo-600"><i data-lucide="book-open-check" class="w-4 h-4"></i></span>
            </div>
            <div class="text-2xl font-extrabold text-slate-900">${myMonthSessions} <span class="text-xs font-semibold text-slate-400">Sesi</span></div>
            <div class="text-xs text-slate-500 mt-1">Total tercatat di sistem</div>
          </div>

          <div class="mi-card p-5">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-bold text-slate-500 uppercase">Cuti Menunggu Approval</span>
              <span class="p-2 rounded-lg bg-amber-50 text-amber-600"><i data-lucide="clock-alert" class="w-4 h-4"></i></span>
            </div>
            <div class="text-2xl font-extrabold text-slate-900">${pendingLeaves} <span class="text-xs font-semibold text-slate-400">Pengajuan</span></div>
            <div class="text-xs text-slate-500 mt-1">${state.user.Role === 'pimpinan_hr' ? 'Perlu tindakan HR' : 'Status pengajuan Anda'}</div>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div class="lg:col-span-2 mi-card p-5">
            <div class="flex items-center justify-between mb-4">
              <div>
                <h3 class="font-bold text-slate-900 text-sm">Jadwal Mengajar Minggu Depan (${esc(nextWeek)})</h3>
                <p class="text-xs text-slate-500">Daftar sesi mengajar terjadwal di Pusat, Hasmi & Baron</p>
              </div>
              <button onclick="window._miGo('jadwal')" class="text-xs font-bold text-blue-600 hover:underline">Lihat Semua →</button>
            </div>
            ${nextSchedules.length === 0
              ? `<div class="text-center py-10 text-slate-400 text-sm">Belum ada jadwal mengajar untuk minggu depan (${esc(nextWeek)}).</div>`
              : `<div class="space-y-2.5">
                  ${nextSchedules.slice(0, 6).map((s) => `
                    <div class="p-3.5 rounded-xl border border-slate-200/90 hover:border-blue-300 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="text-xs font-extrabold text-blue-700 bg-blue-100 px-2 py-0.5 rounded-md">${esc(s.Hari)}, ${esc(s.Tanggal)}</span>
                          <span class="text-xs font-bold text-slate-700">${esc(s.Jam_Mulai)} - ${esc(s.Jam_Selesai)}</span>
                          <span class="text-xs font-semibold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-md">${esc(s.Cabang)}</span>
                        </div>
                        <div class="text-sm font-bold text-slate-900 mt-1">${esc(s.Nama_Kelas)} — ${esc(s.Mapel)}</div>
                        <div class="text-xs text-slate-500">Pengajar: <b>${esc(s.Nama_Tutor)}</b> • ${esc(s.Tipe_Sesi)} ${s.Catatan ? `• ${esc(s.Catatan)}` : ''}</div>
                      </div>
                      <div class="flex items-center gap-2 shrink-0">
                        ${statusBadge(s.Status_Jadwal)}
                      </div>
                    </div>`).join('')}
                </div>`}
          </div>

          <div class="mi-card p-5">
            <div class="flex items-center justify-between mb-4">
              <h3 class="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                <i data-lucide="megaphone" class="w-4 h-4 text-blue-600"></i> Pengumuman Kantor
              </h3>
              ${canPostAnn ? `<button id="btn-new-announcement" class="text-xs font-bold text-blue-600 hover:underline">+ Buat</button>` : ''}
            </div>
            <div class="space-y-3">
              ${state.announcements.length === 0
                ? `<p class="text-xs text-slate-400 text-center py-6">Belum ada pengumuman.</p>`
                : state.announcements.map((a) => `
                  <div class="p-3.5 rounded-xl bg-blue-50/60 border border-blue-100">
                    <div class="text-xs font-extrabold text-[#12134d]">${esc(a.Judul_Aksi)}</div>
                    <p class="text-xs text-slate-600 mt-1 leading-relaxed">${esc(a.Deskripsi)}</p>
                    <div class="text-[10px] text-slate-400 mt-2">${esc(a.Timestamp)}</div>
                  </div>`).join('')}
            </div>
          </div>
        </div>
      </div>
    `;

    const btnAnn = document.getElementById('btn-new-announcement');
    if (btnAnn) btnAnn.addEventListener('click', openAnnouncementModal);
  }

  function openAnnouncementModal() {
    openModal(
      'Buat Pengumuman Kantor',
      `<form id="form-announcement" class="space-y-4">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Judul Pengumuman</label>
          <input name="Judul_Aksi" required class="mi-input" placeholder="Contoh: Batas Input Absen Bulan Desember" />
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Target Penerima</label>
          <select name="Target_Role" class="mi-select">
            <option value="all">Semua (Pimpinan, Staff & Freelance)</option>
            <option value="staff">Khusus Staff Tetap</option>
            <option value="freelance">Khusus Pengajar Freelance</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Isi Pengumuman</label>
          <textarea name="Deskripsi" required rows="4" class="mi-textarea" placeholder="Tulis pesan pengumuman..."></textarea>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="window._miCloseModal()" class="mi-btn-secondary">Batal</button>
          <button type="submit" class="mi-btn-primary">Publikasikan</button>
        </div>
      </form>`
    );

    document.getElementById('form-announcement').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        const fd = Object.fromEntries(new FormData(e.target));
        const res = await apiCall('create_announcement', fd);
        if (res.ok) {
          state.announcements.unshift(res.data);
          saveLocalCache();
          toast('Pengumuman berhasil dipublikasikan.');
          closeModal();
          renderCurrentTab();
        } else toast(res.error, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ==========================================================================
  // TAB 2: JADWAL MENGAJAR (FILTER 100% INSTAN DI BROWSER)
  // ==========================================================================

  function renderJadwalTab() {
    const canManage = hasRole(['pimpinan_hr'], ['pembuat_jadwal', 'admin']);
    const { kode_minggu: selectedWeek, cabang: selectedBranch, tutor_id: selectedTutor } = state.jadwalFilter;

    let filtered = state.cache.schedules.slice();
    if (selectedWeek) filtered = filtered.filter((s) => String(s.Kode_Minggu) === selectedWeek);
    if (selectedBranch) filtered = filtered.filter((s) => String(s.Cabang).toLowerCase() === selectedBranch.toLowerCase());
    if (selectedTutor) filtered = filtered.filter((s) => String(s.Tutor_ID) === selectedTutor);

    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="space-y-4 sm:space-y-5">
        <div class="mi-card p-4 space-y-3.5">
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
            <div class="min-w-0 sm:col-span-2 lg:col-span-5">
              <label class="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Pekan (Kode Minggu)</label>
              <div class="flex items-center gap-2">
                <input id="flt-week" type="week" value="${esc(selectedWeek)}" class="mi-input text-xs flex-1 min-w-0" />
                <button id="btn-week-all" class="mi-btn-secondary text-xs px-3 py-2 shrink-0" title="Tampilkan semua pekan">Semua</button>
              </div>
            </div>
            <div class="min-w-0 lg:col-span-3">
              <label class="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Cabang</label>
              <select id="flt-branch" class="mi-select text-xs w-full">
                <option value="">Semua Cabang</option>
                ${state.branches.map((b) => `<option value="${b}" ${selectedBranch === b ? 'selected' : ''}>${b}</option>`).join('')}
              </select>
            </div>
            ${state.user.Role !== 'freelance' ? `
              <div class="min-w-0 lg:col-span-4">
                <label class="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Pengajar / Tutor</label>
                <select id="flt-tutor" class="mi-select text-xs w-full">
                  <option value="">Semua Pengajar</option>
                  ${state.tutorsAndStaff.map((t) => `<option value="${t.User_ID}" ${selectedTutor === t.User_ID ? 'selected' : ''}>${esc(t.Nama_Lengkap)}</option>`).join('')}
                </select>
              </div>` : ``}
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div class="flex flex-wrap gap-2">
              <button id="btn-this-week" class="mi-btn-secondary text-xs py-1.5">Minggu Ini</button>
              <button id="btn-next-week" class="mi-btn-secondary text-xs py-1.5">Minggu Depan</button>
            </div>
            ${canManage ? `<button id="btn-add-schedule" class="mi-btn-primary text-xs py-2 w-full sm:w-auto"><i data-lucide="plus" class="w-4 h-4"></i> Buat Jadwal</button>` : ''}
          </div>
        </div>

        <!-- Mobile Card List (enak dilihat di HP tanpa geser-geser tabel) -->
        <div class="md:hidden space-y-3">
          ${filtered.length === 0
            ? `<div class="mi-card p-8 text-center text-slate-400 text-sm">Tidak ada jadwal mengajar untuk filter ini.</div>`
            : filtered.map((s) => `
              <div class="mi-card p-4 space-y-3">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="text-xs font-extrabold text-blue-700 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded-md">${esc(s.Hari)}, ${esc(s.Tanggal)}</span>
                      <span class="mi-badge bg-sky-50 text-sky-700">${esc(s.Cabang)}</span>
                    </div>
                    <div class="text-xs font-bold text-slate-700 mt-1.5 flex items-center gap-1">
                      <i data-lucide="clock" class="w-3.5 h-3.5 text-blue-600"></i> ${esc(s.Jam_Mulai)} - ${esc(s.Jam_Selesai)} WIB
                    </div>
                  </div>
                  ${statusBadge(s.Status_Jadwal)}
                </div>
                <div class="pt-2 border-t border-slate-100">
                  <div class="text-sm font-extrabold text-slate-900">${esc(s.Nama_Kelas)} — ${esc(s.Mapel)}</div>
                  <div class="text-xs text-slate-500 mt-0.5">Pengajar: <b class="text-slate-700">${esc(s.Nama_Tutor)}</b> • ${esc(s.Tipe_Sesi)}</div>
                  ${s.Catatan ? `<div class="text-xs text-slate-500 mt-1 italic">"${esc(s.Catatan)}"</div>` : ''}
                </div>
                <div class="flex items-center gap-2 pt-1">
                  <button class="mi-btn-primary text-xs py-2 flex-1" onclick="window._miAbsenFromSchedule('${esc(s.Jadwal_ID)}')">Isi Absen Mengajar</button>
                  ${canManage ? `
                    <button class="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-blue-50 hover:text-blue-600" onclick="window._miEditSchedule('${esc(s.Jadwal_ID)}')" title="Edit"><i data-lucide="pencil" class="w-4 h-4"></i></button>
                    <button class="p-2 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50" onclick="window._miDeleteSchedule('${esc(s.Jadwal_ID)}')" title="Hapus"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
                  ` : ''}
                </div>
              </div>`).join('')}
        </div>

        <!-- Desktop Table View -->
        <div class="hidden md:block mi-card overflow-hidden">
          <div class="mi-table-wrap border-0 rounded-none">
            <table class="mi-table">
              <thead>
                <tr>
                  <th>Hari & Tanggal</th>
                  <th>Jam</th>
                  <th>Cabang & Kelas</th>
                  <th>Mata Pelajaran</th>
                  <th>Pengajar</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.length === 0
                  ? `<tr><td colspan="7" class="text-center py-10 text-slate-400">Tidak ada jadwal mengajar untuk filter ini.</td></tr>`
                  : filtered.map((s) => `
                    <tr>
                      <td>
                        <div class="font-bold text-slate-900">${esc(s.Hari)}</div>
                        <div class="text-xs text-slate-500">${esc(s.Tanggal)}</div>
                      </td>
                      <td class="font-semibold text-blue-700 whitespace-nowrap">${esc(s.Jam_Mulai)} - ${esc(s.Jam_Selesai)}</td>
                      <td>
                        <span class="mi-badge bg-blue-50 text-blue-700 mb-0.5">${esc(s.Cabang)}</span>
                        <div class="font-bold text-slate-800">${esc(s.Nama_Kelas)}</div>
                      </td>
                      <td>
                        <div class="font-semibold text-slate-800">${esc(s.Mapel)}</div>
                        <div class="text-[11px] text-slate-500">${esc(s.Tipe_Sesi)} ${s.Catatan ? `• ${esc(s.Catatan)}` : ''}</div>
                      </td>
                      <td class="font-semibold text-slate-800">${esc(s.Nama_Tutor)}</td>
                      <td>${statusBadge(s.Status_Jadwal)}</td>
                      <td class="whitespace-nowrap">
                        <div class="flex items-center gap-1.5">
                          <button class="mi-btn-secondary text-xs py-1 px-2.5" onclick="window._miAbsenFromSchedule('${esc(s.Jadwal_ID)}')">Isi Absen</button>
                          ${canManage ? `
                            <button class="p-1.5 rounded-lg text-slate-500 hover:bg-blue-50 hover:text-blue-600" onclick="window._miEditSchedule('${esc(s.Jadwal_ID)}')" title="Edit"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
                            <button class="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600" onclick="window._miDeleteSchedule('${esc(s.Jadwal_ID)}')" title="Hapus"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                          ` : ''}
                        </div>
                      </td>
                    </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    const applyFilter = () => {
      state.jadwalFilter.kode_minggu = document.getElementById('flt-week').value;
      state.jadwalFilter.cabang = document.getElementById('flt-branch').value;
      if (document.getElementById('flt-tutor')) {
        state.jadwalFilter.tutor_id = document.getElementById('flt-tutor').value;
      }
      renderJadwalTab();
      lucide.createIcons();
    };

    document.getElementById('flt-week').addEventListener('change', applyFilter);
    document.getElementById('flt-branch').addEventListener('change', applyFilter);
    if (document.getElementById('flt-tutor')) document.getElementById('flt-tutor').addEventListener('change', applyFilter);
    document.getElementById('btn-week-all').addEventListener('click', () => {
      state.jadwalFilter.kode_minggu = '';
      renderJadwalTab();
      lucide.createIcons();
    });
    document.getElementById('btn-this-week').addEventListener('click', () => {
      state.jadwalFilter.kode_minggu = getCurrentWeekCode();
      renderJadwalTab();
      lucide.createIcons();
    });
    document.getElementById('btn-next-week').addEventListener('click', () => {
      state.jadwalFilter.kode_minggu = getNextWeekCode();
      renderJadwalTab();
      lucide.createIcons();
    });
    if (canManage) {
      document.getElementById('btn-add-schedule').addEventListener('click', () => openScheduleModal(null));
    }
  }

  function openScheduleModal(existing) {
    const isEdit = Boolean(existing);
    const defaultBranch = existing ? existing.Cabang : 'Pusat';

    openModal(
      isEdit ? 'Edit Jadwal Mengajar' : 'Buat Jadwal Mengajar Baru',
      `<form id="form-schedule" class="space-y-4">
        <input type="hidden" name="Jadwal_ID" value="${esc(existing ? existing.Jadwal_ID : '')}" />
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tanggal</label>
            <input type="date" name="Tanggal" required value="${esc(existing ? existing.Tanggal : todayIso())}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Jam Mulai</label>
            <input type="time" name="Jam_Mulai" required value="${esc(existing ? existing.Jam_Mulai : '15:30')}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Jam Selesai</label>
            <input type="time" name="Jam_Selesai" required value="${esc(existing ? existing.Jam_Selesai : '17:00')}" class="mi-input" />
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Cabang</label>
            <select name="Cabang" id="sched-cabang" class="mi-select">
              ${state.branches.map((b) => `<option value="${b}" ${defaultBranch === b ? 'selected' : ''}>${b}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Kelas / Siswa</label>
            <select name="Kelas_ID" id="sched-kelas" required class="mi-select"></select>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Mata Pelajaran</label>
            <select name="Mapel" required class="mi-select">
              ${state.mapel.map((m) => `<option value="${esc(m.Nama_Mapel)}" ${existing && existing.Mapel === m.Nama_Mapel ? 'selected' : ''}>${esc(m.Nama_Mapel)} (${esc(m.Kode_Mapel)})</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Pengajar / Tutor</label>
            <select name="Tutor_ID" id="sched-tutor" required class="mi-select">
              ${state.tutorsAndStaff.map((t) => `<option value="${t.User_ID}" ${existing && existing.Tutor_ID === t.User_ID ? 'selected' : ''}>${esc(t.Nama_Lengkap)} (${esc(t.Tipe_Karyawan)})</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tipe Sesi</label>
            <select name="Tipe_Sesi" class="mi-select">
              ${['Offline', 'Online', 'Hybrid'].map((t) => `<option value="${t}" ${existing && existing.Tipe_Sesi === t ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Status Jadwal</label>
            <select name="Status_Jadwal" class="mi-select">
              ${['Terjadwal', 'Selesai', 'Reschedule', 'Batal'].map((st) => `<option value="${st}" ${existing && existing.Status_Jadwal === st ? 'selected' : ''}>${st}</option>`).join('')}
            </select>
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Catatan (Opsional)</label>
          <input type="text" name="Catatan" value="${esc(existing ? existing.Catatan : '')}" class="mi-input" placeholder="Contoh: Drilling paket UTBK / persiapan UTS" />
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="window._miCloseModal()" class="mi-btn-secondary">Batal</button>
          <button type="submit" class="mi-btn-primary">Simpan Jadwal</button>
        </div>
      </form>`
    );

    const populateClasses = (branch) => {
      const sel = document.getElementById('sched-kelas');
      const filtered = state.classes.filter((c) => c.Cabang === branch);
      sel.innerHTML = filtered
        .map((c) => `<option value="${esc(c.Kelas_ID)}" ${existing && existing.Kelas_ID === c.Kelas_ID ? 'selected' : ''}>${esc(c.Nama_Kelas)} (${esc(c.Tipe_Kelas)})</option>`)
        .join('');
    };

    populateClasses(defaultBranch);
    document.getElementById('sched-cabang').addEventListener('change', (e) => populateClasses(e.target.value));

    document.getElementById('form-schedule').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        const fd = Object.fromEntries(new FormData(e.target));
        const kelasObj = state.classes.find((c) => c.Kelas_ID === fd.Kelas_ID);
        const tutorObj = state.tutorsAndStaff.find((t) => t.User_ID === fd.Tutor_ID);
        fd.Nama_Kelas = kelasObj ? kelasObj.Nama_Kelas : '';
        fd.Nama_Tutor = tutorObj ? tutorObj.Nama_Lengkap : '';

        const res = await apiCall('save_schedule', fd);
        if (res.ok) {
          const idx = state.cache.schedules.findIndex((x) => x.Jadwal_ID === res.data.Jadwal_ID);
          if (idx >= 0) state.cache.schedules[idx] = res.data;
          else state.cache.schedules.push(res.data);
          state.cache.schedules.sort((a, b) => String(a.Tanggal).localeCompare(String(b.Tanggal)) || String(a.Jam_Mulai).localeCompare(String(b.Jam_Mulai)));
          saveLocalCache();
          toast('Jadwal mengajar berhasil disimpan.');
          closeModal();
          renderCurrentTab();
        } else toast(res.error, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ==========================================================================
  // TAB 3: ABSEN HARIAN STAFF TETAP
  // ==========================================================================

  function renderAbsenHarianTab() {
    const today = todayIso();
    const myToday = state.cache.dailyAtt.find(
      (r) => String(r.User_ID) === String(state.user.User_ID) && String(r.Tanggal) === today
    );
    const canVerify = hasRole(['pimpinan_hr'], ['pelihat_absensi', 'admin']);

    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="space-y-6">
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div class="mi-card p-6 lg:col-span-2 flex flex-col justify-between gap-4">
            <div>
              <div class="text-xs font-bold text-blue-600 uppercase tracking-wider">Absensi Harian Kantor • ${today}</div>
              <h3 class="text-xl font-extrabold text-slate-900 mt-1">
                ${!myToday ? 'Anda belum absen masuk hari ini' : myToday.Jam_Pulang ? 'Absensi hari ini telah selesai' : `Sudah absen masuk pukul ${esc(myToday.Jam_Masuk)}`}
              </h3>
              <p class="text-xs text-slate-500 mt-1">Lokasi GPS dicatat otomatis jika izin lokasi browser diaktifkan.</p>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-600 mb-1">Cabang Kerja</label>
                <select id="daily-cabang" class="mi-select">
                  ${state.branches.map((b) => `<option value="${b}" ${state.user.Cabang_Utama === b ? 'selected' : ''}>${b}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-600 mb-1">Catatan (Opsional)</label>
                <input id="daily-catatan" type="text" class="mi-input" placeholder="Contoh: Piket pagi / WFO Pusat" />
              </div>
            </div>
            <div class="flex flex-wrap gap-3">
              <button id="btn-clock-in" ${myToday ? 'disabled' : ''} class="mi-btn-primary px-6 py-3">
                <i data-lucide="log-in" class="w-4 h-4"></i> Absen Masuk (Clock In)
              </button>
              <button id="btn-clock-out" ${!myToday || myToday.Jam_Pulang ? 'disabled' : ''} class="mi-btn-secondary px-6 py-3 border-blue-300">
                <i data-lucide="log-out" class="w-4 h-4"></i> Absen Pulang (Clock Out)
              </button>
            </div>
          </div>

          <div class="mi-kpi-gradient rounded-2xl p-6 text-white flex flex-col justify-center">
            <div class="text-xs font-bold uppercase tracking-wider text-sky-200">Status Hari Ini</div>
            <div class="mt-3 space-y-2 text-sm">
              <div class="flex justify-between border-b border-white/15 pb-2">
                <span class="text-sky-100">Jam Masuk</span>
                <span class="font-extrabold">${myToday ? esc(myToday.Jam_Masuk) : '--:--'}</span>
              </div>
              <div class="flex justify-between border-b border-white/15 pb-2">
                <span class="text-sky-100">Jam Pulang</span>
                <span class="font-extrabold">${myToday && myToday.Jam_Pulang ? esc(myToday.Jam_Pulang) : '--:--'}</span>
              </div>
              <div class="flex justify-between">
                <span class="text-sky-100">Durasi Kerja</span>
                <span class="font-extrabold">${myToday ? esc(myToday.Durasi_Jam) : 0} jam</span>
              </div>
            </div>
          </div>
        </div>

        <div class="mi-card overflow-hidden">
          <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h3 class="font-bold text-slate-900 text-sm">Riwayat Absen Harian Staff</h3>
            <span class="text-xs text-slate-500">${state.cache.dailyAtt.length} catatan</span>
          </div>
          <div class="mi-table-wrap border-0 rounded-none">
            <table class="mi-table">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Nama Staff</th>
                  <th>Cabang</th>
                  <th>Masuk / Pulang</th>
                  <th>Durasi</th>
                  <th>Status</th>
                  <th>Catatan</th>
                  ${canVerify ? '<th>Verifikasi</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${state.cache.dailyAtt.length === 0
                  ? `<tr><td colspan="${canVerify ? 8 : 7}" class="text-center py-8 text-slate-400">Belum ada data absen harian.</td></tr>`
                  : state.cache.dailyAtt.map((r) => `
                    <tr>
                      <td class="font-semibold whitespace-nowrap">${esc(r.Tanggal)}</td>
                      <td class="font-bold text-slate-900">${esc(r.Nama_Staff)}</td>
                      <td>${esc(r.Cabang)}</td>
                      <td class="whitespace-nowrap font-semibold text-blue-700">${esc(r.Jam_Masuk)} - ${esc(r.Jam_Pulang || '...')}</td>
                      <td>${esc(r.Durasi_Jam)} jam</td>
                      <td>${statusBadge(r.Status_Kehadiran)}</td>
                      <td class="text-xs text-slate-600">${esc(r.Catatan || '-')}</td>
                      ${canVerify ? `
                        <td>
                          ${r.Verified_By
                            ? `<span class="text-xs text-emerald-700 font-semibold">✓ Terverifikasi</span>`
                            : `<button onclick="window._miVerifyDaily('${esc(r.Absen_ID)}')" class="mi-btn-secondary text-xs py-1 px-2.5">Verifikasi</button>`}
                        </td>` : ''}
                    </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    const getGps = () =>
      new Promise((resolve) => {
        if (!navigator.geolocation) return resolve('');
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve(`${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}`),
          () => resolve(''),
          { timeout: 2500 }
        );
      });

    document.getElementById('btn-clock-in').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try {
        const gps = await getGps();
        const res = await apiCall('clock_in', {
          Cabang: document.getElementById('daily-cabang').value,
          Catatan: document.getElementById('daily-catatan').value,
          Lokasi_GPS: gps,
        });
        if (res.ok) {
          state.cache.dailyAtt.unshift(res.data);
          saveLocalCache();
          toast(res.message);
          renderCurrentTab();
        } else {
          toast(res.error, 'error');
          e.currentTarget.disabled = false;
        }
      } catch (err) {
        e.currentTarget.disabled = false;
      }
    });

    document.getElementById('btn-clock-out').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try {
        const res = await apiCall('clock_out', { Catatan: document.getElementById('daily-catatan').value });
        if (res.ok) {
          if (res.data) {
            const idx = state.cache.dailyAtt.findIndex((x) => x.Absen_ID === res.data.Absen_ID);
            if (idx >= 0) state.cache.dailyAtt[idx] = res.data;
          }
          saveLocalCache();
          toast(res.message);
          renderCurrentTab();
        } else {
          toast(res.error, 'error');
          e.currentTarget.disabled = false;
        }
      } catch (err) {
        e.currentTarget.disabled = false;
      }
    });
  }

  // ==========================================================================
  // TAB 4: ABSEN MENGAJAR + ABSEN SISWA
  // ==========================================================================

  function renderAbsenMengajarTab(prefillSchedule = null) {
    const canVerify = hasRole(['pimpinan_hr'], ['pelihat_absensi', 'admin']);

    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="space-y-5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 class="font-extrabold text-slate-900 text-base">Laporan Absen Mengajar & Kehadiran Siswa</h3>
            <p class="text-xs text-slate-500">Data kelas & daftar nama siswa otomatis ditarik dari master Pusat, Hasmi, dan Baron.</p>
          </div>
          <button id="btn-new-teach-att" class="mi-btn-primary">
            <i data-lucide="plus-circle" class="w-4 h-4"></i> Input Absen Mengajar
          </button>
        </div>

        <div class="mi-card overflow-hidden">
          <div class="mi-table-wrap border-0 rounded-none">
            <table class="mi-table">
              <thead>
                <tr>
                  <th>Tanggal & Jam</th>
                  <th>Cabang & Kelas</th>
                  <th>Pengajar</th>
                  <th>Mapel & Materi</th>
                  <th>Absen Siswa</th>
                  <th>Status</th>
                  ${canVerify ? '<th>Aksi</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${state.cache.teachAtt.length === 0
                  ? `<tr><td colspan="${canVerify ? 7 : 6}" class="text-center py-10 text-slate-400">Belum ada catatan absen mengajar.</td></tr>`
                  : state.cache.teachAtt.map((r) => `
                    <tr>
                      <td class="whitespace-nowrap">
                        <div class="font-bold text-slate-900">${esc(r.Tanggal)}</div>
                        <div class="text-xs text-slate-500">${esc(r.Jam_Mulai)} - ${esc(r.Jam_Selesai)}</div>
                      </td>
                      <td>
                        <span class="mi-badge bg-blue-50 text-blue-700 mb-0.5">${esc(r.Cabang)}</span>
                        <div class="font-bold text-slate-900">${esc(r.Nama_Kelas)}</div>
                      </td>
                      <td class="font-semibold">${esc(r.Nama_Tutor)}</td>
                      <td>
                        <div class="font-bold text-blue-800">${esc(r.Mapel)}</div>
                        <div class="text-xs text-slate-600 max-w-xs truncate" title="${esc(r.Materi_Diajarkan)}">${esc(r.Materi_Diajarkan || '-')}</div>
                      </td>
                      <td>
                        <div class="flex items-center gap-1.5 text-xs font-bold">
                          <span class="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">H: ${r.Jumlah_Siswa_Hadir || 0}</span>
                          <span class="text-amber-700 bg-amber-50 px-2 py-0.5 rounded">I: ${r.Jumlah_Siswa_Izin || 0}</span>
                          <span class="text-rose-700 bg-rose-50 px-2 py-0.5 rounded">A: ${r.Jumlah_Siswa_Alfa || 0}</span>
                        </div>
                        <button onclick="window._miViewStudentDetail('${esc(r.Absen_Ajar_ID)}')" class="text-[11px] text-blue-600 hover:underline mt-1">Lihat detail siswa</button>
                      </td>
                      <td>
                        <div class="space-y-1">
                          <div>${statusBadge(r.Status_Sesi)}</div>
                          <div>${statusBadge(r.Status_Verifikasi)}</div>
                        </div>
                      </td>
                      ${canVerify ? `
                        <td>
                          ${String(r.Status_Verifikasi).toLowerCase() === 'terverifikasi'
                            ? `<span class="text-xs text-emerald-700 font-semibold">✓ Verified</span>`
                            : `<button onclick="window._miVerifyTeach('${esc(r.Absen_Ajar_ID)}')" class="mi-btn-secondary text-xs py-1 px-2.5">Verifikasi</button>`}
                        </td>` : ''}
                    </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-new-teach-att').addEventListener('click', () => openTeachAttModal(null));
    if (prefillSchedule) openTeachAttModal(prefillSchedule);
  }

  function openTeachAttModal(schedule) {
    const initBranch = schedule ? schedule.Cabang : state.user.Cabang_Utama || 'Pusat';
    openModal(
      'Input Absen Mengajar & Absen Siswa',
      `<form id="form-teach-att" class="space-y-4">
        <input type="hidden" name="Jadwal_ID" value="${esc(schedule ? schedule.Jadwal_ID : '')}" />
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tanggal</label>
            <input type="date" name="Tanggal" required value="${esc(schedule ? schedule.Tanggal : todayIso())}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Jam Mulai</label>
            <input type="time" name="Jam_Mulai" required value="${esc(schedule ? schedule.Jam_Mulai : '15:30')}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Jam Selesai</label>
            <input type="time" name="Jam_Selesai" required value="${esc(schedule ? schedule.Jam_Selesai : '17:00')}" class="mi-input" />
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Cabang</label>
            <select name="Cabang" id="ta-cabang" class="mi-select">
              ${state.branches.map((b) => `<option value="${b}" ${initBranch === b ? 'selected' : ''}>${b}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Kelas / Kelompok Siswa</label>
            <select name="Kelas_ID" id="ta-kelas" required class="mi-select"></select>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Mata Pelajaran</label>
            <select name="Mapel" required class="mi-select">
              ${state.mapel.map((m) => `<option value="${esc(m.Nama_Mapel)}" ${schedule && schedule.Mapel === m.Nama_Mapel ? 'selected' : ''}>${esc(m.Nama_Mapel)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Status Sesi</label>
            <select name="Status_Sesi" class="mi-select">
              <option value="Selesai">Selesai (Mengajar Normal)</option>
              <option value="Tutor Sudah Datang">Tutor Sudah Datang (Siswa Izin)</option>
              <option value="Siswa Izin / Libur">Siswa Izin / Libur</option>
            </select>
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Materi yang Diajarkan</label>
          <textarea name="Materi_Diajarkan" required rows="2" class="mi-textarea" placeholder="Contoh: Drilling 15 soal SPLDV & pembahasan PR"></textarea>
        </div>
        <div class="bg-blue-50/60 border border-blue-100 rounded-xl p-4">
          <div class="flex items-center justify-between mb-2.5">
            <label class="text-xs font-extrabold text-[#12134d] uppercase">Checklist Kehadiran Siswa</label>
            <button type="button" id="btn-all-hadir" class="text-xs font-bold text-blue-600 hover:underline">Tandai Semua Hadir</button>
          </div>
          <div id="ta-student-list" class="space-y-2 max-h-52 overflow-y-auto pr-1"></div>
          <div class="mt-3 flex gap-2">
            <input type="text" id="ta-add-student-input" class="mi-input text-xs py-1.5" placeholder="Tambah nama siswa manual (jika belum ada di daftar)" />
            <button type="button" id="btn-add-student-row" class="mi-btn-secondary text-xs py-1.5 shrink-0">+ Tambah</button>
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="window._miCloseModal()" class="mi-btn-secondary">Batal</button>
          <button type="submit" class="mi-btn-primary">Simpan Absen Mengajar</button>
        </div>
      </form>`
    );

    let studentRows = [];

    const renderStudentChecklist = () => {
      const box = document.getElementById('ta-student-list');
      if (studentRows.length === 0) {
        box.innerHTML = `<div class="text-xs text-slate-500 italic py-2">Daftar siswa kelas ini belum dirinci. Gunakan kotak di bawah untuk menambah nama siswa yang hadir.</div>`;
        return;
      }
      box.innerHTML = studentRows
        .map(
          (st, idx) => `
          <div class="flex items-center justify-between gap-2 bg-white px-3 py-2 rounded-lg border border-slate-200">
            <span class="text-xs font-bold text-slate-800">${esc(st.nama)}</span>
            <select data-st-idx="${idx}" class="mi-select text-xs py-1 w-28">
              ${['Hadir', 'Izin', 'Sakit', 'Alfa'].map((opt) => `<option value="${opt}" ${st.status === opt ? 'selected' : ''}>${opt}</option>`).join('')}
            </select>
          </div>`
        )
        .join('');

      box.querySelectorAll('select[data-st-idx]').forEach((sel) => {
        sel.addEventListener('change', (e) => {
          studentRows[Number(e.target.dataset.stIdx)].status = e.target.value;
        });
      });
    };

    const loadStudentsForClass = (kelasId) => {
      const k = state.classes.find((c) => c.Kelas_ID === kelasId);
      const raw = k ? String(k.Daftar_Siswa || '') : '';
      studentRows = !raw || raw.includes('Belum dirinci')
        ? []
        : raw.split(',').map((s) => s.trim()).filter(Boolean).map((nama) => ({ nama, status: 'Hadir' }));
      renderStudentChecklist();
    };

    const populateTaClasses = (branch) => {
      const sel = document.getElementById('ta-kelas');
      const filtered = state.classes.filter((c) => c.Cabang === branch);
      sel.innerHTML = filtered
        .map((c) => `<option value="${esc(c.Kelas_ID)}" ${schedule && schedule.Kelas_ID === c.Kelas_ID ? 'selected' : ''}>${esc(c.Nama_Kelas)} (${esc(c.Tipe_Kelas)})</option>`)
        .join('');
      if (sel.value) loadStudentsForClass(sel.value);
    };

    populateTaClasses(initBranch);
    document.getElementById('ta-cabang').addEventListener('change', (e) => populateTaClasses(e.target.value));
    document.getElementById('ta-kelas').addEventListener('change', (e) => loadStudentsForClass(e.target.value));
    document.getElementById('btn-all-hadir').addEventListener('click', () => {
      studentRows.forEach((s) => (s.status = 'Hadir'));
      renderStudentChecklist();
    });
    document.getElementById('btn-add-student-row').addEventListener('click', () => {
      const inp = document.getElementById('ta-add-student-input');
      const name = inp.value.trim();
      if (!name) return;
      studentRows.push({ nama: name, status: 'Hadir' });
      inp.value = '';
      renderStudentChecklist();
    });

    document.getElementById('form-teach-att').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        const fd = Object.fromEntries(new FormData(e.target));
        const kelasObj = state.classes.find((c) => c.Kelas_ID === fd.Kelas_ID);
        fd.Nama_Kelas = kelasObj ? kelasObj.Nama_Kelas : '';
        fd.Detail_Absen_Siswa = studentRows;

        const res = await apiCall('submit_teaching_attendance', fd);
        if (res.ok) {
          state.cache.teachAtt.unshift(res.data);
          if (res.data.Jadwal_ID) {
            const j = state.cache.schedules.find((x) => x.Jadwal_ID === res.data.Jadwal_ID);
            if (j) j.Status_Jadwal = res.data.Status_Sesi;
          }
          saveLocalCache();
          toast(res.message);
          closeModal();
          renderCurrentTab();
        } else toast(res.error, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ==========================================================================
  // TAB 5: CUTI & SISA CUTI TAHUNAN
  // ==========================================================================

  function renderCutiTab() {
    const isHR = state.user.Role === 'pimpinan_hr';

    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="space-y-6">
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div class="mi-kpi-gradient rounded-2xl p-5 text-white">
            <div class="text-xs font-bold uppercase text-sky-200">Sisa Cuti ${state.leaveBalance.tahun}</div>
            <div class="text-3xl font-extrabold mt-1">${state.leaveBalance.sisa_cuti} <span class="text-sm font-semibold">Hari</span></div>
          </div>
          <div class="mi-card p-5">
            <div class="text-xs font-bold uppercase text-slate-500">Kuota Tahunan</div>
            <div class="text-2xl font-extrabold text-slate-900 mt-1">${state.leaveBalance.kuota_tahunan} Hari</div>
          </div>
          <div class="mi-card p-5">
            <div class="text-xs font-bold uppercase text-slate-500">Sudah Terpakai</div>
            <div class="text-2xl font-extrabold text-blue-700 mt-1">${state.leaveBalance.cuti_terpakai} Hari</div>
          </div>
          <div class="mi-card p-5">
            <div class="text-xs font-bold uppercase text-slate-500">Menunggu Approval</div>
            <div class="text-2xl font-extrabold text-amber-600 mt-1">${state.leaveBalance.cuti_pending} Hari</div>
          </div>
        </div>

        <div class="flex justify-between items-center">
          <h3 class="font-bold text-slate-900 text-base">${isHR ? 'Daftar Semua Pengajuan Cuti & Izin' : 'Riwayat Pengajuan Cuti Saya'}</h3>
          <button id="btn-submit-cuti" class="mi-btn-primary">
            <i data-lucide="calendar-plus" class="w-4 h-4"></i> Ajukan Cuti / Izin
          </button>
        </div>

        <div class="mi-card overflow-hidden">
          <div class="mi-table-wrap border-0 rounded-none">
            <table class="mi-table">
              <thead>
                <tr>
                  <th>Karyawan</th>
                  <th>Jenis</th>
                  <th>Tanggal</th>
                  <th>Durasi</th>
                  <th>Alasan</th>
                  <th>Status</th>
                  <th>Catatan HR</th>
                  ${isHR ? '<th>Approval</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${state.cache.leaves.length === 0
                  ? `<tr><td colspan="${isHR ? 8 : 7}" class="text-center py-8 text-slate-400">Belum ada pengajuan cuti.</td></tr>`
                  : state.cache.leaves.map((l) => `
                    <tr>
                      <td class="font-bold text-slate-900">${esc(l.Nama_Karyawan)}</td>
                      <td>${esc(l.Jenis_Cuti)}</td>
                      <td class="whitespace-nowrap text-xs font-semibold">${esc(l.Tanggal_Mulai)} s.d. ${esc(l.Tanggal_Selesai)}</td>
                      <td class="font-bold text-blue-700">${esc(l.Jumlah_Hari)} hari</td>
                      <td class="text-xs text-slate-600 max-w-xs">${esc(l.Alasan)}</td>
                      <td>${statusBadge(l.Status)}</td>
                      <td class="text-xs text-slate-500">${esc(l.Catatan_HR || '-')}</td>
                      ${isHR ? `
                        <td class="whitespace-nowrap">
                          ${String(l.Status).toLowerCase() === 'menunggu' ? `
                            <div class="flex gap-1.5">
                              <button onclick="window._miApproveCuti('${esc(l.Cuti_ID)}', 'Disetujui')" class="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">Setujui</button>
                              <button onclick="window._miApproveCuti('${esc(l.Cuti_ID)}', 'Ditolak')" class="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700">Tolak</button>
                            </div>` : `<span class="text-xs text-slate-400">Selesai</span>`}
                        </td>` : ''}
                    </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-submit-cuti').addEventListener('click', openCutiModal);
  }

  function openCutiModal() {
    openModal(
      'Ajukan Cuti / Izin',
      `<form id="form-cuti" class="space-y-4">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Jenis Cuti / Izin</label>
          <select name="Jenis_Cuti" class="mi-select">
            <option value="Cuti Tahunan">Cuti Tahunan (Sisa: ${state.leaveBalance.sisa_cuti} hari)</option>
            <option value="Sakit">Sakit</option>
            <option value="Izin Khusus">Izin Khusus / Tukar Jadwal</option>
          </select>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tanggal Mulai</label>
            <input type="date" name="Tanggal_Mulai" required value="${todayIso()}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tanggal Selesai</label>
            <input type="date" name="Tanggal_Selesai" required value="${todayIso()}" class="mi-input" />
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Alasan Pengajuan</label>
          <textarea name="Alasan" required rows="3" class="mi-textarea" placeholder="Jelaskan keperluan cuti atau izin..."></textarea>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="window._miCloseModal()" class="mi-btn-secondary">Batal</button>
          <button type="submit" class="mi-btn-primary">Kirim Pengajuan</button>
        </div>
      </form>`
    );

    document.getElementById('form-cuti').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        const fd = Object.fromEntries(new FormData(e.target));
        const res = await apiCall('submit_leave_request', fd);
        if (res.ok) {
          state.cache.leaves.unshift(res.data);
          if (res.leave_balance) state.leaveBalance = res.leave_balance;
          saveLocalCache();
          toast(res.message);
          closeModal();
          renderCurrentTab();
        } else toast(res.error, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ==========================================================================
  // TAB 6: MUTASI GAJI / PAYROLL
  // ==========================================================================

  function renderPayrollTab() {
    const isHR = state.user.Role === 'pimpinan_hr';

    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="space-y-5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 class="font-extrabold text-slate-900 text-base">${isHR ? 'Mutasi Gaji & Honor Mengajar (Semua)' : 'Mutasi Gaji & Slip Honor Saya'}</h3>
            <p class="text-xs text-slate-500">Rekap gaji pokok staff tetap dan honor sesi mengajar terverifikasi.</p>
          </div>
          ${isHR ? `<button id="btn-gen-payroll" class="mi-btn-primary"><i data-lucide="calculator" class="w-4 h-4"></i> Generate Payroll Bulanan</button>` : ''}
        </div>

        <div class="mi-card overflow-hidden">
          <div class="mi-table-wrap border-0 rounded-none">
            <table class="mi-table">
              <thead>
                <tr>
                  <th>Periode</th>
                  <th>Nama</th>
                  <th>Gaji Pokok</th>
                  <th>Honor Mengajar</th>
                  <th>Bonus / Potongan</th>
                  <th>Total Diterima</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${state.cache.payroll.length === 0
                  ? `<tr><td colspan="8" class="text-center py-10 text-slate-400">Belum ada data mutasi gaji.</td></tr>`
                  : state.cache.payroll.map((p) => `
                    <tr>
                      <td class="font-bold text-blue-700">${esc(p.Periode_Bulan)}</td>
                      <td>
                        <div class="font-bold text-slate-900">${esc(p.Nama_Karyawan)}</div>
                        <div class="text-[11px] text-slate-500">${esc(p.Tipe_Karyawan)}</div>
                      </td>
                      <td>${formatRp(p.Gaji_Pokok)}</td>
                      <td>
                        <div class="font-semibold">${formatRp(p.Total_Honor_Mengajar)}</div>
                        <div class="text-[11px] text-slate-500">${p.Jumlah_Sesi_Mengajar || 0} sesi</div>
                      </td>
                      <td class="text-xs">
                        <div class="text-emerald-700">+${formatRp(p.Tunjangan_Bonus)}</div>
                        <div class="text-rose-600">-${formatRp(p.Potongan)}</div>
                      </td>
                      <td class="font-extrabold text-slate-900">${formatRp(p.Total_Diterima)}</td>
                      <td>
                        ${statusBadge(p.Status_Bayar)}
                        ${p.Tanggal_Transfer ? `<div class="text-[10px] text-slate-400 mt-0.5">${esc(p.Tanggal_Transfer)}</div>` : ''}
                      </td>
                      <td class="whitespace-nowrap">
                        <div class="flex gap-1.5">
                          <button onclick="window._miPrintSlip('${esc(p.Mutasi_ID)}')" class="mi-btn-secondary text-xs py-1 px-2.5">Slip</button>
                          ${isHR && String(p.Status_Bayar).toLowerCase() !== 'dibayar'
                            ? `<button onclick="window._miMarkPaid('${esc(p.Mutasi_ID)}')" class="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">Bayar</button>`
                            : ''}
                        </div>
                      </td>
                    </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    if (isHR) document.getElementById('btn-gen-payroll').addEventListener('click', openGenPayrollModal);
  }

  function openGenPayrollModal() {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 25);
    const startDefault = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}-25`;
    const endDefault = `${ym}-24`;

    openModal(
      'Generate Draft Payroll Bulanan',
      `<form id="form-gen-payroll" class="space-y-4">
        <p class="text-xs text-slate-600 bg-blue-50 border border-blue-100 rounded-xl p-3">
          Sistem akan otomatis menghitung <b>Gaji Pokok</b> karyawan tetap dan total <b>Honor Mengajar</b> dari seluruh sesi berstatus <b>Terverifikasi</b> pada rentang tanggal cut-off.
        </p>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Periode Bulan (YYYY-MM)</label>
          <input type="month" name="Periode_Bulan" required value="${ym}" class="mi-input" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Mulai Cut-off</label>
            <input type="date" name="Start_Date" required value="${startDefault}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Akhir Cut-off</label>
            <input type="date" name="End_Date" required value="${endDefault}" class="mi-input" />
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="window._miCloseModal()" class="mi-btn-secondary">Batal</button>
          <button type="submit" class="mi-btn-primary">Generate Sekarang</button>
        </div>
      </form>`
    );

    document.getElementById('form-gen-payroll').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        const fd = Object.fromEntries(new FormData(e.target));
        const res = await apiCall('generate_monthly_payroll', fd);
        if (res.ok) {
          if (Array.isArray(res.payroll)) state.cache.payroll = res.payroll;
          saveLocalCache();
          toast(res.message);
          closeModal();
          renderCurrentTab();
        } else toast(res.error, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ==========================================================================
  // TAB 7: CRM PROSPEK
  // ==========================================================================

  function renderCrmTab() {
    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="space-y-5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 class="font-extrabold text-slate-900 text-base">CRM Prospek & Pendaftaran Siswa</h3>
            <p class="text-xs text-slate-500">Pantau prospek calon siswa, jadwal follow-up, dan konversi pendaftaran.</p>
          </div>
          <button id="btn-add-crm" class="mi-btn-primary"><i data-lucide="user-plus" class="w-4 h-4"></i> Tambah Prospek</button>
        </div>

        <div class="mi-card overflow-hidden">
          <div class="mi-table-wrap border-0 rounded-none">
            <table class="mi-table">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Siswa & Orang Tua</th>
                  <th>WhatsApp</th>
                  <th>Cabang & Program</th>
                  <th>Status</th>
                  <th>Follow-Up</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${state.cache.crm.length === 0
                  ? `<tr><td colspan="7" class="text-center py-8 text-slate-400">Belum ada data prospek CRM.</td></tr>`
                  : state.cache.crm.map((c) => {
                      const waClean = String(c.No_WA || '').replace(/[^0-9]/g, '').replace(/^0/, '62');
                      return `
                        <tr>
                          <td class="text-xs whitespace-nowrap">${esc(c.Tanggal_Masuk)}</td>
                          <td>
                            <div class="font-bold text-slate-900">${esc(c.Nama_Siswa)} <span class="text-xs font-normal text-slate-500">(${esc(c.Jenjang_Kelas)})</span></div>
                            <div class="text-xs text-slate-500">Ortu: ${esc(c.Nama_Ortu)}</div>
                          </td>
                          <td>${waClean ? `<a href="https://wa.me/${waClean}" target="_blank" class="text-xs font-bold text-emerald-700 hover:underline">${esc(c.No_WA)}</a>` : '-'}</td>
                          <td>
                            <span class="mi-badge bg-blue-50 text-blue-700">${esc(c.Cabang_Minat)}</span>
                            <div class="text-xs font-semibold text-slate-700 mt-0.5">${esc(c.Program_Minat)}</div>
                          </td>
                          <td>${statusBadge(c.Status_Pipeline)}</td>
                          <td class="text-xs">${esc(c.Tanggal_FollowUp || '-')}</td>
                          <td class="whitespace-nowrap">
                            <button onclick="window._miEditCrm('${esc(c.CRM_ID)}')" class="mi-btn-secondary text-xs py-1 px-2.5">Edit</button>
                          </td>
                        </tr>`;
                    }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-add-crm').addEventListener('click', () => openCrmModal(null));
  }

  function openCrmModal(existing) {
    openModal(
      existing ? 'Edit Prospek CRM' : 'Tambah Prospek Siswa Baru',
      `<form id="form-crm" class="space-y-4">
        <input type="hidden" name="CRM_ID" value="${esc(existing ? existing.CRM_ID : '')}" />
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Nama Calon Siswa</label>
            <input name="Nama_Siswa" required value="${esc(existing ? existing.Nama_Siswa : '')}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Nama Orang Tua</label>
            <input name="Nama_Ortu" value="${esc(existing ? existing.Nama_Ortu : '')}" class="mi-input" />
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">No. WhatsApp</label>
            <input name="No_WA" required value="${esc(existing ? existing.No_WA : '')}" class="mi-input" placeholder="0812..." />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Cabang Minat</label>
            <select name="Cabang_Minat" class="mi-select">
              ${state.branches.map((b) => `<option value="${b}" ${existing && existing.Cabang_Minat === b ? 'selected' : ''}>${b}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Jenjang Kelas</label>
            <input name="Jenjang_Kelas" value="${esc(existing ? existing.Jenjang_Kelas : '')}" class="mi-input" placeholder="Contoh: 12 SMA" />
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Program Minat</label>
            <input name="Program_Minat" value="${esc(existing ? existing.Program_Minat : '')}" class="mi-input" placeholder="UTBK / Privat MTK" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Status Pipeline</label>
            <select name="Status_Pipeline" class="mi-select">
              ${['Baru', 'Follow Up', 'Trial', 'Closing', 'Batal'].map((st) => `<option value="${st}" ${existing && existing.Status_Pipeline === st ? 'selected' : ''}>${st}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tanggal Follow-Up</label>
            <input type="date" name="Tanggal_FollowUp" value="${esc(existing ? existing.Tanggal_FollowUp : todayIso())}" class="mi-input" />
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Catatan</label>
          <textarea name="Catatan" rows="2" class="mi-textarea">${esc(existing ? existing.Catatan : '')}</textarea>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="window._miCloseModal()" class="mi-btn-secondary">Batal</button>
          <button type="submit" class="mi-btn-primary">Simpan Prospek</button>
        </div>
      </form>`
    );

    document.getElementById('form-crm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        const fd = Object.fromEntries(new FormData(e.target));
        const res = await apiCall('save_crm_lead', fd);
        if (res.ok) {
          const idx = state.cache.crm.findIndex((x) => x.CRM_ID === res.data.CRM_ID);
          if (idx >= 0) state.cache.crm[idx] = res.data;
          else state.cache.crm.unshift(res.data);
          saveLocalCache();
          toast(res.message);
          closeModal();
          renderCurrentTab();
        } else toast(res.error, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ==========================================================================
  // TAB 8: MASTER KELAS, SISWA & MAPEL
  // ==========================================================================

  function renderMasterTab() {
    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="space-y-6">
        <div class="mi-card overflow-hidden">
          <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h3 class="font-bold text-slate-900 text-sm">Master Kelas & Daftar Siswa (${state.classes.length} Kelas)</h3>
              <p class="text-xs text-slate-500">Sumber awal: PUSAT.xlsx, HASMI.xlsx, dan BARON.xlsx</p>
            </div>
            <button id="btn-add-class" class="mi-btn-primary text-xs">+ Tambah Kelas</button>
          </div>
          <div class="mi-table-wrap border-0 rounded-none">
            <table class="mi-table">
              <thead>
                <tr>
                  <th>Cabang</th>
                  <th>Nama Kelas</th>
                  <th>Tipe</th>
                  <th>Daftar Siswa</th>
                  <th>Jml</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${state.classes.map((c) => `
                  <tr>
                    <td><span class="mi-badge bg-blue-50 text-blue-700">${esc(c.Cabang)}</span></td>
                    <td class="font-bold text-slate-900">${esc(c.Nama_Kelas)}</td>
                    <td class="text-xs">${esc(c.Tipe_Kelas)}</td>
                    <td class="text-xs text-slate-600 max-w-md">${esc(c.Daftar_Siswa)}</td>
                    <td class="font-bold">${c.Jumlah_Siswa || 0}</td>
                    <td><button onclick="window._miEditClass('${esc(c.Kelas_ID)}')" class="mi-btn-secondary text-xs py-1 px-2.5">Edit</button></td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-add-class').addEventListener('click', () => openClassModal(null));
  }

  function openClassModal(existing) {
    openModal(
      existing ? 'Edit Master Kelas & Siswa' : 'Tambah Kelas Baru',
      `<form id="form-class" class="space-y-4">
        <input type="hidden" name="Kelas_ID" value="${esc(existing ? existing.Kelas_ID : '')}" />
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Cabang</label>
            <select name="Cabang" class="mi-select">
              ${state.branches.map((b) => `<option value="${b}" ${existing && existing.Cabang === b ? 'selected' : ''}>${b}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Nama Kelas</label>
            <input name="Nama_Kelas" required value="${esc(existing ? existing.Nama_Kelas : '')}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tipe Kelas</label>
            <select name="Tipe_Kelas" class="mi-select">
              ${['Reguler', 'Privat', 'Semi-Privat', 'Boarding'].map((t) => `<option value="${t}" ${existing && existing.Tipe_Kelas === t ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Jenjang</label>
          <input name="Jenjang" value="${esc(existing ? existing.Jenjang : '')}" class="mi-input" placeholder="Contoh: 12 SMA" />
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Daftar Nama Siswa (pisahkan dengan koma)</label>
          <textarea name="Daftar_Siswa" rows="3" class="mi-textarea" placeholder="Naila, Roro, Asyifa, ...">${esc(existing ? existing.Daftar_Siswa : '')}</textarea>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="window._miCloseModal()" class="mi-btn-secondary">Batal</button>
          <button type="submit" class="mi-btn-primary">Simpan Kelas</button>
        </div>
      </form>`
    );

    document.getElementById('form-class').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        const fd = Object.fromEntries(new FormData(e.target));
        const res = await apiCall('save_master_class', fd);
        if (res.ok) {
          const idx = state.classes.findIndex((x) => x.Kelas_ID === res.data.Kelas_ID);
          if (idx >= 0) state.classes[idx] = res.data;
          else state.classes.push(res.data);
          saveLocalCache();
          toast(res.message);
          closeModal();
          renderCurrentTab();
        } else toast(res.error, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ==========================================================================
  // TAB 9: KELOLA AKUN & HR (PIMPINAN/HR)
  // ==========================================================================

  function renderUsersTab() {
    const main = document.getElementById('main-content');
    main.innerHTML = `
      <div class="space-y-5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 class="font-extrabold text-slate-900 text-base">Manajemen Akun, Role & Kuota Cuti (${state.cache.users.length} Akun)</h3>
            <p class="text-xs text-slate-500">Atur role Pimpinan/HR, Staff Tetap (Admin, Pembuat Jadwal, Pelihat Absensi, CRM), dan Pengajar Freelance.</p>
          </div>
          <button id="btn-add-user" class="mi-btn-primary"><i data-lucide="user-plus" class="w-4 h-4"></i> Tambah Akun</button>
        </div>

        <div class="mi-card overflow-hidden">
          <div class="mi-table-wrap border-0 rounded-none">
            <table class="mi-table">
              <thead>
                <tr>
                  <th>Nama & Username</th>
                  <th>Role / Sub-Role</th>
                  <th>Cabang</th>
                  <th>Sisa Cuti</th>
                  <th>Gaji / Tarif Sesi</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${state.cache.users.map((u) => `
                  <tr>
                    <td>
                      <div class="font-bold text-slate-900">${esc(u.Nama_Lengkap)}</div>
                      <div class="text-xs text-slate-500">@${esc(u.Username)}</div>
                    </td>
                    <td><div class="font-semibold text-blue-800 text-xs">${esc(formatRoleLabel(u))}</div></td>
                    <td>${esc(u.Cabang_Utama)}</td>
                    <td class="font-bold text-slate-800">${u.Sisa_Cuti} / ${u.Kuota_Cuti_Tahunan}</td>
                    <td class="text-xs">
                      <div>Pokok: <b>${formatRp(u.Gaji_Pokok)}</b></div>
                      <div>Sesi: <b>${formatRp(u.Tarif_Per_Sesi)}</b></div>
                    </td>
                    <td>${statusBadge(u.Status)}</td>
                    <td><button onclick="window._miEditUser('${esc(u.User_ID)}')" class="mi-btn-secondary text-xs py-1 px-2.5">Edit</button></td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-add-user').addEventListener('click', () => openUserModal(null));
  }

  function openUserModal(existing) {
    openModal(
      existing ? 'Edit Akun Karyawan / Pengajar' : 'Tambah Akun Baru',
      `<form id="form-user" class="space-y-4">
        <input type="hidden" name="User_ID" value="${esc(existing ? existing.User_ID : '')}" />
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Nama Lengkap</label>
            <input name="Nama_Lengkap" required value="${esc(existing ? existing.Nama_Lengkap : '')}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Username Login</label>
            <input name="Username" required value="${esc(existing ? existing.Username : '')}" class="mi-input" />
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Role Utama</label>
            <select name="Role" class="mi-select">
              <option value="pimpinan_hr" ${existing && existing.Role === 'pimpinan_hr' ? 'selected' : ''}>Pimpinan / HR</option>
              <option value="staff" ${existing && existing.Role === 'staff' ? 'selected' : ''}>Staff / Karyawan Tetap</option>
              <option value="freelance" ${!existing || existing.Role === 'freelance' ? 'selected' : ''}>Freelance Pengajar</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Sub-Role Staff (pisahkan koma)</label>
            <input name="Sub_Role" value="${esc(existing ? existing.Sub_Role : '')}" class="mi-input" placeholder="admin,pembuat_jadwal,crm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Cabang Utama</label>
            <select name="Cabang_Utama" class="mi-select">
              ${state.branches.map((b) => `<option value="${b}" ${existing && existing.Cabang_Utama === b ? 'selected' : ''}>${b}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Kuota Cuti / Tahun</label>
            <input type="number" name="Kuota_Cuti_Tahunan" value="${existing ? existing.Kuota_Cuti_Tahunan : 0}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Gaji Pokok (Rp)</label>
            <input type="number" name="Gaji_Pokok" value="${existing ? existing.Gaji_Pokok : 0}" class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Tarif / Sesi (Rp)</label>
            <input type="number" name="Tarif_Per_Sesi" value="${existing ? existing.Tarif_Per_Sesi : 75000}" class="mi-input" />
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">${existing ? 'Reset Password (kosongkan jika tetap)' : 'Password Awal'}</label>
            <input type="password" name="Password" class="mi-input" placeholder="${existing ? '••••••••' : 'Default: master123'}" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Status Akun</label>
            <select name="Status" class="mi-select">
              <option value="Aktif" ${!existing || existing.Status === 'Aktif' ? 'selected' : ''}>Aktif</option>
              <option value="Nonaktif" ${existing && existing.Status === 'Nonaktif' ? 'selected' : ''}>Nonaktif</option>
            </select>
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="window._miCloseModal()" class="mi-btn-secondary">Batal</button>
          <button type="submit" class="mi-btn-primary">Simpan Akun</button>
        </div>
      </form>`
    );

    document.getElementById('form-user').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        const fd = Object.fromEntries(new FormData(e.target));
        fd.Tipe_Karyawan = fd.Role === 'freelance' ? 'Freelance' : 'Tetap';
        const res = await apiCall('save_user', fd);
        if (res.ok) {
          if (res.data) {
            const idx = state.cache.users.findIndex((x) => x.User_ID === res.data.User_ID);
            if (idx >= 0) state.cache.users[idx] = res.data;
            else state.cache.users.push(res.data);
          }
          saveLocalCache();
          toast(res.message);
          closeModal();
          renderCurrentTab();
        } else toast(res.error, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ==========================================================================
  // GLOBAL ACTION CALLBACKS (OPTIMISTIC / LOCAL CACHE UPDATE)
  // ==========================================================================

  window._miGo = (tabId) => switchTab(tabId);
  window._miCloseModal = closeModal;

  window._miEditSchedule = (id) => {
    const s = state.cache.schedules.find((x) => x.Jadwal_ID === id);
    if (s) openScheduleModal(s);
  };

  window._miDeleteSchedule = async (id) => {
    if (!confirm('Hapus jadwal mengajar ini?')) return;
    const res = await apiCall('delete_schedule', { Jadwal_ID: id });
    if (res.ok) {
      state.cache.schedules = state.cache.schedules.filter((x) => x.Jadwal_ID !== id);
      saveLocalCache();
      toast(res.message);
      renderCurrentTab();
    } else toast(res.error, 'error');
  };

  window._miAbsenFromSchedule = (id) => {
    const s = state.cache.schedules.find((x) => x.Jadwal_ID === id);
    state.activeTab = 'absen-mengajar';
    renderSidebar();
    renderCurrentTab(s || null);
  };

  window._miVerifyDaily = async (id) => {
    const res = await apiCall('verify_daily_attendance', { Absen_ID: id, Status_Kehadiran: 'Hadir' });
    if (res.ok) {
      const row = state.cache.dailyAtt.find((x) => x.Absen_ID === id);
      if (row) row.Verified_By = res.verified_by || state.user.User_ID;
      saveLocalCache();
      toast(res.message);
      renderCurrentTab();
    } else toast(res.error, 'error');
  };

  window._miVerifyTeach = async (id) => {
    const res = await apiCall('verify_teaching_attendance', { Absen_Ajar_ID: id, Status_Verifikasi: 'Terverifikasi' });
    if (res.ok) {
      const row = state.cache.teachAtt.find((x) => x.Absen_Ajar_ID === id);
      if (row) {
        row.Status_Verifikasi = 'Terverifikasi';
        row.Verified_By = res.verified_by || state.user.User_ID;
      }
      saveLocalCache();
      toast(res.message);
      renderCurrentTab();
    } else toast(res.error, 'error');
  };

  window._miViewStudentDetail = (id) => {
    const r = state.cache.teachAtt.find((x) => x.Absen_Ajar_ID === id);
    if (!r) return;
    let list = [];
    try {
      list = JSON.parse(r.Detail_Absen_Siswa_JSON || '[]');
    } catch (e) {}
    openModal(
      `Detail Absen Siswa — ${r.Nama_Kelas} (${r.Tanggal})`,
      `<div class="space-y-3">
        <div class="text-xs text-slate-600">
          <b>Mapel:</b> ${esc(r.Mapel)} • <b>Pengajar:</b> ${esc(r.Nama_Tutor)}<br/>
          <b>Materi:</b> ${esc(r.Materi_Diajarkan || '-')}
        </div>
        <div class="space-y-1.5">
          ${list.length === 0
            ? `<p class="text-xs text-slate-400">Tidak ada rincian nama siswa.</p>`
            : list.map((s) => `
              <div class="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                <span class="font-bold text-slate-800">${esc(s.nama)}</span>
                ${statusBadge(s.status)}
              </div>`).join('')}
        </div>
      </div>`
    );
  };

  window._miApproveCuti = async (cutiId, status) => {
    const note = prompt(`Catatan HR untuk keputusan "${status}" (opsional):`, '') || '';
    const res = await apiCall('approve_leave_request', { Cuti_ID: cutiId, Status: status, Catatan_HR: note });
    if (res.ok) {
      const row = state.cache.leaves.find((x) => x.Cuti_ID === cutiId);
      if (row) {
        row.Status = status;
        row.Catatan_HR = note;
        row.Approved_By = state.user.User_ID;
      }
      if (res.leave_balance) state.leaveBalance = res.leave_balance;
      saveLocalCache();
      toast(res.message);
      renderCurrentTab();
    } else toast(res.error, 'error');
  };

  window._miMarkPaid = async (mutasiId) => {
    if (!confirm('Tandai mutasi gaji ini sudah ditransfer / dibayar?')) return;
    const tgl = todayIso();
    const res = await apiCall('mark_payroll_paid', { Mutasi_ID: mutasiId, Tanggal_Transfer: tgl });
    if (res.ok) {
      const row = state.cache.payroll.find((x) => x.Mutasi_ID === mutasiId);
      if (row) {
        row.Status_Bayar = 'Dibayar';
        row.Tanggal_Transfer = res.tanggal_transfer || tgl;
      }
      saveLocalCache();
      toast(res.message);
      renderCurrentTab();
    } else toast(res.error, 'error');
  };

  window._miPrintSlip = (mutasiId) => {
    const p = state.cache.payroll.find((x) => x.Mutasi_ID === mutasiId);
    if (!p) return;
    const el = document.getElementById('print-slip-area');
    el.innerHTML = `
      <div style="font-family: 'Plus Jakarta Sans', sans-serif; max-width: 680px; margin: auto; border: 2px solid #12134d; border-radius: 14px; padding: 28px;">
        <div style="display:flex; align-items:center; gap:16px; border-bottom: 2px solid #12134d; padding-bottom: 16px; margin-bottom: 18px;">
          <img src="./assets/logo-master-institut.jpg" style="width:64px; height:64px; border-radius:12px; object-fit:cover;" />
          <div>
            <h2 style="margin:0; color:#12134d; font-size:20px;">MASTER INSTITUT</h2>
            <p style="margin:2px 0 0; color:#64748b; font-size:12px;">Slip Mutasi Gaji & Honor Mengajar • Periode ${esc(p.Periode_Bulan)}</p>
          </div>
        </div>
        <table style="width:100%; font-size:13px; margin-bottom:16px;">
          <tr><td><b>Nama</b>: ${esc(p.Nama_Karyawan)}</td><td style="text-align:right;"><b>ID Mutasi</b>: ${esc(p.Mutasi_ID)}</td></tr>
          <tr><td><b>Status</b>: ${esc(p.Tipe_Karyawan)}</td><td style="text-align:right;"><b>Tanggal Transfer</b>: ${esc(p.Tanggal_Transfer || '-')}</td></tr>
        </table>
        <table style="width:100%; border-collapse:collapse; font-size:13px;">
          <tr style="border-bottom:1px solid #cbd5e1;"><td style="padding:8px 0;">Gaji Pokok</td><td style="text-align:right; font-weight:700;">${formatRp(p.Gaji_Pokok)}</td></tr>
          <tr style="border-bottom:1px solid #cbd5e1;"><td style="padding:8px 0;">Honor Mengajar (${p.Jumlah_Sesi_Mengajar || 0} sesi)</td><td style="text-align:right; font-weight:700;">${formatRp(p.Total_Honor_Mengajar)}</td></tr>
          <tr style="border-bottom:1px solid #cbd5e1;"><td style="padding:8px 0;">Tunjangan / Bonus</td><td style="text-align:right; font-weight:700;">${formatRp(p.Tunjangan_Bonus)}</td></tr>
          <tr style="border-bottom:1px solid #cbd5e1;"><td style="padding:8px 0;">Potongan</td><td style="text-align:right; font-weight:700; color:#be123c;">-${formatRp(p.Potongan)}</td></tr>
          <tr style="background:#eff6ff;"><td style="padding:12px 8px; font-weight:800; color:#12134d;">TOTAL DITERIMA</td><td style="padding:12px 8px; text-align:right; font-weight:800; font-size:16px; color:#1d4ed8;">${formatRp(p.Total_Diterima)}</td></tr>
        </table>
        <p style="font-size:11px; color:#64748b; margin-top:16px;">Catatan: ${esc(p.Catatan || '-')}</p>
      </div>`;
    el.classList.remove('hidden');
    window.print();
    el.classList.add('hidden');
  };

  window._miEditCrm = (id) => {
    const c = state.cache.crm.find((x) => x.CRM_ID === id);
    if (c) openCrmModal(c);
  };

  window._miEditClass = (id) => {
    const c = state.classes.find((x) => x.Kelas_ID === id);
    if (c) openClassModal(c);
  };

  window._miEditUser = (id) => {
    const u = state.cache.users.find((x) => x.User_ID === id);
    if (u) openUserModal(u);
  };

  // ==========================================================================
  // GLOBAL EVENTS
  // ==========================================================================

  function closeMobileSidebar() {
    document.getElementById('sidebar').classList.add('-translate-x-full');
    document.getElementById('sidebar-backdrop').classList.add('hidden');
  }

  function startLiveClock() {
    const update = () => {
      const el = document.getElementById('live-clock');
      if (!el) return;
      const str = new Intl.DateTimeFormat('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZone: 'Asia/Jakarta',
      }).format(new Date());
      el.querySelector('span').textContent = `${str} WIB`;
    };
    update();
    setInterval(update, 1000);
  }

  function bindGlobalEvents() {
    // 1-Call Login + Bootstrap!
    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('login-submit-btn');
      const errEl = document.getElementById('login-error');
      errEl.classList.add('hidden');
      btn.disabled = true;
      btn.querySelector('span').textContent = 'Masuk & memuat data...';

      try {
        const username = document.getElementById('login-username').value.trim();
        const password = document.getElementById('login-password').value;
        const rememberMe = document.getElementById('login-remember').checked;

        const res = await apiCall(
          'login',
          {
            username,
            password,
            remember_me: rememberMe,
            include_bootstrap: true,
            device_info: navigator.userAgent.slice(0, 80),
          },
          { skipAuthRedirect: true }
        );

        if (!res.ok) {
          errEl.textContent = res.error || 'Login gagal.';
          errEl.classList.remove('hidden');
          return;
        }

        saveToken(res.token, rememberMe);
        if (res.bootstrap && res.bootstrap.ok) {
          applyBootstrapPayload(res.bootstrap);
          mountAppShell();
        } else {
          state.user = res.user;
          await syncAllData({ silent: false });
        }
        toast(`Selamat datang, ${res.user.Nama_Lengkap}!`);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.querySelector('span').textContent = 'Masuk ke Portal';
      }
    });

    document.getElementById('toggle-password').addEventListener('click', () => {
      const inp = document.getElementById('login-password');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    document.getElementById('open-sidebar-btn').addEventListener('click', () => {
      document.getElementById('sidebar').classList.remove('-translate-x-full');
      document.getElementById('sidebar-backdrop').classList.remove('hidden');
    });
    document.getElementById('close-sidebar-btn').addEventListener('click', closeMobileSidebar);
    document.getElementById('sidebar-backdrop').addEventListener('click', closeMobileSidebar);

    // Refresh button triggers 1-call full background sync
    document.getElementById('btn-refresh-page').addEventListener('click', () => {
      if (!state.isSyncing) syncAllData({ silent: true, showToastOnDone: true, forceRefresh: true });
    });

    document.getElementById('modal-close-btn').addEventListener('click', closeModal);
    document.getElementById('modal-root').addEventListener('click', (e) => {
      if (e.target.id === 'modal-root') closeModal();
    });

    document.getElementById('btn-open-change-pass').addEventListener('click', () => {
      closeMobileSidebar();
      openModal(
        'Ganti Password Akun',
        `<form id="form-change-pass" class="space-y-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Password Lama</label>
            <input type="password" name="old_password" required class="mi-input" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Password Baru (min. 6 karakter)</label>
            <input type="password" name="new_password" required minlength="6" class="mi-input" />
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" onclick="window._miCloseModal()" class="mi-btn-secondary">Batal</button>
            <button type="submit" class="mi-btn-primary">Simpan Password</button>
          </div>
        </form>`
      );

      document.getElementById('form-change-pass').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(e.target));
        const res = await apiCall('change_password', fd);
        if (res.ok) {
          toast(res.message);
          closeModal();
        } else toast(res.error, 'error');
      });
    });

    const doLogout = async () => {
      closeMobileSidebar();
      try {
        await apiCall('logout', {}, { skipAuthRedirect: true });
      } catch (e) {}
      clearToken();
      toast('Anda telah logout.', 'info');
      showLoginView();
    };
    document.getElementById('btn-logout').addEventListener('click', doLogout);
    document.getElementById('btn-topbar-logout').addEventListener('click', doLogout);
  }

  document.addEventListener('DOMContentLoaded', initApp);
})();
