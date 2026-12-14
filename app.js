(() => {
  'use strict';

  /* ---------- Constants ---------- */

  const STORAGE_KEY = 'spendwise.v1';
  const MIGRATION_KEY = 'spendwise.migrated-to-db.v1';
  const DIRTY_KEY = 'spendwise.offline-changes.v1';
  const API_BASE = '/api';
  const DEFAULT_BUDGET = 2000;
  const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'JPY', 'CAD', 'AUD', 'SGD'];

  const CATEGORIES = [
    { id: 'food', name: 'Food & drink', emoji: '🍜', color: '#f97316' },
    { id: 'transport', name: 'Transport', emoji: '🚕', color: '#3b82f6' },
    { id: 'housing', name: 'Housing', emoji: '🏠', color: '#8b5cf6' },
    { id: 'shopping', name: 'Shopping', emoji: '🛍️', color: '#ec4899' },
    { id: 'health', name: 'Health', emoji: '💊', color: '#10b981' },
    { id: 'fun', name: 'Entertainment', emoji: '🎬', color: '#eab308' },
    { id: 'bills', name: 'Bills', emoji: '🧾', color: '#64748b' },
    { id: 'other', name: 'Other', emoji: '✨', color: '#94a3b8' }
  ];

  const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));
  const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

  const ICONS = {
    pencil:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    trash:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M10 11v6M14 11v6"/></svg>',
    sun:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    moon:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>'
  };

  /* ---------- DOM ---------- */

  const $ = (sel) => document.querySelector(sel);

  const els = {
    monthFilter: $('#monthFilter'),
    currencySelect: $('#currencySelect'),
    themeToggle: $('#themeToggle'),
    statSpent: $('#statSpent'),
    statSpentSub: $('#statSpentSub'),
    statBudgetCard: $('#statBudgetCard'),
    statBudgetLeft: $('#statBudgetLeft'),
    statBudgetSub: $('#statBudgetSub'),
    budgetProgress: $('#budgetProgress'),
    budgetBar: $('#budgetBar'),
    statAvg: $('#statAvg'),
    statAvgSub: $('#statAvgSub'),
    statTop: $('#statTop'),
    statTopSub: $('#statTopSub'),
    formCard: $('#formCard'),
    expenseForm: $('#expenseForm'),
    amountInput: $('#amountInput'),
    dateInput: $('#dateInput'),
    categoryInput: $('#categoryInput'),
    noteInput: $('#noteInput'),
    formError: $('#formError'),
    submitBtn: $('#submitBtn'),
    cancelEditBtn: $('#cancelEditBtn'),
    editChip: $('#editChip'),
    scanBtn: $('#scanBtn'),
    scanFile: $('#scanFile'),
    scanStatus: $('#scanStatus'),
    txnCount: $('#txnCount'),
    txnMeta: $('#txnMeta'),
    txnList: $('#txnList'),
    searchInput: $('#searchInput'),
    categoryFilter: $('#categoryFilter'),
    exportBtn: $('#exportBtn'),
    importBtn: $('#importBtn'),
    importFile: $('#importFile'),
    donut: $('#donut'),
    donutTotal: $('#donutTotal'),
    donutMeta: $('#donutMeta'),
    legend: $('#legend'),
    trendRange: $('#trendRange'),
    trendTotal: $('#trendTotal'),
    bars: $('#bars'),
    editBudgetBtn: $('#editBudgetBtn'),
    budgetDialog: $('#budgetDialog'),
    budgetForm: $('#budgetForm'),
    budgetInput: $('#budgetInput'),
    budgetError: $('#budgetError'),
    budgetCloseBtn: $('#budgetCloseBtn'),
    budgetCancelBtn: $('#budgetCancelBtn'),
    clearBtn: $('#clearBtn'),
    storageStatus: $('#storageStatus'),
    storageDot: $('#storageDot'),
    toast: $('#toast'),
    toastMsg: $('#toastMsg'),
    toastAction: $('#toastAction')
  };

  /* ---------- State ---------- */

  const defaultState = () => ({
    expenses: [],
    budget: DEFAULT_BUDGET,
    currency: 'USD',
    theme: 'auto'
  });

  let state = loadState();
  let editingId = null;
  let toastTimer = null;
  let storageMode = 'local';

  const filters = {
    month: currentMonthKey(),
    search: '',
    category: 'all'
  };

  /* ---------- Helpers ---------- */

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function toISODate(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function todayISO() {
    return toISODate(new Date());
  }

  function currentMonthKey() {
    const now = new Date();
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  }

  function parseISODate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function isISODate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = parseISODate(value);
    return !Number.isNaN(date.getTime()) && toISODate(date) === value;
  }

  function uid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function sum(numbers) {
    return numbers.reduce((total, n) => total + n, 0);
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[char]);
  }

  function formatMoney(value, options = {}) {
    const opts = {
      style: 'currency',
      currency: state.currency,
      currencyDisplay: 'narrowSymbol'
    };
    if (options.compact) {
      opts.notation = 'compact';
      opts.minimumFractionDigits = 0;
      opts.maximumFractionDigits = 1;
    }
    try {
      return new Intl.NumberFormat(undefined, opts).format(value);
    } catch {
      return `${state.currency} ${Number(value).toFixed(2)}`;
    }
  }

  function currencySymbol() {
    try {
      const parts = new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: state.currency,
        currencyDisplay: 'narrowSymbol'
      }).formatToParts(0);
      const currency = parts.find((part) => part.type === 'currency');
      return currency ? currency.value : state.currency;
    } catch {
      return state.currency;
    }
  }

  function formatDisplayDate(iso) {
    const date = parseISODate(iso);
    const includeYear = date.getFullYear() !== new Date().getFullYear();
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        ...(includeYear ? { year: 'numeric' } : {})
      }).format(date);
    } catch {
      return iso;
    }
  }

  function formatMonth(key, style = 'long') {
    const [year, month] = key.split('-').map(Number);
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: style,
        year: 'numeric'
      }).format(new Date(year, month - 1, 1));
    } catch {
      return key;
    }
  }

  function formatShortMonth(date) {
    try {
      return new Intl.DateTimeFormat(undefined, { month: 'short' }).format(date);
    } catch {
      return '';
    }
  }

  function plural(count, singular, pluralForm = singular + 's') {
    return `${count} ${count === 1 ? singular : pluralForm}`;
  }

  /* ---------- Persistence ---------- */

  function loadState() {
    const fallback = defaultState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      const expenses = Array.isArray(parsed.expenses)
        ? parsed.expenses
            .filter((expense) => {
              return (
                expense &&
                isISODate(expense.date) &&
                Number.isFinite(Number(expense.amount)) &&
                Number(expense.amount) > 0
              );
            })
            .map(normalizeExpense)
        : [];

      return {
        expenses,
        budget:
          Number.isFinite(Number(parsed.budget)) && Number(parsed.budget) >= 0
            ? Number(parsed.budget)
            : DEFAULT_BUDGET,
        currency: CURRENCIES.includes(parsed.currency) ? parsed.currency : 'USD',
        theme: ['light', 'dark', 'auto'].includes(parsed.theme) ? parsed.theme : 'auto'
      };
    } catch {
      return fallback;
    }
  }

  function cacheState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Browser storage is only a cache; the SQLite database is authoritative.
    }
    if (storageMode === 'local') markOfflineChanges();
  }

  function markOfflineChanges() {
    try {
      localStorage.setItem(DIRTY_KEY, '1');
    } catch {
      // Ignore storage failures.
    }
  }

  function updateStorageStatus() {
    const online = storageMode === 'db';
    if (els.storageStatus) {
      els.storageStatus.textContent = online
        ? 'SQLite database · data/spendwise.db'
        : 'Browser storage · local database offline';
    }
    if (els.storageDot) {
      els.storageDot.classList.toggle('is-offline', !online);
      els.storageDot.title = online
        ? 'Connected to the local SQLite database'
        : 'The local database is unreachable';
    }
  }

  function stateFromServer(remote) {
    const source = remote && typeof remote === 'object' ? remote : {};
    const settings = source.settings && typeof source.settings === 'object' ? source.settings : {};
    const expenses = Array.isArray(source.expenses)
      ? source.expenses
          .filter(
            (expense) =>
              expense &&
              isISODate(expense.date) &&
              Number.isFinite(Number(expense.amount)) &&
              Number(expense.amount) > 0
          )
          .map(normalizeExpense)
      : [];

    return {
      expenses,
      budget:
        Number.isFinite(Number(settings.budget)) && Number(settings.budget) >= 0
          ? Number(settings.budget)
          : DEFAULT_BUDGET,
      currency: CURRENCIES.includes(settings.currency) ? settings.currency : 'USD',
      theme: ['light', 'dark', 'auto'].includes(settings.theme) ? settings.theme : 'auto'
    };
  }

  /* ---------- API ---------- */

  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
    }
  }

  async function apiRequest(path, options = {}) {
    const method = options.method || 'GET';
    const config = {
      method,
      headers: { Accept: 'application/json' }
    };

    if (options.body !== undefined) {
      config.headers['Content-Type'] = 'application/json';
      config.body = JSON.stringify(options.body);
    }

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 6000) : null;
    if (controller) config.signal = controller.signal;

    try {
      const response = await fetch(`${API_BASE}${path}`, config);

      if (!response.ok) {
        let message = `Request failed (${response.status}).`;
        try {
          const data = await response.json();
          if (data && data.error) message = data.error;
        } catch {
          // Keep the generic message.
        }
        throw new ApiError(message, response.status);
      }

      if (response.status === 204) return null;
      return await response.json();
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new ApiError('The local database did not respond.', 0);
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const api = {
    getState: () => apiRequest('/state'),
    createExpense: (expense) => apiRequest('/expenses', { method: 'POST', body: expense }),
    updateExpense: (expense) =>
      apiRequest(`/expenses/${encodeURIComponent(expense.id)}`, {
        method: 'PUT',
        body: expense
      }),
    deleteExpense: (id) =>
      apiRequest(`/expenses/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    bulkCreate: (expenses, replace = false) =>
      apiRequest('/expenses/bulk', { method: 'POST', body: { expenses, replace } }),
    clearExpenses: () => apiRequest('/expenses', { method: 'DELETE' }),
    saveSettings: (settings) => apiRequest('/settings', { method: 'PUT', body: settings })
  };

  function goOffline(error) {
    if (error) {
      console.warn('Spendwise: local database request failed.', error);
    }
    if (storageMode === 'db') {
      storageMode = 'local';
      updateStorageStatus();
      showToast('Local database unreachable — keeping changes in browser storage.', {
        error: true,
        duration: 5200
      });
    }
    markOfflineChanges();
  }

  async function persistCreate(expense) {
    if (storageMode !== 'db') {
      markOfflineChanges();
      return;
    }
    try {
      await api.createExpense(expense);
    } catch (error) {
      goOffline(error);
    }
  }

  async function persistUpdate(expense) {
    if (storageMode !== 'db') {
      markOfflineChanges();
      return;
    }
    try {
      await api.updateExpense(expense);
    } catch (error) {
      goOffline(error);
    }
  }

  async function persistDelete(id) {
    if (storageMode !== 'db') {
      markOfflineChanges();
      return;
    }
    try {
      await api.deleteExpense(id);
    } catch (error) {
      goOffline(error);
    }
  }

  async function persistBulk(expenses, replace = false) {
    if (storageMode !== 'db') {
      markOfflineChanges();
      return;
    }
    try {
      await api.bulkCreate(expenses, replace);
    } catch (error) {
      goOffline(error);
    }
  }

  async function persistSettings(patch) {
    if (storageMode !== 'db') {
      markOfflineChanges();
      return;
    }
    try {
      await api.saveSettings(patch);
    } catch (error) {
      goOffline(error);
    }
  }

  async function persistClear() {
    if (storageMode !== 'db') {
      markOfflineChanges();
      return;
    }
    try {
      await api.clearExpenses();
    } catch (error) {
      goOffline(error);
    }
  }

  /**
   * Load state from SQLite. On the first run, copy any existing browser
   * data into the database. If the server is down, keep using the cached
   * browser copy and flag it for syncing later.
   */
  async function hydrateFromServer() {
    let migratedCount = 0;

    try {
      const remote = await api.getState();
      storageMode = 'db';

      const dirty = localStorage.getItem(DIRTY_KEY) === '1';
      const migrated = localStorage.getItem(MIGRATION_KEY) === '1';
      const hasLocalData = state.expenses.length > 0 || state.budget !== DEFAULT_BUDGET;

      if (dirty) {
        // Replaying a full local snapshot also carries offline deletions.
        await api.bulkCreate(state.expenses, true);
        await api.saveSettings({
          budget: state.budget,
          currency: state.currency,
          theme: state.theme
        });
        localStorage.removeItem(DIRTY_KEY);
        localStorage.setItem(MIGRATION_KEY, '1');
      } else if (!migrated && remote.expenses.length === 0 && hasLocalData) {
        await api.bulkCreate(state.expenses, true);
        await api.saveSettings({
          budget: state.budget,
          currency: state.currency,
          theme: state.theme
        });
        localStorage.removeItem(DIRTY_KEY);
        localStorage.setItem(MIGRATION_KEY, '1');
        migratedCount = state.expenses.length;
      } else {
        state = stateFromServer(remote);
        localStorage.setItem(MIGRATION_KEY, '1');
        localStorage.removeItem(DIRTY_KEY);
      }

      cacheState();
    } catch (error) {
      storageMode = 'local';
      console.warn('Spendwise: local database unavailable, using browser storage.', error);
    }

    updateStorageStatus();
    return migratedCount;
  }

  function normalizeExpense(expense) {
    return {
      id: typeof expense.id === 'string' && expense.id ? expense.id : uid(),
      amount: Math.round(Number(expense.amount) * 100) / 100,
      category: CATEGORY_IDS.has(expense.category) ? expense.category : 'other',
      note: typeof expense.note === 'string' ? expense.note.slice(0, 120) : '',
      date: expense.date,
      createdAt: Number.isFinite(Number(expense.createdAt)) ? Number(expense.createdAt) : 0
    };
  }

  /* ---------- Derivations ---------- */

  function categoryOf(id) {
    return CATEGORY_MAP[id] || CATEGORY_MAP.other;
  }

  function expensesForMonth(month) {
    return state.expenses.filter((expense) => expense.date.slice(0, 7) === month);
  }

  function visibleExpenses() {
    let list = expensesForMonth(filters.month);

    if (filters.category !== 'all') {
      list = list.filter((expense) => expense.category === filters.category);
    }

    const query = filters.search.trim().toLowerCase();
    if (query) {
      list = list.filter((expense) => {
        const category = categoryOf(expense.category);
        return (
          (expense.note || '').toLowerCase().includes(query) ||
          category.name.toLowerCase().includes(query)
        );
      });
    }

    return list
      .slice()
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0)
      );
  }

  function totalsByCategory(expenses) {
    const totals = new Map();
    for (const expense of expenses) {
      totals.set(expense.category, (totals.get(expense.category) || 0) + expense.amount);
    }
    return [...totals.entries()]
      .map(([id, amount]) => ({ category: categoryOf(id), amount }))
      .sort((a, b) => b.amount - a.amount);
  }

  /* ---------- Rendering ---------- */

  function renderAll() {
    syncControls();
    renderStats();
    renderList();
    renderDonut();
    renderTrend();
  }

  function syncControls() {
    els.monthFilter.value = filters.month;
    els.currencySelect.value = state.currency;
    document.querySelectorAll('[data-currency-symbol]').forEach((el) => {
      el.textContent = currencySymbol();
    });
    applyTheme();
  }

  function renderStats() {
    const scoped = expensesForMonth(filters.month);
    const spent = sum(scoped.map((expense) => expense.amount));
    const count = scoped.length;

    els.statSpent.textContent = formatMoney(spent);
    els.statSpentSub.textContent = `${formatMonth(filters.month)} · ${plural(count, 'expense')}`;

    if (state.budget > 0) {
      const remaining = state.budget - spent;
      const percentUsed = (spent / state.budget) * 100;
      const over = spent > state.budget;

      els.statBudgetLeft.textContent = formatMoney(remaining);
      els.statBudgetSub.textContent = `${Math.round(percentUsed)}% of ${formatMoney(state.budget)} used`;
      els.budgetBar.style.width = `${Math.min(100, percentUsed)}%`;
      els.budgetProgress.setAttribute('aria-valuenow', String(Math.round(Math.min(100, percentUsed))));
      els.statBudgetCard.classList.toggle('is-over', over);
      els.statBudgetCard.classList.toggle('is-warn', !over && percentUsed >= 80);
    } else {
      els.statBudgetLeft.textContent = '—';
      els.statBudgetSub.textContent = 'Set a monthly budget';
      els.budgetBar.style.width = '0%';
      els.budgetProgress.setAttribute('aria-valuenow', '0');
      els.statBudgetCard.classList.remove('is-over', 'is-warn');
    }

    const [year, month] = filters.month.split('-').map(Number);
    const now = new Date();
    const isCurrentMonth = filters.month === currentMonthKey();
    const days = isCurrentMonth
      ? Math.max(1, now.getDate())
      : new Date(year, month, 0).getDate();

    els.statAvg.textContent = formatMoney(spent / days);
    els.statAvgSub.textContent = `per day · ${plural(days, 'day')}`;

    const byCategory = totalsByCategory(scoped);
    if (byCategory.length) {
      const top = byCategory[0];
      els.statTop.textContent = `${top.category.emoji} ${top.category.name}`;
      els.statTopSub.textContent = `${formatMoney(top.amount)} · ${Math.round((top.amount / spent) * 100)}% of spending`;
    } else {
      els.statTop.textContent = '—';
      els.statTopSub.textContent = 'No spending yet';
    }
  }

  function renderList() {
    const list = visibleExpenses();
    const monthCount = expensesForMonth(filters.month).length;
    const filtersActive = filters.search.trim() !== '' || filters.category !== 'all';

    els.txnCount.textContent = String(list.length);

    if (state.expenses.length === 0) {
      els.txnMeta.textContent = 'Nothing logged yet';
    } else if (filtersActive) {
      els.txnMeta.textContent = `${list.length} of ${plural(monthCount, 'expense')} shown · ${formatMonth(filters.month)}`;
    } else {
      els.txnMeta.textContent = `${plural(monthCount, 'expense')} in ${formatMonth(filters.month)}`;
    }

    if (list.length === 0) {
      const noData = state.expenses.length === 0;
      els.txnList.innerHTML = `
        <li class="empty">
          <span class="empty-icon" aria-hidden="true">${noData ? '🧾' : '🔎'}</span>
          <h3>${noData ? 'Start your ledger' : 'No matching expenses'}</h3>
          <p>${
            noData
              ? 'Add your first expense above, or load a small sample set to explore the app.'
              : 'Try a different month, category, or search term.'
          }</p>
          <div class="empty-actions">
            ${
              noData
                ? '<button class="btn btn-primary btn-sm" type="button" data-empty="focus">Add an expense</button>' +
                  '<button class="btn btn-ghost btn-sm" type="button" data-empty="sample">Load sample data</button>'
                : '<button class="btn btn-ghost btn-sm" type="button" data-empty="clear">Clear filters</button>'
            }
          </div>
        </li>`;
      return;
    }

    els.txnList.innerHTML = list
      .map((expense) => {
        const category = categoryOf(expense.category);
        return `
          <li class="txn${editingId === expense.id ? ' is-editing' : ''}" data-id="${escapeHtml(expense.id)}">
            <span class="txn-icon" style="--cat:${category.color}" aria-hidden="true">${category.emoji}</span>
            <span class="txn-main">
              <span class="txn-note">${escapeHtml(expense.note || category.name)}</span>
              <span class="txn-meta">${escapeHtml(category.name)} · ${escapeHtml(formatDisplayDate(expense.date))}</span>
            </span>
            <span class="txn-amount">${escapeHtml(formatMoney(expense.amount))}</span>
            <span class="txn-actions">
              <button class="icon-btn icon-btn-sm" type="button" data-action="edit" aria-label="Edit ${escapeHtml(expense.note || category.name)}" title="Edit">${ICONS.pencil}</button>
              <button class="icon-btn icon-btn-sm danger" type="button" data-action="delete" aria-label="Delete ${escapeHtml(expense.note || category.name)}" title="Delete">${ICONS.trash}</button>
            </span>
          </li>`;
      })
      .join('');
  }

  function renderDonut() {
    const scoped = expensesForMonth(filters.month);
    const total = sum(scoped.map((expense) => expense.amount));
    const byCategory = totalsByCategory(scoped);

    els.donutMeta.textContent = formatMonth(filters.month);
    els.donutTotal.textContent = formatMoney(total, { compact: total >= 10000 });

    if (!byCategory.length) {
      els.donut.style.background = 'conic-gradient(var(--surface-3) 0 100%)';
      els.donut.setAttribute('aria-label', 'Spending by category: no spending this month');
      els.legend.innerHTML = '<li class="legend-empty">No spending logged this month.</li>';
      return;
    }

    let cursor = 0;
    const stops = byCategory.map(({ category, amount }) => {
      const start = cursor;
      cursor += (amount / total) * 100;
      return `${category.color} ${start.toFixed(2)}% ${cursor.toFixed(2)}%`;
    });
    els.donut.style.background = `conic-gradient(${stops.join(', ')})`;
    els.donut.setAttribute(
      'aria-label',
      'Spending by category: ' +
        byCategory.map(({ category, amount }) => `${category.name} ${formatMoney(amount)}`).join(', ')
    );

    els.legend.innerHTML = byCategory
      .map(({ category, amount }) => {
        const percent = Math.round((amount / total) * 100);
        return `
          <li>
            <span class="legend-dot" style="background:${category.color}" aria-hidden="true"></span>
            <span class="legend-name">${escapeHtml(category.name)}</span>
            <span class="legend-pct">${percent}%</span>
            <span class="legend-amount">${escapeHtml(formatMoney(amount))}</span>
          </li>`;
      })
      .join('');
  }

  function renderTrend() {
    const [year, month] = filters.month.split('-').map(Number);
    const months = [];
    for (let offset = 5; offset >= 0; offset -= 1) {
      const date = new Date(year, month - 1 - offset, 1);
      months.push({
        date,
        key: `${date.getFullYear()}-${pad(date.getMonth() + 1)}`
      });
    }

    const totals = months.map(({ key }) =>
      sum(expensesForMonth(key).map((expense) => expense.amount))
    );
    const max = Math.max(...totals, 1);
    const rangeTotal = sum(totals);

    const first = months[0].date;
    const last = months[months.length - 1].date;
    const range =
      first.getFullYear() === last.getFullYear()
        ? `${formatShortMonth(first)} – ${formatShortMonth(last)} ${last.getFullYear()}`
        : `${formatShortMonth(first)} ${first.getFullYear()} – ${formatShortMonth(last)} ${last.getFullYear()}`;

    els.trendRange.textContent = range;
    els.trendTotal.textContent = formatMoney(rangeTotal, { compact: rangeTotal >= 10000 });

    els.bars.innerHTML = months
      .map(({ key, date }, index) => {
        const value = totals[index];
        const height = value > 0 ? Math.max(4, (value / max) * 100) : 0;
        const active = key === filters.month;
        return `
          <div class="bar-col${active ? ' is-active' : ''}" title="${escapeHtml(formatMonth(key))}: ${escapeHtml(formatMoney(value))}">
            <div class="bar-track">
              <span class="bar-tip">${escapeHtml(formatMoney(value, { compact: value >= 1000 }))}</span>
              <span class="bar${value > 0 ? '' : ' is-empty'}" style="height:${height}%"></span>
            </div>
            <span class="bar-label">${formatShortMonth(date)}</span>
          </div>`;
      })
      .join('');
  }

  /* ---------- Theme ---------- */

  function applyTheme() {
    const prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const effective =
      state.theme === 'auto' ? (prefersDark ? 'dark' : 'light') : state.theme;

    document.documentElement.dataset.theme = effective;
    const isDark = effective === 'dark';
    els.themeToggle.innerHTML = isDark ? ICONS.sun : ICONS.moon;
    els.themeToggle.setAttribute(
      'aria-label',
      isDark ? 'Switch to light theme' : 'Switch to dark theme'
    );
    els.themeToggle.title = isDark ? 'Switch to light theme' : 'Switch to dark theme';
  }

  /* ---------- Toast ---------- */

  function showToast(message, options = {}) {
    const { actionLabel = '', action = null, error = false, duration } = options;

    els.toastMsg.textContent = message;
    els.toast.classList.toggle('is-error', error);
    els.toastAction.hidden = !(action && actionLabel);
    els.toastAction.textContent = actionLabel;
    els.toastAction.onclick = null;

    if (action && actionLabel) {
      els.toastAction.onclick = () => {
        els.toast.hidden = true;
        clearTimeout(toastTimer);
        action();
      };
    }

    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(
      () => {
        els.toast.hidden = true;
      },
      duration ?? (action ? 7000 : 3600)
    );
  }

  /* ---------- Bill scanning ---------- */

  const SCAN_MAX_BYTES = 12 * 1024 * 1024;

  function setScanStatus(message, tone = '') {
    els.scanStatus.textContent = message;
    els.scanStatus.classList.toggle('is-busy', tone === 'busy');
    els.scanStatus.classList.toggle('is-error', tone === 'error');
  }

  function applyScanResult(result) {
    const filled = [];
    const missing = [];

    if (Number.isFinite(result.amount) && result.amount > 0) {
      els.amountInput.value = Number(result.amount).toFixed(2);
      els.amountInput.classList.remove('is-invalid');
      filled.push('amount');
    } else {
      missing.push('total');
    }

    if (typeof result.date === 'string' && isISODate(result.date)) {
      els.dateInput.value = result.date;
      filled.push('date');
    } else {
      missing.push('date');
    }

    if (typeof result.category === 'string' && CATEGORY_IDS.has(result.category)) {
      els.categoryInput.value = result.category;
    }

    if (typeof result.vendor === 'string' && result.vendor.trim() && !els.noteInput.value.trim()) {
      els.noteInput.value = result.vendor.trim().slice(0, 80);
    }

    setFormError('');

    if (filled.length === 0) {
      setScanStatus(
        'Could not find the total or date. Enter them manually or try a clearer photo.',
        'error'
      );
      return;
    }

    let message =
      result.language === 'de'
        ? `German bill · filled ${filled.join(' and ')} — please review before saving.`
        : `Filled ${filled.join(' and ')} — please review before saving.`;
    if (missing.length) message += ` ${missing.join(' and ')} not found.`;
    if (result.currency && result.currency !== state.currency) {
      message += ` Bill appears to be in ${result.currency}.`;
    }
    setScanStatus(message);

    if (filled.includes('amount')) {
      els.amountInput.focus();
      els.amountInput.select();
    } else {
      els.dateInput.focus();
    }
  }

  async function scanBill(file) {
    if (!file) return;

    if (file.size > SCAN_MAX_BYTES) {
      setScanStatus('That file is larger than 12 MB. Try a smaller photo or PDF.', 'error');
      return;
    }

    const mime =
      file.type ||
      (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
    if (!mime.startsWith('image/') && mime !== 'application/pdf') {
      setScanStatus('Choose an image or a PDF bill.', 'error');
      return;
    }

    els.scanBtn.disabled = true;
    setScanStatus('Reading bill…', 'busy');

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 90000) : null;

    try {
      const response = await fetch(`${API_BASE}/scan`, {
        method: 'POST',
        headers: { 'Content-Type': mime, Accept: 'application/json' },
        body: file,
        signal: controller ? controller.signal : undefined
      });

      if (!response.ok) {
        let message = `Could not read that bill (${response.status}).`;
        try {
          const data = await response.json();
          if (data && data.error) message = data.error;
        } catch {
          // Keep the generic message.
        }
        throw new Error(message);
      }

      const result = await response.json();
      applyScanResult(result);
    } catch (error) {
      if (error.name === 'AbortError') {
        setScanStatus('Reading the bill timed out. Try a clearer photo or a smaller PDF.', 'error');
      } else {
        setScanStatus(error.message || 'Could not read that bill.', 'error');
      }
    } finally {
      if (timer) clearTimeout(timer);
      els.scanBtn.disabled = false;
    }
  }

  /* ---------- Form ---------- */

  function setFormError(message) {
    if (message) {
      els.formError.textContent = message;
      els.formError.hidden = false;
    } else {
      els.formError.hidden = true;
      els.formError.textContent = '';
    }
  }

  function resetForm({ full = false } = {}) {
    editingId = null;
    els.amountInput.value = '';
    els.noteInput.value = '';
    els.amountInput.classList.remove('is-invalid');

    if (full) {
      els.dateInput.value = todayISO();
      els.categoryInput.value = 'food';
      setScanStatus('Photo or PDF · English or German — auto-fills amount and date');
    }

    setFormError('');
    els.submitBtn.textContent = 'Add expense';
    els.cancelEditBtn.hidden = true;
    els.editChip.hidden = true;
    els.formCard.classList.remove('is-editing');
  }

  function handleSubmit(event) {
    event.preventDefault();
    setFormError('');

    const rawAmount = Number.parseFloat(els.amountInput.value);
    const amount = Math.round(rawAmount * 100) / 100;
    const date = els.dateInput.value;
    const category = els.categoryInput.value;
    const note = els.noteInput.value.trim();

    if (!Number.isFinite(amount) || amount <= 0) {
      setFormError('Enter an amount greater than 0.');
      els.amountInput.focus();
      return;
    }
    if (amount > 999999999) {
      setFormError('That amount is a little too large. Try something under a billion.');
      els.amountInput.focus();
      return;
    }
    if (!isISODate(date)) {
      setFormError('Choose a valid date for this expense.');
      els.dateInput.focus();
      return;
    }
    if (!CATEGORY_IDS.has(category)) {
      setFormError('Choose a category.');
      els.categoryInput.focus();
      return;
    }

    let savedExpense = null;
    let wasEditing = false;

    if (editingId) {
      const expense = state.expenses.find((item) => item.id === editingId);
      if (expense) {
        Object.assign(expense, {
          amount: Math.round(amount * 100) / 100,
          date,
          category,
          note
        });
        savedExpense = expense;
        wasEditing = true;
      }
      showToast('Expense updated.');
    } else {
      savedExpense = {
        id: uid(),
        amount: Math.round(amount * 100) / 100,
        date,
        category,
        note,
        createdAt: Date.now()
      };
      state.expenses.push(savedExpense);
      showToast('Expense added.');
    }

    cacheState();
    if (savedExpense) {
      if (wasEditing) persistUpdate(savedExpense);
      else persistCreate(savedExpense);
    }
    resetForm();
    filters.month = date.slice(0, 7);
    filters.search = '';
    filters.category = 'all';
    els.searchInput.value = '';
    els.categoryFilter.value = 'all';
    renderAll();
    els.amountInput.focus();
  }

  function startEdit(id) {
    const expense = state.expenses.find((item) => item.id === id);
    if (!expense) return;

    editingId = id;
    els.amountInput.value = String(expense.amount);
    els.dateInput.value = expense.date;
    els.categoryInput.value = expense.category;
    els.noteInput.value = expense.note;

    setFormError('');
    els.submitBtn.textContent = 'Save changes';
    els.cancelEditBtn.hidden = false;
    els.editChip.hidden = false;
    els.formCard.classList.add('is-editing');
    els.formCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    els.amountInput.focus({ preventScroll: true });
    els.amountInput.select();
    renderList();
  }

  function deleteExpense(id) {
    const index = state.expenses.findIndex((item) => item.id === id);
    if (index === -1) return;

    const [removed] = state.expenses.splice(index, 1);
    if (editingId === id) resetForm();
    cacheState();
    persistDelete(id);
    renderAll();

    showToast(`Deleted ${removed.note || categoryOf(removed.category).name}.`, {
      actionLabel: 'Undo',
      action: () => {
        state.expenses.splice(Math.min(index, state.expenses.length), 0, removed);
        cacheState();
        persistCreate(removed);
        renderAll();
        showToast('Expense restored.');
      }
    });
  }

  /* ---------- Sample data ---------- */

  function loadSampleData() {
    const now = new Date();
    const samples = [
      // current month
      { offset: 0, day: 1, category: 'housing', amount: 1200, note: 'Rent' },
      { offset: 0, day: 2, category: 'food', amount: 63.4, note: 'Weekly groceries' },
      { offset: 0, day: 3, category: 'transport', amount: 18.4, note: 'Train top-up' },
      { offset: 0, day: 4, category: 'food', amount: 4.75, note: 'Flat white' },
      { offset: 0, day: 5, category: 'fun', amount: 15, note: 'Movie night' },
      { offset: 0, day: 6, category: 'bills', amount: 67.2, note: 'Electricity bill' },
      { offset: 0, day: 8, category: 'health', amount: 23.5, note: 'Pharmacy' },
      { offset: 0, day: 10, category: 'shopping', amount: 79.99, note: 'Running shoes' },
      { offset: 0, day: 12, category: 'food', amount: 42.1, note: 'Dinner with friends' },
      { offset: 0, day: 15, category: 'food', amount: 12.25, note: 'Lunch' },
      { offset: 0, day: 18, category: 'bills', amount: 55, note: 'Internet' },
      { offset: 0, day: 21, category: 'food', amount: 58.3, note: 'Groceries' },
      { offset: 0, day: 24, category: 'transport', amount: 22, note: 'Ride home' },
      // previous month
      { offset: -1, day: 1, category: 'housing', amount: 1200, note: 'Rent' },
      { offset: -1, day: 3, category: 'food', amount: 74.2, note: 'Groceries' },
      { offset: -1, day: 6, category: 'bills', amount: 61.4, note: 'Utilities' },
      { offset: -1, day: 9, category: 'fun', amount: 15.99, note: 'Streaming subscription' },
      { offset: -1, day: 12, category: 'food', amount: 38, note: 'Dinner out' },
      { offset: -1, day: 16, category: 'transport', amount: 45, note: 'Fuel' },
      { offset: -1, day: 20, category: 'shopping', amount: 64.99, note: 'Shoes' },
      { offset: -1, day: 23, category: 'food', amount: 4.5, note: 'Coffee' },
      { offset: -1, day: 26, category: 'health', amount: 18.2, note: 'Vitamins' },
      // two months back
      { offset: -2, day: 1, category: 'housing', amount: 1200, note: 'Rent' },
      { offset: -2, day: 4, category: 'food', amount: 68.15, note: 'Groceries' },
      { offset: -2, day: 7, category: 'bills', amount: 59.8, note: 'Electricity' },
      { offset: -2, day: 11, category: 'transport', amount: 22, note: 'Train card' },
      { offset: -2, day: 14, category: 'fun', amount: 12.5, note: 'Cinema' },
      { offset: -2, day: 19, category: 'food', amount: 16.75, note: 'Lunch' },
      { offset: -2, day: 22, category: 'shopping', amount: 24.99, note: 'Books' },
      // three months back
      { offset: -3, day: 1, category: 'housing', amount: 1200, note: 'Rent' },
      { offset: -3, day: 5, category: 'food', amount: 71.3, note: 'Groceries' },
      { offset: -3, day: 13, category: 'bills', amount: 58.6, note: 'Utilities' },
      { offset: -3, day: 17, category: 'transport', amount: 19.5, note: 'Train card' },
      { offset: -3, day: 25, category: 'fun', amount: 32, note: 'Concert tickets' },
      // four months back
      { offset: -4, day: 1, category: 'housing', amount: 1200, note: 'Rent' },
      { offset: -4, day: 4, category: 'food', amount: 66.4, note: 'Groceries' },
      { offset: -4, day: 10, category: 'shopping', amount: 118.5, note: 'Winter jacket' },
      { offset: -4, day: 18, category: 'bills', amount: 62.75, note: 'Electricity' },
      { offset: -4, day: 27, category: 'food', amount: 21.4, note: 'Brunch' },
      // five months back
      { offset: -5, day: 1, category: 'housing', amount: 1200, note: 'Rent' },
      { offset: -5, day: 6, category: 'transport', amount: 48, note: 'Fuel' },
      { offset: -5, day: 12, category: 'food', amount: 59.85, note: 'Groceries' },
      { offset: -5, day: 19, category: 'health', amount: 40, note: 'Dentist co-pay' },
      { offset: -5, day: 24, category: 'fun', amount: 15.99, note: 'Streaming subscription' }
    ];

    const generated = [];
    for (const sample of samples) {
      const base = new Date(now.getFullYear(), now.getMonth() + sample.offset, 1);
      const daysInMonth = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
      if (sample.offset === 0 && sample.day > now.getDate()) continue;
      const day = Math.min(sample.day, daysInMonth);
      generated.push({
        id: uid(),
        date: toISODate(new Date(base.getFullYear(), base.getMonth(), day)),
        category: sample.category,
        amount: sample.amount,
        note: sample.note,
        createdAt: Date.now() + generated.length
      });
    }

    state.expenses = generated.slice().reverse();
    filters.month = currentMonthKey();
    filters.search = '';
    filters.category = 'all';
    els.searchInput.value = '';
    els.categoryFilter.value = 'all';
    cacheState();
    persistBulk(state.expenses, true);
    resetForm({ full: true });
    renderAll();
    showToast('Sample data loaded — explore away.');
  }

  /* ---------- Budget ---------- */

  function openBudgetDialog() {
    els.budgetInput.value = state.budget ? String(state.budget) : '';
    els.budgetError.hidden = true;

    if (typeof els.budgetDialog.showModal === 'function') {
      els.budgetDialog.showModal();
    } else {
      els.budgetDialog.setAttribute('open', '');
    }

    els.budgetInput.focus();
    els.budgetInput.select();
  }

  function closeBudgetDialog() {
    if (typeof els.budgetDialog.close === 'function') {
      els.budgetDialog.close();
    } else {
      els.budgetDialog.removeAttribute('open');
    }
  }

  function handleBudgetSubmit(event) {
    event.preventDefault();
    const value = Number.parseFloat(els.budgetInput.value);

    if (!Number.isFinite(value) || value < 0) {
      els.budgetError.textContent = 'Enter a budget of 0 or more.';
      els.budgetError.hidden = false;
      els.budgetInput.focus();
      return;
    }

    state.budget = Math.round(value * 100) / 100;
    cacheState();
    persistSettings({ budget: state.budget });
    closeBudgetDialog();
    renderStats();
    showToast('Monthly budget saved.');
  }

  /* ---------- CSV ---------- */

  function csvEscape(value) {
    const string = String(value ?? '');
    return /[",\n\r]/.test(string) ? `"${string.replace(/"/g, '""')}"` : string;
  }

  function exportCSV() {
    if (state.expenses.length === 0) {
      showToast('Nothing to export yet.');
      return;
    }

    const rows = state.expenses
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0))
      .map((expense) =>
        [expense.date, expense.category, expense.amount.toFixed(2), expense.note]
          .map(csvEscape)
          .join(',')
      );

    const csv = ['date,category,amount,note', ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `spendwise-${todayISO()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported ${plural(state.expenses.length, 'expense')}.`);
  }

  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];

      if (inQuotes) {
        if (char === '"') {
          if (text[index + 1] === '"') {
            field += '"';
            index += 1;
          } else {
            inQuotes = false;
          }
        } else {
          field += char;
        }
        continue;
      }

      if (char === '"') {
        inQuotes = true;
      } else if (char === ',') {
        row.push(field);
        field = '';
      } else if (char === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (char !== '\r') {
        field += char;
      }
    }

    if (field !== '' || row.length > 0) {
      row.push(field);
      rows.push(row);
    }

    return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
  }

  function normalizeDate(value) {
    const trimmed = String(value || '').trim();
    if (isISODate(trimmed)) return trimmed;

    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return toISODate(parsed);
    return null;
  }

  function findCategory(raw) {
    const key = String(raw || '').trim().toLowerCase();
    if (!key) return 'other';
    const found = CATEGORIES.find(
      (category) =>
        category.id === key ||
        category.name.toLowerCase() === key ||
        category.name.toLowerCase().split(' ')[0] === key
    );
    return found ? found.id : 'other';
  }

  async function importCSV(file) {
    let text;
    try {
      text = await file.text();
    } catch {
      showToast('Could not read that file.', { error: true });
      return;
    }

    const rows = parseCSV(text);
    if (rows.length < 2) {
      showToast('That CSV looks empty.', { error: true });
      return;
    }

    const header = rows[0].map((cell) => cell.trim().toLowerCase().replace(/^\ufeff/, ''));
    const dateIndex = header.indexOf('date');
    const amountIndex = header.indexOf('amount');
    const categoryIndex = header.indexOf('category');
    const noteIndex = header.findIndex((name) =>
      ['note', 'notes', 'description', 'memo', 'name'].includes(name)
    );

    if (dateIndex === -1 || amountIndex === -1) {
      showToast('CSV needs "date" and "amount" columns.', { error: true });
      return;
    }

    const imported = [];
    let skipped = 0;

    for (const cells of rows.slice(1)) {
      const date = normalizeDate(cells[dateIndex]);
      const rawAmount = Number.parseFloat(
        String(cells[amountIndex] || '').replace(/[^0-9.-]/g, '')
      );
      const amount = Math.round(rawAmount * 100) / 100;

      if (!date || !Number.isFinite(amount) || amount <= 0) {
        skipped += 1;
        continue;
      }

      imported.push({
        id: uid(),
        date,
        amount,
        category: findCategory(categoryIndex === -1 ? '' : cells[categoryIndex]),
        note: (noteIndex === -1 ? '' : String(cells[noteIndex] || '')).trim().slice(0, 120),
        createdAt: Date.now() + imported.length
      });
    }

    if (!imported.length) {
      showToast('No valid rows found. Check the date and amount columns.', { error: true });
      return;
    }

    state.expenses.push(...imported);
    const latestDate = imported.map((expense) => expense.date).sort().pop();
    filters.month = latestDate.slice(0, 7);
    filters.search = '';
    filters.category = 'all';
    els.searchInput.value = '';
    els.categoryFilter.value = 'all';
    cacheState();
    persistBulk(imported, false);
    resetForm({ full: true });
    renderAll();

    showToast(
      `Imported ${plural(imported.length, 'expense')}${skipped ? ` · skipped ${skipped}` : ''}.`
    );
  }

  /* ---------- Events ---------- */

  function bindEvents() {
    els.expenseForm.addEventListener('submit', handleSubmit);

    els.cancelEditBtn.addEventListener('click', () => {
      resetForm({ full: true });
      renderList();
    });

    els.amountInput.addEventListener('input', () => {
      if (!els.formError.hidden) setFormError('');
    });

    els.monthFilter.addEventListener('change', () => {
      filters.month = els.monthFilter.value || currentMonthKey();
      renderAll();
    });

    els.currencySelect.addEventListener('change', () => {
      state.currency = els.currencySelect.value;
      cacheState();
      persistSettings({ currency: state.currency });
      renderAll();
    });

    els.themeToggle.addEventListener('click', () => {
      const isDark = document.documentElement.dataset.theme === 'dark';
      state.theme = isDark ? 'light' : 'dark';
      cacheState();
      persistSettings({ theme: state.theme });
      applyTheme();
    });

    if (typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(prefers-color-scheme: dark)');
      if (typeof query.addEventListener === 'function') {
        query.addEventListener('change', () => {
          if (state.theme === 'auto') applyTheme();
        });
      }
    }

    els.searchInput.addEventListener('input', () => {
      filters.search = els.searchInput.value;
      renderList();
    });

    els.categoryFilter.addEventListener('change', () => {
      filters.category = els.categoryFilter.value;
      renderList();
    });

    els.txnList.addEventListener('click', (event) => {
      const emptyAction = event.target.closest('[data-empty]');
      if (emptyAction) {
        const action = emptyAction.dataset.empty;
        if (action === 'focus') {
          els.formCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
          els.amountInput.focus({ preventScroll: true });
        } else if (action === 'sample') {
          loadSampleData();
        } else if (action === 'clear') {
          filters.search = '';
          filters.category = 'all';
          els.searchInput.value = '';
          els.categoryFilter.value = 'all';
          renderList();
        }
        return;
      }

      const button = event.target.closest('[data-action]');
      if (!button) return;
      const row = button.closest('[data-id]');
      if (!row) return;
      const id = row.dataset.id;

      if (button.dataset.action === 'edit') {
        startEdit(id);
      } else if (button.dataset.action === 'delete') {
        deleteExpense(id);
      }
    });

    els.editBudgetBtn.addEventListener('click', openBudgetDialog);
    els.budgetForm.addEventListener('submit', handleBudgetSubmit);
    els.budgetCloseBtn.addEventListener('click', closeBudgetDialog);
    els.budgetCancelBtn.addEventListener('click', closeBudgetDialog);

    els.budgetDialog.addEventListener('click', (event) => {
      if (event.target === els.budgetDialog) closeBudgetDialog();
    });

    els.exportBtn.addEventListener('click', exportCSV);
    els.importBtn.addEventListener('click', () => els.importFile.click());

    els.scanBtn.addEventListener('click', () => els.scanFile.click());

    els.scanFile.addEventListener('change', async () => {
      const file = els.scanFile.files && els.scanFile.files[0];
      els.scanFile.value = '';
      if (file) await scanBill(file);
    });

    els.importFile.addEventListener('change', async () => {
      const file = els.importFile.files && els.importFile.files[0];
      if (!file) return;
      await importCSV(file);
      els.importFile.value = '';
    });

    els.clearBtn.addEventListener('click', () => {
      if (state.expenses.length === 0 && state.budget === DEFAULT_BUDGET) {
        showToast('There is nothing to clear.');
        return;
      }
      const confirmed = window.confirm(
        'Delete all expenses and reset your budget? This cannot be undone.'
      );
      if (!confirmed) return;

      state.expenses = [];
      state.budget = DEFAULT_BUDGET;
      cacheState();
      persistClear();
      persistSettings({ budget: DEFAULT_BUDGET });
      resetForm({ full: true });
      filters.search = '';
      filters.category = 'all';
      els.searchInput.value = '';
      els.categoryFilter.value = 'all';
      setFormError('');
      renderAll();
      showToast('All data cleared.');
    });

    document.querySelector('.brand').addEventListener('click', (event) => {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && editingId) {
        resetForm({ full: true });
        renderList();
      }
    });
  }

  /* ---------- Init ---------- */

  function populateSelects() {
    els.categoryInput.innerHTML = CATEGORIES.map(
      (category) =>
        `<option value="${category.id}">${category.emoji} ${escapeHtml(category.name)}</option>`
    ).join('');

    els.categoryFilter.innerHTML =
      '<option value="all">All categories</option>' +
      CATEGORIES.map(
        (category) =>
          `<option value="${category.id}">${category.emoji} ${escapeHtml(category.name)}</option>`
      ).join('');

    els.currencySelect.innerHTML = CURRENCIES.map(
      (code) => `<option value="${code}">${code}</option>`
    ).join('');
  }

  async function init() {
    populateSelects();

    els.dateInput.value = todayISO();
    els.dateInput.max = todayISO();
    els.categoryInput.value = 'food';
    els.currencySelect.value = state.currency;
    els.monthFilter.value = filters.month;

    bindEvents();
    applyTheme();
    renderAll();

    // Paint the cached browser copy first, then reconcile with SQLite.
    const migrated = await hydrateFromServer();
    renderAll();
    if (migrated > 0) {
      showToast(`Moved ${plural(migrated, 'expense')} into your local database.`);
    }
  }

  init();
})();
