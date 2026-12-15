/**
 * E10 Helper - MAIN World Inject Script
 * 运行在页面上下文中，可直接访问 weappUtils、React fiber 等页面内部对象
 */
(function () {
  'use strict';

  const MATRIX_PATH_RE = /\/info\/org\/(?:matrixSetting|conditionMatrix)(?:\/|$)/i;
  const WORKFLOW_TEST_LIST_PATH_RE = /\/info\/engine_wf\/workflowtest\/list\/?$/i;
  const BADGE_CLASS = 'e10-helper-matrix-id';
  const COPIED_CLASS = 'e10-helper-copied';
  const TITLE_BADGE_CLASS = 'e10-helper-matrix-id--title';
  const CELL_BADGE_CLASS = 'e10-helper-matrix-id--cell';
  const RESTORE_TEST_BUTTON_CLASS = 'e10-helper-workflowtest-restore';
  const RESTORE_TEST_PANEL_CLASS = 'e10-helper-workflowtest-restore-panel';
  const RESTORE_TEST_OPTIONS_STORAGE_KEY = 'workflowTestRestoreOptions';
  const NUMERIC_ID_RE = /^\d{6,}$/;

  const DEFAULT_RESTORE_TEST_OPTIONS = {
    validateField: true,
    triggerExtraOperation: false,
    executeFM: true,
    executeActionFlow: true,
    testTriSubReq: false,
    originMode: 'pc'
  };

  const RESTORE_TEST_TRIGGER_ICON = '<svg class="e10-helper-workflowtest-restore-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.7 8a5.3 5.3 0 1 0 1.55-3.75"/><path d="M2.5 2.7v2.8h2.8"/></svg>';
  const RESTORE_TEST_CHECK_ICON = '<svg viewBox="0 0 10 10" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.8 5.2l2.15 2.15L8.4 2.8"/></svg>';
  const RESTORE_TEST_CLOSE_ICON = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';

  // 两类矩阵卡片的 DOM 结构不同，名称节点是插入 ID 标签的位置
  const MATRIX_CARD_SELECTORS = [
    {
      card: '.weapp-hrm-matrix-setting-content-list-item',
      name: '.weapp-hrm-matrix-setting-content-list-item-info-name'
    },
    {
      card: '.weapp-hrm-condition-matrix-content-matrix-list-item',
      name: '.weapp-hrm-condition-matrix-content-matrix-list-item-title-name'
    }
  ];

  // 详情页标题：取带 title 的最后一个节点，即当前矩阵名称
  const MATRIX_TITLE_SELECTORS = [
    '.weapp-hrm-matrix-setting-title',
    '.weapp-hrm-condition-matrix-custom-title'
  ];

  let matrixObserver = null;
  let matrixScanTimer = null;
  let warnedNoFiber = false;
  let workflowTestRestoreEnabled = false;
  let workflowTestObserver = null;
  let workflowTestScanTimer = null;
  let warnedNoWorkflowTestFiber = false;
  let workflowTestOptions = { ...DEFAULT_RESTORE_TEST_OPTIONS };
  let workflowTestOptionsLoaded = false;
  let restoreTestPanel = null;
  let restoreTestPanelSeed = null;
  let restoreTestPanelPositionRaf = null;
  // 列表页扫描时缓存「矩阵名 → 矩阵 ID」，详情页与 SPA 切换后复用
  const matrixIdByName = new Map();

  // 监听来自 content.js 的消息
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data) return;

    if (data.type === 'E10_HELPER_INJECT') {
      if (data.action === 'unlockEsbLoggerCheckbox') {
        unlockEsbLoggerCheckbox();
      }
      if (data.action === 'showMatrixIds') {
        if (data.enabled) {
          startMatrixIdBadges();
        } else {
          stopMatrixIdBadges();
        }
      }
      if (data.action === 'enableWorkflowTestRestore') {
        if (data.enabled) {
          startWorkflowTestRestore();
          loadWorkflowTestOptions();
        } else {
          stopWorkflowTestRestore();
        }
      }
    }
  });

  // 内容脚本读取 storage 是异步的，可能晚于本脚本加载；主动握手请求一次授权。
  window.postMessage({ type: 'E10_HELPER_MATRIX_READY' }, '*');

  function unlockEsbLoggerCheckbox() {
    if (typeof weappUtils === 'undefined' || !weappUtils.regOvProps) {
      console.warn('[E10 Helper] weappUtils.regOvProps not available');
      return;
    }

    weappUtils.regOvProps('weappUi', 'Table', function (props) {
      if (props.className && props.className.includes('weapp-esb-setting-app-logger-table') && props.selection) {
        const sel = props.selection;
        const origGetSelectionProps = sel.getSelectionProps;
        sel.getSelectionProps = function (rowInfo) {
          const result = origGetSelectionProps.call(this, rowInfo);
          result.disabled = false;
          return result;
        };
      }
      return props;
    }, 0);

    console.log('[E10 Helper] ESB Logger checkbox unlock injected');
  }

  // --- 矩阵 ID 显示（自动生效，不依赖任何开关） ---

  function startMatrixIdBadges() {
    if (matrixObserver) return;

    matrixObserver = new MutationObserver(scheduleMatrixScan);
    matrixObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true
    });
    window.addEventListener('popstate', scheduleMatrixScan);

    scanMatrixIds();
    console.log('[E10 Helper] 矩阵 ID 显示已启用');
  }

  function stopMatrixIdBadges() {
    if (matrixObserver) {
      matrixObserver.disconnect();
      matrixObserver = null;
    }
    window.removeEventListener('popstate', scheduleMatrixScan);
    if (matrixScanTimer) {
      clearTimeout(matrixScanTimer);
      matrixScanTimer = null;
    }
    removeMatrixBadges();
  }

  function scheduleMatrixScan() {
    if (matrixScanTimer) return;
    matrixScanTimer = setTimeout(() => {
      matrixScanTimer = null;
      scanMatrixIds();
    }, 120);
  }

  function isMatrixPage() {
    return MATRIX_PATH_RE.test(window.location.pathname);
  }

  function scanMatrixIds() {
    if (!isMatrixPage()) {
      removeMatrixBadges();
      return;
    }

    scanMatrixCards();   // 列表：矩阵 ID
    scanMatrixTitle();   // 详情：顶部当前矩阵 ID
    scanMatrixTable();   // 详情数据表格：列 ID / 行 ID
    scanMatrixFields();  // 字段维护：字段 ID（等同于列 ID）
  }

  function scanMatrixCards() {
    for (const cfg of MATRIX_CARD_SELECTORS) {
      const cards = document.querySelectorAll(cfg.card);
      for (const card of cards) {
        const nameEl = card.querySelector(cfg.name);
        if (!nameEl) continue;

        const name = nameEl.getAttribute('title') || nameEl.textContent.trim();
        const badge = nameEl.querySelector(':scope > .' + BADGE_CLASS);
        if (badge && badge.dataset.matrixId) {
          // 卡片已打标时也要补缓存：SPA 切换后标题栏要靠它显示当前矩阵 ID
          if (name) matrixIdByName.set(name, badge.dataset.matrixId);
          continue;
        }

        const id = findMatrixId(card);
        if (!id) {
          if (!warnedNoFiber) {
            warnedNoFiber = true;
            console.warn('[E10 Helper] 未能读取矩阵 ID（页面结构可能已变化）');
          }
          continue;
        }
        if (name) matrixIdByName.set(name, id);
        renderIdBadge(nameEl, id, 'ID: ', '');
      }
    }
  }

  /** 详情页顶部：显示当前矩阵 ID */
  function scanMatrixTitle() {
    for (const selector of MATRIX_TITLE_SELECTORS) {
      const title = document.querySelector(selector);
      if (!title) continue;

      const named = [...title.querySelectorAll('span[title]')];
      const nameEl = named[named.length - 1];
      const name = nameEl && nameEl.getAttribute('title');
      const id = name && matrixIdByName.get(name);
      if (!id) continue;

      renderIdBadge(title, id, '矩阵 ID: ', TITLE_BADGE_CLASS);
    }
  }

  /**
   * 数据维护表格：
   * - 列 ID 在 <th data-index>，跳过 selection-column / table-index 等伪列
   * - 行 ID 在 <tr data-id>，标签放在该行最宽的数据单元格里
   */
  function scanMatrixTable() {
    for (const table of document.querySelectorAll('table.ui-table-grid-table')) {
      for (const th of table.querySelectorAll('th[data-index]')) {
        const id = th.getAttribute('data-index');
        if (id && NUMERIC_ID_RE.test(id)) {
          renderIdBadge(th, id, '列 ID: ', CELL_BADGE_CLASS);
        }
      }

      for (const tr of table.querySelectorAll('tr[data-id]')) {
        const id = tr.getAttribute('data-id');
        const cell = pickRowCell(tr);
        if (id && cell) {
          renderIdBadge(cell, id, '行 ID: ', CELL_BADGE_CLASS);
        }
      }
    }
  }

  function pickRowCell(tr) {
    const cells = [...tr.querySelectorAll(':scope > td')];
    return cells.find((td) =>
      !td.classList.contains('ui-table-grid-td-selection') &&
      td.getBoundingClientRect().width >= 150
    ) || cells[0];
  }

  /** 字段维护：人员矩阵字段行的 data-id；条件矩阵字段弹窗从 fiber 取字段 ID */
  function scanMatrixFields() {
    for (const item of document.querySelectorAll('.weapp-hrm-matrix-setting-content-data-maintain-data-field-item')) {
      const holder = item.closest('[data-id]');
      const id = holder && holder.getAttribute('data-id');
      if (id && NUMERIC_ID_RE.test(id)) {
        renderIdBadge(item, id, '字段 ID: ', CELL_BADGE_CLASS);
      }
    }

    for (const item of document.querySelectorAll('.weapp-hrm-condition-matrix-field-setting-content-list-item')) {
      const header = item.querySelector('.weapp-hrm-condition-matrix-field-setting-content-list-item-header');
      if (!header) continue;
      const id = findMatrixId(header);
      if (id) renderIdBadge(header, id, 'ID: ', CELL_BADGE_CLASS);
    }
  }

  /**
   * 从卡片 / 字段项 DOM 对应的 React fiber 往上找到列表项的 data.id。
   * 比按名称匹配接口数据可靠：矩阵重名、分页、筛选都不会串号。
   */
  function findMatrixId(el) {
    const fiberKey = Object.keys(el).find((k) =>
      k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
    );
    if (!fiberKey) return null;

    let fiber = el[fiberKey];
    for (let i = 0; fiber && i < 15; i++, fiber = fiber.return) {
      const props = fiber.memoizedProps;
      const data = props && props.data;
      if (data && typeof data === 'object' && !Array.isArray(data) &&
          data.id != null && typeof data.name === 'string') {
        return String(data.id);
      }
    }
    return null;
  }

  /** 统一的 ID 标签：可点击复制，重复扫描不会重复写入 */
  function renderIdBadge(container, id, label, variant) {
    let badge = container.querySelector(':scope > .' + BADGE_CLASS);
    if (!badge) {
      badge = document.createElement('span');
      badge.className = BADGE_CLASS + (variant ? ' ' + variant : '');
      badge.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        copyMatrixId(badge, id);
      });
      container.appendChild(badge);
    }

    if (badge.dataset.matrixId === id) return;
    badge.dataset.matrixId = id;
    badge.textContent = label + id;
    badge.title = '点击复制：' + id;
    container.setAttribute('data-e10-matrix-id', id);

    // 表格 / 字段项里的标签用绝对定位，不参与文档流，不改表格行高
    if (variant === CELL_BADGE_CLASS && getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }
  }

  function copyMatrixId(badge, id) {
    const done = () => {
      badge.classList.add(COPIED_CLASS);
      clearTimeout(badge._e10CopiedTimer);
      badge._e10CopiedTimer = setTimeout(() => badge.classList.remove(COPIED_CLASS), 1200);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(id).then(done).catch(() => {
        fallbackCopy(id);
        done();
      });
    } else {
      fallbackCopy(id);
      done();
    }
  }

  function fallbackCopy(text) {
    const input = document.createElement('textarea');
    input.value = text;
    input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(input);
    input.select();
    try {
      document.execCommand('copy');
    } catch (err) {
      // 忽略：用户仍可手动选中 ID 文本
    }
    input.remove();
  }

  function removeMatrixBadges() {
    document.querySelectorAll('.' + BADGE_CLASS).forEach((el) => el.remove());
    document.querySelectorAll('[data-e10-matrix-id]').forEach((el) => {
      el.removeAttribute('data-e10-matrix-id');
    });
  }

  // --- 测试数据管理：恢复测试 ---

  function startWorkflowTestRestore() {
    workflowTestRestoreEnabled = true;
    if (workflowTestObserver) return;

    workflowTestObserver = new MutationObserver(scheduleWorkflowTestScan);
    workflowTestObserver.observe(document.documentElement, {
      childList: true,
      subtree: true
    });
    window.addEventListener('popstate', scheduleWorkflowTestScan);

    scanWorkflowTestRestore();
  }

  function loadWorkflowTestOptions() {
    if (workflowTestOptionsLoaded) return;
    workflowTestOptionsLoaded = true;
    try {
      const raw = window.localStorage.getItem(RESTORE_TEST_OPTIONS_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        workflowTestOptions = normalizeWorkflowTestOptions(saved);
      }
    } catch (err) {
      console.warn('[E10 Helper] 读取恢复测试选项失败，已使用默认选项', err);
    }
  }

  function saveWorkflowTestOptions(options) {
    workflowTestOptions = normalizeWorkflowTestOptions(options);
    try {
      window.localStorage.setItem(
        RESTORE_TEST_OPTIONS_STORAGE_KEY,
        JSON.stringify(workflowTestOptions)
      );
    } catch (err) {
      console.warn('[E10 Helper] 保存恢复测试选项失败', err);
    }
    scanWorkflowTestRestore();
  }

  function normalizeWorkflowTestOptions(options) {
    const normalized = { ...DEFAULT_RESTORE_TEST_OPTIONS };
    for (const key of Object.keys(DEFAULT_RESTORE_TEST_OPTIONS)) {
      if (key === 'originMode') {
        if (options?.originMode === 'mobile') normalized.originMode = 'mobile';
        continue;
      }
      if (typeof options?.[key] === 'boolean') normalized[key] = options[key];
    }
    if (normalized.triggerExtraOperation && !normalized.executeFM && !normalized.executeActionFlow) {
      normalized.executeFM = true;
    }
    return normalized;
  }

  function restoreOptionSummary() {
    const enabled = [];
    if (workflowTestOptions.validateField) enabled.push('校验必填字段');
    if (workflowTestOptions.triggerExtraOperation) {
      const actions = [];
      if (workflowTestOptions.executeFM) actions.push('字段赋值');
      if (workflowTestOptions.executeActionFlow) actions.push('动作流');
      enabled.push(`附加操作(${actions.join('+')})`);
    }
    if (workflowTestOptions.testTriSubReq) enabled.push('触发子流程');
    const mode = workflowTestOptions.originMode === 'mobile' ? '移动端' : 'PC端';
    return `${enabled.length ? enabled.join('、') : '最小测试'} · ${mode}`;
  }

  function stopWorkflowTestRestore() {
    workflowTestRestoreEnabled = false;
    if (workflowTestObserver) {
      workflowTestObserver.disconnect();
      workflowTestObserver = null;
    }
    window.removeEventListener('popstate', scheduleWorkflowTestScan);
    if (workflowTestScanTimer) {
      clearTimeout(workflowTestScanTimer);
      workflowTestScanTimer = null;
    }
    removeWorkflowTestRestoreButtons();
    closeRestoreTestPanel();
  }

  function scheduleWorkflowTestScan() {
    if (workflowTestScanTimer) return;
    workflowTestScanTimer = setTimeout(() => {
      workflowTestScanTimer = null;
      scanWorkflowTestRestore();
    }, 120);
  }

  function scanWorkflowTestRestore() {
    if (!workflowTestRestoreEnabled || !WORKFLOW_TEST_LIST_PATH_RE.test(window.location.pathname)) {
      removeWorkflowTestRestoreButtons();
      closeRestoreTestPanel();
      return;
    }
    if (restoreTestPanel && restoreTestPanel._anchorButton && !restoreTestPanel._anchorButton.isConnected) {
      closeRestoreTestPanel({ restoreFocus: false });
    }

    for (const row of document.querySelectorAll('tr[data-id]')) {
      const data = findWorkflowTestRowData(row);
      if (!data) {
        if (!warnedNoWorkflowTestFiber) {
          warnedNoWorkflowTestFiber = true;
          console.warn('[E10 Helper] 未能读取流程测试数据（页面结构可能已变化）');
        }
        continue;
      }

      const requestId = String(data.requestId || row.getAttribute('data-id') || '');
      const workflowId = String(data.workflowId || '');
      const creatorId = String(data.creator?.userId || data.creator?.id || '');
      if (!requestId || !workflowId || !creatorId) continue;

      const cell = row.querySelector('td.ui-table-grid-th-operate') || row.lastElementChild;
      if (!cell) continue;

      let button = cell.querySelector(':scope > .' + RESTORE_TEST_BUTTON_CLASS);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = RESTORE_TEST_BUTTON_CLASS;
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-expanded', 'false');
        button.innerHTML = RESTORE_TEST_TRIGGER_ICON + '<span class="e10-helper-workflowtest-restore-text">恢复</span>';
        button.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          openRestoreTestPanel(button);
        });
        cell.insertBefore(button, cell.firstChild);
      }

      const seed = { requestId, workflowId, creatorId };
      const restoreUrl = buildWorkflowTestRestoreUrl(seed);
      const seedKey = JSON.stringify(seed);
      if (button.dataset.seed !== seedKey) {
        button.dataset.seed = seedKey;
        button.dataset.restoreUrl = restoreUrl;
        button.dataset.requestId = requestId;
        button.dataset.workflowId = workflowId;
        button.dataset.creatorId = creatorId;
      }
      button.dataset.restoreUrl = restoreUrl;
      button.title = `恢复测试：${restoreOptionSummary()}\n点击修改选项并恢复`;
    }
  }

  function findWorkflowTestRowData(row) {
    const fiberKey = Object.keys(row).find((key) =>
      key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')
    );
    if (!fiberKey) return null;

    let fiber = row[fiberKey];
    for (let i = 0; fiber && i < 12; i++, fiber = fiber.return) {
      const data = fiber.memoizedProps?.data;
      if (data && typeof data === 'object' && data.requestId && data.workflowId) {
        return data;
      }
    }
    return null;
  }

  function buildWorkflowTestRestoreUrl({ requestId, workflowId, creatorId }) {
    const url = new URL('/sp/workflow/flowtest', window.location.origin);
    url.searchParams.set('workflowId', workflowId);
    url.searchParams.set('requestId', requestId);
    url.searchParams.set('lastRequestId', requestId);
    url.searchParams.set('creatorId', creatorId);
    url.searchParams.set('originMode', workflowTestOptions.originMode === 'mobile' ? 'mobile' : 'pc');

    url.searchParams.set('validateField', workflowTestOptions.validateField ? 'true' : 'false');
    url.searchParams.set(
      'triggerExtraOperation',
      workflowTestOptions.triggerExtraOperation ? 'true' : 'false'
    );
    url.searchParams.set('testTriSubReq', workflowTestOptions.testTriSubReq ? 'true' : 'false');
    if (workflowTestOptions.triggerExtraOperation) {
      url.searchParams.set('executeFM', workflowTestOptions.executeFM ? 'true' : 'false');
      url.searchParams.set(
        'executeActionFlow',
        workflowTestOptions.executeActionFlow ? 'true' : 'false'
      );
    }

    const current = new URL(window.location.href);
    if (current.searchParams.has('wea_link_keep_show_console')) {
      url.searchParams.set(
        'wea_link_keep_show_console',
        current.searchParams.get('wea_link_keep_show_console')
      );
    }
    return url.toString();
  }

  function openRestoreTestPanel(button) {
    loadWorkflowTestOptions();
    const seed = { requestId: button.dataset.requestId, workflowId: button.dataset.workflowId, creatorId: button.dataset.creatorId };
    if (!seed.requestId || !seed.workflowId || !seed.creatorId) return;

    const existing = document.querySelector('.' + RESTORE_TEST_PANEL_CLASS);
    if (existing && restoreTestPanelSeed && seedMatches(restoreTestPanelSeed, seed)) {
      closeRestoreTestPanel();
      return;
    }
    closeRestoreTestPanel();

    const panel = document.createElement('div');
    panel.className = RESTORE_TEST_PANEL_CLASS;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '恢复测试选项');
    panel.tabIndex = -1;

    const head = document.createElement('div');
    head.className = 'e10-helper-workflowtest-restore-head';
    const heading = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'e10-helper-workflowtest-restore-title';
    title.textContent = '恢复测试';
    const subtitle = document.createElement('div');
    subtitle.className = 'e10-helper-workflowtest-restore-subtitle';
    subtitle.textContent = '在新标签页打开，并记住本次选项';
    heading.append(title, subtitle);
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'e10-helper-workflowtest-restore-close';
    closeButton.setAttribute('aria-label', '关闭');
    closeButton.title = '关闭';
    closeButton.innerHTML = RESTORE_TEST_CLOSE_ICON;
    closeButton.addEventListener('click', () => closeRestoreTestPanel());
    head.append(heading, closeButton);

    const body = document.createElement('div');
    body.className = 'e10-helper-workflowtest-restore-body';

    const validateRow = createRestoreSwitchRow(
      'validateField',
      '校验必填字段',
      workflowTestOptions.validateField
    );
    body.append(validateRow.row);

    const triggerRow = createRestoreSwitchRow(
      'triggerExtraOperation',
      '触发节点/出口附加操作',
      workflowTestOptions.triggerExtraOperation
    );
    const childOptions = document.createElement('div');
    childOptions.className = 'e10-helper-workflowtest-restore-children';
    const executeFM = createRestoreCheckItem('executeFM', '字段赋值', workflowTestOptions.executeFM);
    const executeActionFlow = createRestoreCheckItem(
      'executeActionFlow',
      '动作流',
      workflowTestOptions.executeActionFlow
    );
    childOptions.append(executeFM.label, executeActionFlow.label);
    body.append(triggerRow.row, childOptions);

    const testTriSubReqRow = createRestoreSwitchRow(
      'testTriSubReq',
      '触发子流程',
      workflowTestOptions.testTriSubReq,
      '仅流程配置了子流程时生效'
    );
    body.append(testTriSubReqRow.row);

    const divider = document.createElement('div');
    divider.className = 'e10-helper-workflowtest-restore-divider';
    body.append(divider);

    const modeRow = document.createElement('div');
    modeRow.className = 'e10-helper-workflowtest-restore-mode-row';
    const modeLabel = document.createElement('span');
    modeLabel.className = 'e10-helper-workflowtest-restore-label';
    modeLabel.textContent = '终端模式';
    const segmented = document.createElement('span');
    segmented.className = 'e10-helper-workflowtest-restore-segmented';
    segmented.setAttribute('role', 'group');
    segmented.setAttribute('aria-label', '终端模式');
    segmented.dataset.optionKey = 'originMode';
    let selectedMode = workflowTestOptions.originMode === 'mobile' ? 'mobile' : 'pc';
    const modeButtons = [];
    const setMode = (mode) => {
      selectedMode = mode === 'mobile' ? 'mobile' : 'pc';
      for (const modeButton of modeButtons) {
        const active = modeButton.dataset.value === selectedMode;
        modeButton.classList.toggle('is-active', active);
        modeButton.setAttribute('aria-pressed', String(active));
      }
    };
    for (const mode of [{ value: 'pc', text: 'PC端' }, { value: 'mobile', text: '移动端' }]) {
      const modeButton = document.createElement('button');
      modeButton.type = 'button';
      modeButton.textContent = mode.text;
      modeButton.dataset.value = mode.value;
      modeButton.classList.toggle('is-active', selectedMode === mode.value);
      modeButton.setAttribute('aria-pressed', String(selectedMode === mode.value));
      modeButton.addEventListener('click', () => setMode(mode.value));
      modeButtons.push(modeButton);
      segmented.append(modeButton);
    }
    modeRow.append(modeLabel, segmented);
    body.append(modeRow);

    const triggerInput = triggerRow.input;
    const childInputs = [executeFM.input, executeActionFlow.input];
    const syncTriggerChildren = () => {
      const enabled = triggerInput.checked;
      for (const input of childInputs) input.disabled = !enabled;
      childOptions.classList.toggle('is-disabled', !enabled);
      if (enabled && childInputs.every((input) => !input.checked)) {
        childInputs[0].checked = true;
      }
    };
    const keepOneChildChecked = (event) => {
      if (triggerInput.checked && childInputs.every((input) => !input.checked)) {
        event.target.checked = true;
      }
    };
    triggerInput.addEventListener('change', syncTriggerChildren);
    for (const input of childInputs) input.addEventListener('change', keepOneChildChecked);
    syncTriggerChildren();

    const foot = document.createElement('div');
    foot.className = 'e10-helper-workflowtest-restore-foot';
    const resetButton = document.createElement('button');
    resetButton.type = 'button';
    resetButton.className = 'e10-helper-workflowtest-restore-reset';
    resetButton.textContent = '恢复默认';
    resetButton.title = '恢复为默认测试选项';
    resetButton.addEventListener('click', () => {
      const defaults = normalizeWorkflowTestOptions(DEFAULT_RESTORE_TEST_OPTIONS);
      validateRow.input.checked = defaults.validateField;
      triggerInput.checked = defaults.triggerExtraOperation;
      executeFM.input.checked = defaults.executeFM;
      executeActionFlow.input.checked = defaults.executeActionFlow;
      testTriSubReqRow.input.checked = defaults.testTriSubReq;
      setMode(defaults.originMode);
      syncTriggerChildren();
    });

    const actions = document.createElement('div');
    actions.className = 'e10-helper-workflowtest-restore-actions';
    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.className = 'e10-helper-workflowtest-restore-cancel';
    cancelButton.textContent = '取消';
    cancelButton.addEventListener('click', () => closeRestoreTestPanel());

    const confirmButton = document.createElement('button');
    confirmButton.type = 'button';
    confirmButton.className = 'e10-helper-workflowtest-restore-confirm';
    confirmButton.textContent = '恢复测试';
    confirmButton.addEventListener('click', () => {
      const selected = {
        validateField: validateRow.input.checked,
        triggerExtraOperation: triggerInput.checked,
        executeFM: executeFM.input.checked,
        executeActionFlow: executeActionFlow.input.checked,
        testTriSubReq: testTriSubReqRow.input.checked,
        originMode: selectedMode
      };
      saveWorkflowTestOptions(selected);
      const url = buildWorkflowTestRestoreUrl(seed);
      closeRestoreTestPanel({ restoreFocus: false });
      window.open(url, '_blank', 'noopener,noreferrer');
    });
    actions.append(cancelButton, confirmButton);
    foot.append(resetButton, actions);

    panel.append(head, body, foot);
    document.body.append(panel);
    restoreTestPanel = panel;
    restoreTestPanelSeed = seed;
    panel._anchorButton = button;
    panel._onKeydown = onRestoreTestPanelKeydown;

    button.classList.add('is-open');
    button.setAttribute('aria-expanded', 'true');

    positionRestoreTestPanel(panel, button);
    document.addEventListener('keydown', panel._onKeydown, true);
    window.addEventListener('scroll', onRestoreTestPanelViewportChange, true);
    window.addEventListener('resize', onRestoreTestPanelViewportChange);
    setTimeout(() => document.addEventListener('mousedown', onRestoreTestPanelOutside, true), 0);
    panel.focus({ preventScroll: true });
  }

  function createRestoreSwitchRow(key, label, checked, helperText) {
    const row = document.createElement('label');
    row.className = 'e10-helper-workflowtest-restore-row';
    row.title = restoreOptionDescription(key);

    const textWrap = document.createElement('span');
    textWrap.className = 'e10-helper-workflowtest-restore-row-text';
    const labelEl = document.createElement('span');
    labelEl.className = 'e10-helper-workflowtest-restore-label';
    labelEl.textContent = label;
    textWrap.append(labelEl);
    if (helperText) {
      const helper = document.createElement('span');
      helper.className = 'e10-helper-workflowtest-restore-helper';
      helper.textContent = helperText;
      textWrap.append(helper);
    }

    const switchEl = document.createElement('span');
    switchEl.className = 'e10-helper-workflowtest-restore-switch';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!checked;
    input.dataset.optionKey = key;
    const track = document.createElement('span');
    track.className = 'e10-helper-workflowtest-restore-track';
    switchEl.append(input, track);
    row.append(textWrap, switchEl);
    return { row, input };
  }

  function createRestoreCheckItem(key, label, checked) {
    const labelEl = document.createElement('label');
    labelEl.className = 'e10-helper-workflowtest-restore-check';
    labelEl.title = restoreOptionDescription(key);
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!checked;
    input.dataset.optionKey = key;
    const box = document.createElement('span');
    box.className = 'e10-helper-workflowtest-restore-box';
    box.innerHTML = RESTORE_TEST_CHECK_ICON;
    const text = document.createElement('span');
    text.textContent = label;
    labelEl.append(input, box, text);
    return { label: labelEl, input };
  }

  function seedMatches(left, right) {
    return left.requestId === right.requestId
      && left.workflowId === right.workflowId
      && left.creatorId === right.creatorId;
  }

  function positionRestoreTestPanel(panel, button) {
    const rect = button.getBoundingClientRect();
    const margin = 8;
    const gap = 8;
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const maxLeft = Math.max(margin, window.innerWidth - width - margin);
    const left = Math.min(Math.max(margin, rect.right - width), maxLeft);
    let placement = 'bottom';
    let top = rect.bottom + gap;
    if (top + height > window.innerHeight - margin) {
      const aboveTop = rect.top - gap - height;
      if (aboveTop >= margin) {
        top = aboveTop;
        placement = 'top';
      } else {
        top = Math.max(margin, window.innerHeight - height - margin);
      }
    }
    panel.dataset.placement = placement;
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    const buttonCenter = rect.left + rect.width / 2;
    const arrowX = Math.min(Math.max(14, buttonCenter - left), Math.max(14, width - 14));
    panel.style.setProperty('--e10-restore-arrow-x', `${Math.round(arrowX)}px`);
  }

  function isRestoreTestAnchorVisible(anchor) {
    const rect = anchor.getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) {
      return false;
    }
    const scroller = anchor.closest('.ui-table-grid-body');
    if (scroller) {
      const scrollerRect = scroller.getBoundingClientRect();
      if (rect.bottom <= scrollerRect.top || rect.top >= scrollerRect.bottom) return false;
    }
    return true;
  }

  function onRestoreTestPanelViewportChange() {
    if (!restoreTestPanel || restoreTestPanelPositionRaf) return;
    restoreTestPanelPositionRaf = requestAnimationFrame(() => {
      restoreTestPanelPositionRaf = null;
      if (!restoreTestPanel) return;
      const anchor = restoreTestPanel._anchorButton;
      if (!anchor || !anchor.isConnected || !isRestoreTestAnchorVisible(anchor)) {
        closeRestoreTestPanel({ restoreFocus: false });
        return;
      }
      positionRestoreTestPanel(restoreTestPanel, anchor);
    });
  }

  function onRestoreTestPanelKeydown(event) {
    if (!restoreTestPanel) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeRestoreTestPanel();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = [...restoreTestPanel.querySelectorAll('button:not(:disabled), input:not(:disabled)')]
      .filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || active === restoreTestPanel) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function onRestoreTestPanelOutside(event) {
    if (!restoreTestPanel) return;
    const anchor = restoreTestPanel._anchorButton;
    if (anchor && (anchor === event.target || anchor.contains(event.target))) return;
    if (!restoreTestPanel.contains(event.target)) {
      closeRestoreTestPanel({ restoreFocus: false });
    }
  }

  function closeRestoreTestPanel(options) {
    const panel = restoreTestPanel;
    const restoreFocus = options?.restoreFocus !== false;
    const anchor = panel?._anchorButton;
    if (anchor) {
      anchor.classList.remove('is-open');
      anchor.setAttribute('aria-expanded', 'false');
      if (restoreFocus && anchor.isConnected) anchor.focus({ preventScroll: true });
    }
    if (panel?._onKeydown) {
      document.removeEventListener('keydown', panel._onKeydown, true);
    }
    window.removeEventListener('scroll', onRestoreTestPanelViewportChange, true);
    window.removeEventListener('resize', onRestoreTestPanelViewportChange);
    if (restoreTestPanelPositionRaf) {
      cancelAnimationFrame(restoreTestPanelPositionRaf);
      restoreTestPanelPositionRaf = null;
    }
    if (panel) panel.remove();
    restoreTestPanel = null;
    restoreTestPanelSeed = null;
    document.removeEventListener('mousedown', onRestoreTestPanelOutside, true);
  }

  function restoreOptionDescription(key) {
    const descriptions = {
      validateField: '提交表单时是否校验必填字段；默认开启。',
      triggerExtraOperation: '总开关；关闭时不执行字段赋值和动作流，也不会在恢复链接中带对应子参数。',
      testTriSubReq: '仅流程配置了子流程时生效；开启后测试流转可能创建子流程，默认关闭。',
      executeFM: '节点/出口的字段赋值附加操作，需先开启父开关。',
      executeActionFlow: '节点/出口的动作流附加操作，需先开启父开关；流程未绑定 e-builder 表单时可能不可见。',
      originMode: '选择流程表单打开的终端模式；默认 PC 端。'
    };
    return descriptions[key] || '';
  }

  function removeWorkflowTestRestoreButtons() {
    document.querySelectorAll('.' + RESTORE_TEST_BUTTON_CLASS).forEach((el) => el.remove());
  }
})();
