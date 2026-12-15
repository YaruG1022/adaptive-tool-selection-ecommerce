(() => {
  'use strict';

  const i18n = globalThis.signalI18n;
  const research = globalThis.LittleSignalResearchView;
  const seedLimit = 2 ** 31 - 1;
  const terminal = run => run.status === 'completed' || run.status === 'failed';
  const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

  function setPair(node, [zh, en]) {
    if (node.dataset.i18nZh !== zh || node.dataset.i18nEn !== en) i18n.setText(node, zh, en);
  }

  function add(parent, tag, {label, className, data, id} = {}) {
    const node = document.createElement(tag);
    if (label) setPair(node, label);
    if (className) node.className = className;
    if (data) node.setAttribute(data, '');
    if (id) node.id = id;
    parent.append(node);
    return node;
  }

  function labeled(parent, label, tag, data) {
    const field = add(parent, 'label');
    add(field, 'span', {label});
    return add(field, tag, {data});
  }

  function button(parent, label, data, primary = false) {
    const node = add(parent, 'button', {label, data, className: primary ? 'sw-primary' : 'sw-secondary'});
    node.type = 'button';
    return node;
  }

  function replaceOptions(select, entries) {
    const previous = select.value;
    const options = entries.map(({value, label}) => {
      const option = document.createElement('option');
      option.value = value;
      i18n.setText(option, ...label);
      return option;
    });
    select.replaceChildren(...options);
    if (entries.some(entry => entry.value === previous)) select.value = previous;
  }

  function mount(root, app) {
    const web = globalThis.LittleSignalWeb;
    const shop = root.querySelector('[data-screen="shop"]');
    const replay = root.querySelector('[data-screen="replay"]');
    const panel = document.createElement('section');
    panel.className = 'sw-agent-panel';
    panel.setAttribute('aria-labelledby', 'sw-agent-heading');
    shop.prepend(panel);
    const panelHeader = add(panel, 'header', {className:'sw-agent-panel-heading'});
    const introduction = add(panelHeader, 'div');
    add(introduction, 'h3', {id:'sw-agent-heading', label:['智能体经营', 'Agent operations']});
    add(introduction, 'p', {className:'sw-agent-intro', label:[
      '回放 90 天经营记录，观察智能体何时付费购买市场信息。', 'Replay a 90-day run to see when the agent pays for market information.',
    ]});
    const watchArchive = button(panelHeader, ['观看智能体决策', 'Watch agent decisions'], 'data-agent-watch', true);
    const goLab = button(panelHeader, ['前往研究台训练或导入', 'Open Research Lab'], 'data-agent-import', true);
    goLab.hidden = true;
    const archiveStatus = add(panel, 'p', {className:'sw-agent-note'});
    archiveStatus.setAttribute('role', 'status');

    const options = add(panel, 'div', {className:'sw-agent-options'});
    const live = add(options, 'details');
    add(live, 'summary', {label:['新市场实时推理', 'Run live inference'], data:'data-agent-new-market'});
    const launch = add(live, 'form', {className:'sw-agent-fields'});
    const seed = labeled(launch, ['市场随机种子', 'Market seed'], 'input', 'data-agent-seed');
    Object.assign(seed, {type:'number', min:'0', max:String(seedLimit), step:'1', value:'3001', required:true});
    const runAgent = button(launch, ['启动实时推理', 'Run agent'], 'data-agent-run');
    runAgent.type = 'submit';
    const launchStatus = add(live, 'p', {className:'sw-agent-note', data:'data-agent-launch-status'});
    launchStatus.setAttribute('role', 'status');

    const history = add(options, 'details');
    add(history, 'summary', {label:['切换经营记录', 'Switch operating records'], data:'data-agent-records'});
    const loadFields = add(history, 'div', {className:'sw-agent-fields'});
    const formalRuns = labeled(loadFields, ['服务器评估记录', 'Server evaluations'], 'select', 'data-agent-formal');
    const loadFormal = button(loadFields, ['载入并回放', 'Open evaluation'], 'data-agent-load-formal');
    loadFields.hidden = true;
    const archivedFields = add(history, 'div', {className:'sw-agent-fields'});
    const archiveRecords = labeled(archivedFields, ['当前已载入的评估回合', 'Loaded evaluation episode'], 'select', 'data-agent-record');
    const openArchive = button(archivedFields, ['回放该回合', 'Open record'], 'data-agent-open-record');
    const saved = add(history, 'div', {className:'sw-agent-fields'});
    const savedRuns = labeled(saved, ['已保存的实时推理', 'Saved live inference'], 'select', 'data-agent-history');
    const openLive = button(saved, ['打开实时记录', 'Open run'], 'data-agent-open-live');
    saved.hidden = true;
    const historyEmpty = add(history, 'p', {className:'sw-agent-note', label:[
      '尚未载入记录。请先前往「研究台」训练模型或导入评估 JSON 文件。', 'No records loaded yet. Train a model or import an evaluation JSON in Research Lab first.',
    ]});
    const manual = button(options, ['手动试玩', 'Try manual play'], 'data-agent-manual');

    const viewer = add(shop, 'div', {className:'sw-agent-workspace', data:'data-agent-workspace'});
    panel.after(viewer);
    const animation = replay.querySelector('.sw-replay-layout');
    const viewControls = document.createElement('div');
    viewControls.className = 'sw-agent-view-controls';
    viewControls.hidden = true;
    replay.querySelector('.sw-replay-toolbar').before(viewControls);
    const backToShop = button(viewControls, ['返回仓库', 'Back to Warehouse'], 'data-agent-back');
    const modeGroup = add(viewControls, 'div', {className:'sw-agent-view-toggle'});
    modeGroup.setAttribute('role', 'group');
    modeGroup.setAttribute('aria-labelledby', 'sw-agent-display-label');
    add(modeGroup, 'span', {id:'sw-agent-display-label', label:['经营视图', 'Run view']});
    const animationMode = button(modeGroup, ['动画视图', 'Animation'], 'data-agent-animation');
    const dataMode = button(modeGroup, ['数据视图', 'Data'], 'data-agent-data');
    const dataPanel = document.createElement('section');
    dataPanel.hidden = true;
    dataPanel.setAttribute('data-agent-data-panel', '');
    dataPanel.id = 'sw-agent-data-panel';
    animation.id = 'sw-agent-animation-panel';
    animationMode.setAttribute('aria-controls', animation.id);
    dataMode.setAttribute('aria-controls', dataPanel.id);
    animation.after(dataPanel);
    const dashboard = globalThis.LittleSignalWarehouseData.mount(dataPanel, {selectDay: index => {
      const record = app.record();
      if (record) openRecord(record.id, index);
    }});

    const playback = document.createElement('div');
    playback.className = 'sw-agent-live-playback';
    playback.setAttribute('data-agent-live-playback', '');
    playback.hidden = true;
    animation.before(playback);
    const playbackText = add(playback, 'div');
    const selectedDay = add(playbackText, 'p', {data:'data-agent-day-summary'});
    const liveStatus = add(playbackText, 'p', {data:'data-agent-live-status'});
    liveStatus.setAttribute('role', 'status');
    const liveSummary = add(playbackText, 'p', {className:'sw-agent-note', data:'data-agent-live-summary'});
    const playbackButtons = add(playback, 'div', {className:'sw-agent-fields'});
    const followButton = button(playbackButtons, ['连续播放', 'Play continuously'], 'data-agent-follow');
    const lastDayButton = button(playbackButtons, ['查看最新一天', 'Go to latest day'], 'data-agent-last-day');

    const detail = replay.querySelector('[data-replay-decision]');
    const trace = add(detail, 'ol', {className:'sw-agent-trace', data:'data-agent-decision'});
    detail.querySelector('summary').after(trace);
    trace.hidden = true;
    const traceBodies = {};
    for (const [key, label] of [
      ['observation', ['决策前的观察', 'Before the decision']],
      ['action', ['策略选择', 'Policy choice']],
      ['outcome', ['经营结果', 'Business outcome']],
    ]) {
      const step = add(trace, 'li');
      step.dataset.step = key;
      add(step, 'h4', {label});
      traceBodies[key] = add(step, 'p');
    }

    let archiveMarker = null;
    let archives = [];
    let catalog = null;
    let evaluations = [];
    let loadedEvaluation = null;
    let wasLanding = false;
    let mode = 'animation';
    let archivePlayback = null;
    let selection = null;
    let loadingArchive = false;
    let evaluationError = false;
    let starting = false;
    let pendingPlayback = false;
    let catalogFailure = false;
    let catalogRequest = null;

    function openWarehouseDay(id, index) {
      const wasEmbedded = app.state().inWarehouse;
      const opened = app.openDay(id, index, {warehouse:viewer});
      if (opened && !wasEmbedded) viewer.scrollIntoView({block:'start'});
      return opened;
    }

    function preferredArchive() {
      return archives.find(run => run.episode.controller_id === 'dqn') ?? archives[0];
    }

    function renderArchives() {
      const current = app.archives();
      const marker = current[0];
      if (marker === archiveMarker) return;
      archiveMarker = marker;
      archives = current;
      replaceOptions(archiveRecords, archives.map(run => ({
        value:run.id, label:research.seriesLabel(run.episode),
      })));
      archiveRecords.value = preferredArchive()?.id ?? '';
    }

    function renderCatalog() {
      const runs = catalog?.runs ?? [];
      evaluations = runs.filter(run => run.kind === 'training' && run.status === 'completed' && run.bundle_url);
      const past = runs.filter(run => run.kind === 'live');
      replaceOptions(formalRuns, evaluations.map(run => ({
        value:run.id, label:[`评估 ${run.id.slice(0, 8)}`, `Evaluation ${run.id.slice(0, 8)}`],
      })));
      replaceOptions(savedRuns, past.map(run => ({
        value:run.id, label:[`市场 ${run.market_seed} · ${run.id.slice(0, 8)}`, `Market ${run.market_seed} · ${run.id.slice(0, 8)}`],
      })));
      loadFields.hidden = !evaluations.length;
      saved.hidden = !past.length;
    }

    async function refreshCatalog() {
      if (!web?.isAvailable) return;
      if (!catalogRequest) {
        catalogRequest = web.list().then(result => {
          catalog = result;
          catalogFailure = false;
          renderCatalog();
        }).catch(() => {
          catalogFailure = true;
        }).finally(() => {
          catalogRequest = null;
          if (!selection && !starting) {
            if (catalogFailure) setPair(launchStatus, ['未连接本地 Python 服务，无法运行实时推理。', 'Local Python service unavailable; live inference requires the server.']);
            else if (catalog?.live_available) setPair(launchStatus, ['输入随机种子，使用最新训练模型实时模拟 90 天经营。', 'Enter a market seed to run a live 90-day simulation with the latest trained model.']);
            else setPair(launchStatus, ['请先在「研究台」完成一次模型训练，再运行实时推理。', 'Complete a training run in Research Lab before running live inference.']);
          }
          update();
        });
      }
      return catalogRequest;
    }

    function activePlayback(state) {
      if (state.view !== 'replay' || !state.inWarehouse) return null;
      if (selection?.recordId === state.recordId) return selection;
      const record = app.record();
      if (!record?.episode) return null;
      if (archivePlayback?.record !== record) {
        archivePlayback = {
          record, recordId:record.id, dayCount:record.records.length, played:state.dayIndex,
          revealed:0, following:false,
        };
      }
      return archivePlayback;
    }

    function canReplayFromStart(state, active) {
      return state.dayIndex === active.dayCount - 1 && (!active.run || terminal(active.run) || active.error);
    }

    function renderPlayback(state, active) {
      const day = active ? app.record()?.records[state.dayIndex] : null;
      playback.hidden = !day;
      if (!day) return;
      const {run, dayCount, following} = active;
      const settled = day.settlement;
      const calls = day.tools.map(tool => research.toolNames[tool.id] ?? [tool.id, tool.id]);
      const decision = day.stop_minute === null
        ? ['期末结算', 'Final settlement']
        : calls.length ? [0, 1].map(index => calls.map(label => label[index]).join(' → '))
          : ['停止调查，未调用工具', 'Stopped without a tool call'];
      const worth = research.cents(settled.net_worth_cents);
      setPair(selectedDay, [
        `第 ${settled.day} 天 · ${decision[0]} · 净资产 ${worth}`,
        `Day ${settled.day} · ${decision[1]} · Net worth ${worth}`,
      ]);
      let label = [`已载入评估记录 · 共 ${dayCount} 天`, `Loaded evaluation · ${dayCount} days`];
      if (run?.status === 'running' || run?.status === 'queued') {
        label = [`市场 ${run.market_seed} · 已接收 ${dayCount} / 90 天`, `Market ${run.market_seed} · ${dayCount} / 90 days received`];
      }
      if (run?.status === 'completed') label = [`市场 ${run.market_seed} · 已完成 ${dayCount} 天`, `Market ${run.market_seed} · ${dayCount} days complete`];
      if (run?.status === 'failed') label = [`运行失败，已保留 ${dayCount} 天`, `Run failed. ${dayCount} days saved.`];
      if (active.error) label = ['连接中断，请从已保存的实时运行重新打开。', 'Connection interrupted. Reopen the run from saved live runs.'];
      if (active.playbackError) label = ['播放已停止。请选择日期重试。', 'Playback stopped. Select a day to try again.'];
      setPair(liveStatus, label);
      const netWorth = run?.final_net_worth_cents;
      if (Number.isSafeInteger(netWorth) && active.revealed >= dayCount) {
        setPair(liveSummary, [`期末净资产 ${research.cents(netWorth)}`, `Final net worth ${research.cents(netWorth)}`]);
        liveSummary.hidden = false;
      } else if (run?.error) {
        setPair(liveSummary, [run.error, run.error]);
        liveSummary.hidden = false;
      } else {
        liveSummary.hidden = true;
      }
      const followLabel = following ? ['停止连续播放', 'Stop continuous playback']
        : canReplayFromStart(state, active) ? ['从第 1 天重播', 'Replay from day 1']
          : ['连续播放', 'Play continuously'];
      setPair(followButton, followLabel);
      followButton.disabled = !dayCount || (!following && state.busy);
      lastDayButton.hidden = !run;
      lastDayButton.disabled = state.busy || !dayCount;
    }

    function update() {
      const state = app.state();
      const landing = state.view === 'shop';
      panel.hidden = !landing;
      if (landing !== wasLanding) {
        wasLanding = landing;
        if (landing) void refreshCatalog();
      }
      renderArchives();
      const hasArchive = Boolean(archives.length);
      const catalogLoading = web?.isAvailable && !catalog && !catalogFailure;
      const canWatch = hasArchive || Boolean(evaluations.length);
      let message = ['', ''];
      if (loadingArchive) message = ['正在加载评估记录…', 'Loading evaluation records…'];
      else if (evaluationError) message = ['无法加载当前评估，请稍后再试。', 'Could not load this evaluation. Try again.'];
      else if (catalogLoading && !hasArchive) message = ['正在查找经营记录…', 'Looking for operating records…'];
      else if (!canWatch) message = ['尚未载入评估记录。请先前往「研究台」训练模型或导入评估 JSON。',
        'No evaluation loaded yet. Train a model or import an evaluation JSON in Research Lab first.'];
      setPair(archiveStatus, message);
      watchArchive.hidden = !canWatch && !catalogLoading;
      watchArchive.disabled = !canWatch || state.busy || state.readingResearch || loadingArchive || starting;
      goLab.hidden = !watchArchive.hidden;
      archivedFields.hidden = !hasArchive;
      historyEmpty.hidden = hasArchive || !loadFields.hidden || !saved.hidden || catalogLoading;
      openArchive.disabled = state.busy || loadingArchive || starting;
      loadFormal.disabled = state.busy || state.readingResearch || loadingArchive;
      goLab.disabled = state.busy;
      manual.disabled = state.busy;
      openLive.disabled = starting || state.busy || loadingArchive;
      runAgent.disabled = starting || state.busy || loadingArchive || catalogFailure || !catalog?.live_available;
      const selected = state.inWarehouse ? app.record() : null;
      const active = activePlayback(state);
      if (active) active.revealed = Math.max(active.revealed, state.dayIndex + 1);
      const showData = mode === 'data' && Boolean(selected?.episode);
      viewControls.hidden = !state.inWarehouse;
      animationMode.setAttribute('aria-pressed', String(mode === 'animation'));
      dataMode.setAttribute('aria-pressed', String(mode === 'data'));
      backToShop.disabled = state.busy;
      animation.hidden = showData;
      dataPanel.hidden = !showData;
      if (showData) dashboard.render(selected, state.dayIndex, active?.revealed);
      renderPlayback(state, active);
      queuePlayback();
    }

    function queuePlayback() {
      if (pendingPlayback) return;
      const state = app.state();
      const open = selection?.open && (state.view === 'shop' || state.inWarehouse);
      const wanted = open ? selection : activePlayback(state);
      if (state.busy || !wanted?.dayCount) return;
      const follow = wanted.following && wanted.played < wanted.dayCount;
      if (!open && !follow) return;
      const delay = mode === 'data' && !open ? (state.reducedMotion ? 16 : 350) : 0;
      pendingPlayback = true;
      setTimeout(async () => {
        try {
          const current = app.state();
          if (current.busy) return;
          if (open && wanted === selection && wanted.open && (current.view === 'shop' || current.inWarehouse)) {
            wanted.open = false;
            openWarehouseDay(wanted.recordId, 0);
          }
          const next = app.state();
          if (wanted === activePlayback(next) && wanted.following
              && openWarehouseDay(wanted.recordId, wanted.played)) {
            wanted.played += 1;
            if (mode === 'animation') await app.playDay({compact:true});
          }
          if ((!wanted.run || terminal(wanted.run)) && wanted.played >= wanted.dayCount) wanted.following = false;
        } catch {
          wanted.following = false;
          wanted.playbackError = true;
        } finally {
          pendingPlayback = false;
          update();
        }
      }, delay);
    }

    async function followRun(run, autoplay) {
      const state = app.state();
      if (state.view !== 'shop' && !state.inWarehouse) return;
      stopFollowing();
      const watched = {
        run, recordId:`inference-${run.id}`, cursor:0, dayCount:0, played:0,
        revealed:0, following:autoplay, open:true,
      };
      selection = watched;
      i18n.setText(launchStatus, '正在读取经营记录…', 'Loading operating records…');
      let retryCount = 0;
      while (selection === watched) {
        try {
          watched.run = await web.get(run.id);
          const {events} = await web.events(run.id, watched.cursor);
          if (selection !== watched) return;
          const days = [];
          for (const event of events) {
            watched.cursor = Math.max(watched.cursor, event.seq);
            if (event.type === 'live_start') app.startLiveRecord(watched.recordId, event.episode, event.config);
            if (event.type === 'day') days.push(event.day);
          }
          app.appendLiveDays(watched.recordId, days);
          watched.dayCount += days.length;
          retryCount = 0;
          if (terminal(watched.run)) {
            if (watched.run.status === 'failed') {
              i18n.setText(launchStatus, `运行失败。${watched.run.error ?? ''}`, `Run failed. ${watched.run.error ?? ''}`);
            } else {
              i18n.setText(launchStatus, `运行已保存 · 市场 ${watched.run.market_seed}`, `Run saved · Market ${watched.run.market_seed}`);
            }
            update();
            void refreshCatalog();
            return;
          }
          update();
        } catch (error) {
          if (selection !== watched) return;
          retryCount += 1;
          if (retryCount >= 3) {
            watched.error = true;
            i18n.setText(launchStatus, `无法读取运行。${error.message}`, `Could not load the run. ${error.message}`);
            update();
            return;
          }
        }
        await wait(250);
      }
    }

    function stopFollowing() {
      const active = activePlayback(app.state());
      if (active) active.following = false;
      update();
    }

    function setMode(value) {
      if (mode === value) return;
      mode = value;
      if (mode === 'data' && app.state().inWarehouse) app.skipPlayback();
      update();
    }

    function openRecord(id, index) {
      if (selection) selection.open = false;
      stopFollowing();
      return openWarehouseDay(id, index);
    }

    function watchRecord(id) {
      archivePlayback = null;
      if (!openRecord(id, 0)) return;
      const active = activePlayback(app.state());
      if (!active) return;
      active.played = 0;
      active.following = true;
      active.playbackError = false;
      update();
    }

    watchArchive.addEventListener('click', async () => {
      if (evaluations.length) await loadEvaluation(evaluations[0]);
      const record = preferredArchive();
      if (record && app.state().view === 'shop') watchRecord(record.id);
    });
    goLab.addEventListener('click', app.showLab);
    manual.addEventListener('click', app.showManual);
    openArchive.addEventListener('click', () => openRecord(archiveRecords.value, 0));

    async function loadEvaluation(run) {
      if (!run || loadingArchive) return false;
      if (loadedEvaluation?.id === run.id && loadedEvaluation.marker === archiveMarker) return true;
      if (selection) selection.open = false;
      loadingArchive = true;
      evaluationError = false;
      stopFollowing();
      const shouldApply = () => app.state().view === 'shop';
      try {
        const response = await fetch(run.bundle_url);
        if (!response.ok) throw new Error('bundle');
        const file = await response.blob();
        if (!shouldApply()) return false;
        if (!await app.importResearch(file, {shouldApply})) throw new Error('bundle');
        loadedEvaluation = {id:run.id, marker:archiveMarker};
        return true;
      } catch {
        evaluationError = shouldApply();
        return false;
      } finally {
        loadingArchive = false;
        update();
      }
    }
    loadFormal.addEventListener('click', async () => {
      const run = evaluations.find(item => item.id === formalRuns.value);
      if (await loadEvaluation(run) && app.state().view === 'shop') {
        const record = preferredArchive();
        if (record) openRecord(record.id, 0);
      }
    });
    launch.addEventListener('submit', async event => {
      event.preventDefault();
      if (runAgent.disabled || !launch.reportValidity()) return;
      starting = true;
      i18n.setText(launchStatus, '正在启动实时推理…', 'Starting live inference…');
      update();
      try {
        const run = await web.start({kind:'live', market_seed:seed.valueAsNumber});
        void followRun(run, true);
        void refreshCatalog();
      } catch (error) {
        i18n.setText(launchStatus, `无法启动。${error.message}`, `Could not start. ${error.message}`);
      } finally {
        starting = false;
        update();
      }
    });
    openLive.addEventListener('click', () => {
      const run = catalog?.runs.find(item => item.id === savedRuns.value);
      if (run) void followRun(run, false);
    });
    followButton.addEventListener('click', () => {
      const state = app.state();
      const active = activePlayback(state);
      if (!active) return;
      active.following = !active.following;
      if (active.following) {
        if (canReplayFromStart(state, active)) {
          active.revealed = 0;
          active.played = 0;
          openWarehouseDay(active.recordId, 0);
        } else {
          active.played = state.dayIndex;
        }
        active.playbackError = false;
      }
      update();
    });
    lastDayButton.addEventListener('click', () => {
      const active = activePlayback(app.state());
      if (!active?.dayCount) return;
      stopFollowing();
      openWarehouseDay(active.recordId, active.dayCount - 1);
    });
    animationMode.addEventListener('click', () => setMode('animation'));
    dataMode.addEventListener('click', () => setMode('data'));
    backToShop.addEventListener('click', () => {
      stopFollowing();
      if (app.showShop()) {
        const primary = watchArchive.hidden ? goLab : watchArchive;
        (primary.disabled ? manual : primary).focus({preventScroll:true});
      }
    });
    root.querySelector('[data-replay-day]').addEventListener('change', stopFollowing);
    root.querySelector('[data-replay-source]').addEventListener('change', stopFollowing);
    root.querySelector('[data-replay-prev]').addEventListener('click', stopFollowing);
    root.querySelector('[data-replay-next]').addEventListener('click', stopFollowing);
    document.addEventListener('little-signal-training-runs-changed', () => void refreshCatalog());

    setPair(launchStatus, !web?.isAvailable
      ? ['启动网页服务后可运行智能体。', 'Start the web server to run the agent.']
      : ['正在检查可用模型…', 'Checking for an available model…']);

    function showDecisionStep(active) {
      for (const step of trace.children) {
        if (step.dataset.step === active) step.setAttribute('aria-current', 'step');
        else step.removeAttribute('aria-current');
      }
    }

    function renderDecision(episode, day) {
      trace.hidden = !episode;
      showDecisionStep(null);
      if (!episode) return;
      const settled = day.settlement;
      const {cents, clock, toolNames} = research;
      const opening = [`现货 ${settled.opening_stock} 件，现金 ${cents(day.opening_cash_cents)}。`,
        `${settled.opening_stock} units in stock, ${cents(day.opening_cash_cents)} cash.`];
      const publicEstimates = day.stop_minute === null ? ['', ''] : [
        `公开需求估计：今天 ${day.public_today}、明天 ${day.public_tomorrow} 件。`,
        `Public demand estimates: ${day.public_today} today, ${day.public_tomorrow} tomorrow. `,
      ];
      setPair(traceBodies.observation, opening.map((text, index) => publicEstimates[index] + text));
      const zh = day.tools.map(tool => `${toolNames[tool.id][0]} ${cents(tool.fee_cents)}，估计 ${tool.estimate} 件`);
      const en = day.tools.map(tool => `${toolNames[tool.id][1]} ${cents(tool.fee_cents)}, estimate ${tool.estimate}`);
      if (day.stop_minute === null) {
        i18n.setText(traceBodies.action, '最后一天仅收货、销售和结算。', 'The final day settles deliveries and sales.');
      } else {
        zh.push(`${clock(day.stop_minute)} 停止调查，补货规则订购 ${settled.ordered_units} 件`);
        en.push(`Stopped at ${clock(day.stop_minute)}. The replenishment rule ordered ${settled.ordered_units} units`);
        i18n.setText(traceBodies.action, `${zh.join('。')}。`, `${en.join('. ')}.`);
      }
      const delta = cents(settled.net_worth_cents - day.opening_net_worth_cents);
      i18n.setText(traceBodies.outcome,
        `发出 ${settled.sold_units} 件，缺货 ${settled.unfilled_units} 件，净资产变化 ${delta}。`,
        `Shipped ${settled.sold_units} units, ${settled.unfilled_units} unfilled. Net worth change ${delta}.`);
    }

    return Object.freeze({update, openRecord, renderDecision, showDecisionStep});
  }

  globalThis.LittleSignalAgentWarehouse = Object.freeze({mount});
})();
