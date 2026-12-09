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

  function replaceOptions(select, entries, placeholder) {
    const previous = select.value;
    const options = entries.map(({value, label}) => {
      const option = document.createElement('option');
      option.value = value;
      i18n.setText(option, ...label);
      return option;
    });
    if (!options.length && placeholder) {
      const option = document.createElement('option');
      option.value = '';
      i18n.setText(option, ...placeholder);
      options.push(option);
    }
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
    add(panelHeader, 'h3', {id:'sw-agent-heading', label:['智能体经营', 'Agent operations']});
    const columns = add(panel, 'div', {className:'sw-agent-columns'});

    const archive = add(columns, 'section', {className:'sw-agent-section'});
    add(archive, 'h4', {label:['播放研究记录', 'Play research records']});
    const archivedFields = add(archive, 'div', {className:'sw-agent-fields'});
    const archiveRecords = labeled(archivedFields, ['研究记录', 'Research record'], 'select', 'data-agent-record');
    const watchArchive = button(archivedFields, ['观看智能体决策', 'Watch agent decisions'], 'data-agent-watch', true);
    const loadFields = add(archive, 'div', {className:'sw-agent-fields'});
    const formalRuns = labeled(loadFields, ['已完成的评估', 'Completed evaluation'], 'select', 'data-agent-formal');
    const loadFormal = button(loadFields, ['加载评估', 'Load evaluation'], 'data-agent-load-formal');
    loadFields.hidden = true;
    const goLab = button(archive, ['前往研究台导入', 'Import in Research Lab'], 'data-agent-import');
    const archiveStatus = add(archive, 'p', {className:'sw-agent-note'});
    archiveStatus.setAttribute('role', 'status');

    const live = add(columns, 'section', {className:'sw-agent-section'});
    add(live, 'h4', {label:['实时推理', 'Live inference']});
    const launch = add(live, 'form', {className:'sw-agent-fields'});
    const seed = labeled(launch, ['市场随机种子', 'Market seed'], 'input', 'data-agent-seed');
    Object.assign(seed, {type:'number', min:'0', max:String(seedLimit), step:'1', value:'3001', required:true});
    const runAgent = button(launch, ['运行智能体', 'Run agent'], 'data-agent-run', true);
    runAgent.type = 'submit';
    const saved = add(live, 'div', {className:'sw-agent-fields'});
    const savedRuns = labeled(saved, ['已保存的实时运行', 'Saved live run'], 'select', 'data-agent-history');
    const openLive = button(saved, ['查看运行', 'Open run'], 'data-agent-open-live');
    saved.hidden = true;
    const launchStatus = add(live, 'p', {className:'sw-agent-note', data:'data-agent-launch-status'});
    launchStatus.setAttribute('role', 'status');
    columns.prepend(live);
    const trainingHost = add(panel, 'div', {className:'sw-agent-training-host'});
    const viewer = add(shop, 'div', {className:'sw-agent-workspace', data:'data-agent-workspace'});
    panel.after(viewer);
    const animation = replay.querySelector('.sw-replay-layout');
    const viewControls = document.createElement('div');
    viewControls.className = 'sw-agent-view-controls';
    viewControls.hidden = true;
    replay.querySelector('.sw-replay-toolbar').before(viewControls);
    const modeGroup = add(panelHeader, 'div', {className:'sw-agent-view-toggle'});
    modeGroup.setAttribute('role', 'group');
    modeGroup.setAttribute('aria-labelledby', 'sw-agent-display-label');
    add(modeGroup, 'span', {id:'sw-agent-display-label', label:['经营视图', 'Run view']});
    const animationMode = button(modeGroup, ['动画视图', 'Animation'], 'data-agent-animation');
    const dataMode = button(modeGroup, ['数据视图', 'Data'], 'data-agent-data');
    const backToShop = button(viewControls, ['返回手动经营', 'Return to manual shop'], 'data-agent-manual');
    const dataPanel = document.createElement('section');
    dataPanel.hidden = true;
    dataPanel.setAttribute('data-agent-data-panel', '');
    animation.after(dataPanel);
    const dashboard = globalThis.LittleSignalWarehouseData.mount(dataPanel, {selectDay: index => {
      stopFollowing();
      const record = app.record();
      if (record) openWarehouseDay(record.id, index);
    }});
    const trainingWidget = globalThis.LittleSignalWarehouseTraining.mount(trainingHost, {
      openEvaluation: run => loadEvaluation(run, true),
      showLab: app.showLab,
      catalogChanged: refreshCatalog,
    });

    const playback = document.createElement('div');
    playback.className = 'sw-agent-live-playback';
    playback.setAttribute('data-agent-live-playback', '');
    playback.hidden = true;
    animation.before(playback);
    const playbackText = add(playback, 'div');
    const liveStatus = add(playbackText, 'p', {data:'data-agent-live-status'});
    liveStatus.setAttribute('role', 'status');
    const liveSummary = add(playbackText, 'p', {className:'sw-agent-note', data:'data-agent-live-summary'});
    const playbackButtons = add(playback, 'div', {className:'sw-agent-fields'});
    const followButton = button(playbackButtons, ['连续播放', 'Play continuously'], 'data-agent-follow');
    const lastDayButton = button(playbackButtons, ['查看最新一天', 'Go to latest day'], 'data-agent-last-day');

    const trace = document.createElement('ol');
    trace.className = 'sw-agent-trace';
    trace.setAttribute('data-agent-decision', '');
    trace.hidden = true;
    root.querySelector('[data-replay-stage]').before(trace);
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
    let currentView = null;
    let mode = 'animation';
    let archivePlayback = null;
    let selection = null;
    let loadingArchive = false;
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

    function renderArchives() {
      const current = app.archives();
      const marker = current[0];
      if (marker === archiveMarker) return;
      archiveMarker = marker;
      archives = current;
      const previous = archiveRecords.value;
      replaceOptions(archiveRecords, archives.map(run => ({
        value:run.id, label:research.seriesLabel(run.episode),
      })), ['请先加载或导入评估', 'Load or import an evaluation first']);
      if (!previous) {
        const agent = archives.find(run => run.episode.controller_id === 'dqn');
        if (agent) archiveRecords.value = agent.id;
      }
    }

    function renderCatalog() {
      const runs = catalog?.runs ?? [];
      const formal = runs.filter(run => run.kind === 'training' && run.status === 'completed' && run.bundle_url);
      const past = runs.filter(run => run.kind === 'live');
      replaceOptions(formalRuns, formal.map(run => ({
        value:run.id, label:[`评估 ${run.id.slice(0, 8)}`, `Evaluation ${run.id.slice(0, 8)}`],
      })));
      replaceOptions(savedRuns, past.map(run => ({
        value:run.id, label:[`市场 ${run.market_seed} · ${run.id.slice(0, 8)}`, `Market ${run.market_seed} · ${run.id.slice(0, 8)}`],
      })));
      loadFields.hidden = !formal.length;
      saved.hidden = !past.length;
    }

    async function refreshCatalog() {
      if (!web?.isAvailable) return;
      if (!catalogRequest) {
        catalogRequest = web.list().then(result => {
          catalog = result;
          catalogFailure = false;
          renderCatalog();
          trainingWidget.update(catalog);
        }).catch(() => {
          catalogFailure = true;
          catalog = null;
          trainingWidget.update(null);
        }).finally(() => {
          catalogRequest = null;
          if (!selection && !starting) {
            if (catalogFailure) setPair(launchStatus, ['网页服务无法连接。', 'The web service could not be reached.']);
            else if (catalog?.live_available) setPair(launchStatus, ['输入市场种子，使用最近可用的模型。', 'Enter a market seed. The latest available model is used.']);
            else setPair(launchStatus, ['完成一次训练后即可运行。', 'Complete a training run to run the agent.']);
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
      if (record?.kind !== 'archive') return null;
      if (archivePlayback?.recordId !== record.id) {
        archivePlayback = {recordId:record.id, dayCount:record.records.length, played:state.dayIndex, following:false};
      }
      return archivePlayback;
    }

    function renderPlayback(state, active) {
      playback.hidden = !active;
      if (!active) return;
      const {run, dayCount, following} = active;
      let label = [`已存记录 · ${dayCount} 天`, `Saved record · ${dayCount} days`];
      if (run?.status === 'running' || run?.status === 'queued') {
        label = [`市场 ${run.market_seed} · 已接收 ${dayCount} / 90 天`, `Market ${run.market_seed} · ${dayCount} / 90 days received`];
      }
      if (run?.status === 'completed') label = [`市场 ${run.market_seed} · 已完成 ${dayCount} 天`, `Market ${run.market_seed} · ${dayCount} days complete`];
      if (run?.status === 'failed') label = [`运行失败，已保留 ${dayCount} 天`, `Run failed. ${dayCount} days saved.`];
      if (active.error) label = ['连接中断，请从已保存的实时运行重新打开。', 'Connection interrupted. Reopen the run from saved live runs.'];
      if (active.playbackError) label = ['播放已停止。请选择日期重试。', 'Playback stopped. Select a day to try again.'];
      setPair(liveStatus, label);
      const netWorth = run?.final_net_worth_cents;
      if (Number.isSafeInteger(netWorth)) {
        setPair(liveSummary, [`期末净资产 ${research.cents(netWorth)}`, `Final net worth ${research.cents(netWorth)}`]);
        liveSummary.hidden = false;
      } else if (run?.error) {
        setPair(liveSummary, [run.error, run.error]);
        liveSummary.hidden = false;
      } else {
        liveSummary.hidden = true;
      }
      setPair(followButton, following ? ['停止连续播放', 'Stop continuous playback'] : ['连续播放', 'Play continuously']);
      followButton.hidden = mode === 'data';
      followButton.disabled = !dayCount;
      lastDayButton.disabled = state.busy || !dayCount;
    }

    function update() {
      const state = app.state();
      if (state.view !== currentView) {
        currentView = state.view;
        if (currentView === 'shop') void refreshCatalog();
      }
      renderArchives();
      const hasArchive = Boolean(archives.length);
      archiveRecords.disabled = !hasArchive;
      watchArchive.disabled = !hasArchive || state.busy;
      setPair(watchArchive, mode === 'animation'
        ? ['观看智能体决策', 'Watch agent decisions']
        : ['查看经营数据', 'View operating data']);
      loadFormal.disabled = state.busy || state.readingResearch || loadingArchive;
      goLab.disabled = state.busy;
      openLive.disabled = starting || state.busy;
      runAgent.disabled = starting || state.busy || !catalog?.live_available;
      trainingWidget.setPlaybackBusy(state.busy);
      const selected = state.inWarehouse ? app.record() : null;
      const showData = mode === 'data' && Boolean(selected?.episode);
      viewControls.hidden = !state.inWarehouse;
      const modeHost = state.inWarehouse ? viewControls : panelHeader;
      if (modeGroup.parentElement !== modeHost) {
        if (state.inWarehouse) viewControls.prepend(modeGroup);
        else panelHeader.append(modeGroup);
      }
      animationMode.setAttribute('aria-pressed', String(mode === 'animation'));
      dataMode.setAttribute('aria-pressed', String(mode === 'data'));
      backToShop.disabled = state.busy;
      animation.hidden = showData;
      dataPanel.hidden = !showData;
      if (showData) dashboard.render(selected, state.dayIndex);
      renderPlayback(state, activePlayback(state));
      queuePlayback();
    }

    function queuePlayback() {
      if (pendingPlayback) return;
      const state = app.state();
      const open = selection?.open && (state.view === 'shop' || state.inWarehouse);
      const wanted = open ? selection : activePlayback(state);
      if (state.busy || !wanted?.dayCount) return;
      const follow = mode === 'animation' && wanted.following && wanted.played < wanted.dayCount;
      if (!open && !follow) return;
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
          if (wanted === activePlayback(next) && mode === 'animation' && wanted.following
              && openWarehouseDay(wanted.recordId, wanted.played)) {
            wanted.played += 1;
            await app.playDay({compact:true});
          }
          if ((!wanted.run || terminal(wanted.run)) && wanted.played >= wanted.dayCount) wanted.following = false;
        } catch {
          wanted.following = false;
          wanted.playbackError = true;
        } finally {
          pendingPlayback = false;
          update();
        }
      });
    }

    async function followRun(run, autoplay) {
      const state = app.state();
      if (state.view !== 'shop' && !state.inWarehouse) return;
      stopFollowing();
      const watched = {run, recordId:`inference-${run.id}`, cursor:0, dayCount:0, played:0, following:autoplay && mode === 'animation', open:true};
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
      if (mode === 'data') {
        stopFollowing();
        if (app.state().inWarehouse) app.skipPlayback();
      }
      update();
    }

    function watchRecord(id, autoplay) {
      if (selection) selection.open = false;
      stopFollowing();
      if (!openWarehouseDay(id, 0)) return;
      const active = activePlayback(app.state());
      if (!active) return;
      active.played = 0;
      active.following = autoplay && mode === 'animation';
      active.playbackError = false;
      update();
    }

    watchArchive.addEventListener('click', () => watchRecord(archiveRecords.value, true));
    goLab.addEventListener('click', app.showLab);
    async function loadEvaluation(run, open = false) {
      if (!run || loadingArchive) return false;
      loadingArchive = true;
      stopFollowing();
      i18n.setText(archiveStatus, '正在加载评估记录…', 'Loading evaluation records…');
      update();
      try {
        const response = await fetch(run.bundle_url);
        if (!response.ok || !await app.importResearch(await response.blob())) throw new Error('bundle');
        i18n.setText(archiveStatus, '评估已加载，可以选择策略并播放。', 'Evaluation loaded. Select a policy and play.');
        const state = app.state();
        if (open && (state.view === 'shop' || state.inWarehouse)) {
          const agent = archives.find(record => record.episode.controller_id === 'dqn');
          if (agent) watchRecord(agent.id, false);
        }
        return true;
      } catch {
        i18n.setText(archiveStatus, '无法加载当前评估，请稍后再试。', 'Could not load this evaluation. Try again.');
        return false;
      } finally {
        loadingArchive = false;
        update();
      }
    }
    loadFormal.addEventListener('click', () => {
      void loadEvaluation(catalog?.runs.find(item => item.id === formalRuns.value));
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
        active.played = state.dayIndex;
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
      app.showShop();
    });
    root.querySelector('[data-replay-day]').addEventListener('change', stopFollowing);
    root.querySelector('[data-replay-source]').addEventListener('change', stopFollowing);
    root.querySelector('[data-replay-prev]').addEventListener('click', stopFollowing);
    root.querySelector('[data-replay-next]').addEventListener('click', stopFollowing);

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

    return Object.freeze({update, renderDecision, showDecisionStep});
  }

  globalThis.LittleSignalAgentWarehouse = Object.freeze({mount});
})();
