(() => {
  'use strict';

  const lab = document.querySelector('[data-screen="lab"]');
  const web = globalThis.LittleSignalWeb;
  if (!lab || !web) return;
  const changedEvent = 'little-signal-training-runs-changed';

  const card = document.createElement('section');
  card.className = 'sw-training';
  card.setAttribute('aria-labelledby', 'sw-training-title');
  card.innerHTML = `
    <header class="sw-training-heading">
      <h3 id="sw-training-title" data-copy="title"></h3>
      <button type="button" class="sw-primary" data-agent-training-start data-copy="start" disabled></button>
    </header>
    <p class="sw-training-service" data-service role="status" hidden></p>
    <div data-run-detail hidden>
      <div class="sw-training-progress">
        <p data-agent-training-status role="status" aria-live="polite" aria-atomic="true"></p>
        <progress data-progress aria-labelledby="sw-training-title"></progress>
      </div>
      <div class="sw-training-results" data-results-row hidden>
        <button type="button" data-agent-training-results data-copy="view"></button>
        <a data-agent-training-download data-copy="download" download></a>
      </div>
    </div>
    <details class="sw-training-disclosure" data-training-config>
      <summary data-copy="configuration"></summary>
      <h4 data-copy="currentConfiguration"></h4>
      <div data-training-config-current></div>
      <details class="sw-training-saved-config" data-training-config-saved hidden>
        <summary data-copy="savedConfiguration"></summary>
        <div data-training-config-run></div>
      </details>
    </details>
    <details class="sw-training-disclosure" data-training-details hidden>
      <summary data-copy="details"></summary>
      <div class="sw-training-views" role="group" aria-label="训练视图">
        <button type="button" data-training-chart data-copy="chart" aria-controls="sw-training-chart" aria-pressed="true"></button>
        <button type="button" data-training-data data-copy="data" aria-controls="sw-training-data" aria-pressed="false"></button>
      </div>
      <p class="sw-training-waiting" data-training-waiting data-copy="waitingForEpisodes" hidden></p>
      <div class="sw-training-timeline" id="sw-training-chart" data-timeline hidden>
        <div class="sw-training-controls">
          <label><span data-copy="series"></span><select data-series></select></label>
          <label><span data-copy="metric"></span><select data-metric>
            <option value="worth" data-copy="worth"></option>
            <option value="loss" data-copy="loss"></option>
            <option value="validation" data-copy="validation"></option>
          </select></label>
        </div>
        <dl class="sw-training-stats">
          <div><dt data-copy="episode"></dt><dd data-stat="episode"></dd></div>
          <div><dt data-copy="worth"></dt><dd data-stat="worth"></dd></div>
          <div><dt data-copy="loss"></dt><dd data-stat="loss"></dd></div>
          <div><dt data-copy="epsilon"></dt><dd data-stat="epsilon"></dd></div>
          <div><dt data-copy="validation"></dt><dd data-stat="validation"></dd></div>
        </dl>
        <figure class="sw-training-figure" data-figure></figure>
        <div class="sw-training-transport">
          <button type="button" data-agent-training-play></button>
          <label><span data-seek-label></span><input type="range" min="1" value="1" data-agent-training-seek></label>
          <button type="button" data-latest data-copy="latest"></button>
        </div>
      </div>
      <div class="sw-training-data-scroll" id="sw-training-data" tabindex="0" role="region" aria-label="训练回合数据" hidden>
        <table class="sw-training-data-table" data-training-data-table aria-label="训练回合数据">
          <thead><tr>
            <th scope="col" data-copy="model"></th>
            <th scope="col" data-copy="learningSeed"></th>
            <th scope="col" data-copy="episode"></th>
            <th scope="col" data-copy="loss"></th>
            <th scope="col" data-copy="epsilon"></th>
            <th scope="col" data-copy="worth"></th>
            <th scope="col" data-copy="optimizerSteps"></th>
          </tr></thead>
          <tbody translate="no"></tbody>
        </table>
      </div>
    </details>
    <details class="sw-training-disclosure" data-training-history hidden>
      <summary data-copy="history"></summary>
      <div class="sw-training-controls" data-run-controls>
        <label><span data-copy="runs"></span><select data-agent-training-run disabled></select></label>
        <button type="button" data-refresh data-copy="refresh"></button>
      </div>
    </details>`;

  const copy = {
    title: ['DQN 模型训练与评估', 'DQN training & evaluation'], start: ['开始训练并评估', 'Train and evaluate'],
    details: ['训练过程曲线与逐回合数据', 'Training curves & episode data'], history: ['历史训练任务', 'Training run history'],
    configuration: ['训练超参数与种子配置', 'Hyperparameters & seed config'],
    currentConfiguration: ['新训练任务使用的服务器配置', 'Server configuration for new runs'],
    savedConfiguration: ['当前所选任务的保存配置快照', 'Saved configuration snapshot for this run'],
    configLoading: ['正在读取训练配置…', 'Loading training configuration…'],
    unavailableCurrent: ['无法读取当前服务器配置（需通过本地 Python 服务访问）。', 'Server configuration unavailable (requires the local Python server).'],
    unavailableSaved: ['所选训练任务暂无保存的配置快照。', 'No configuration snapshot is available for this run.'],
    seedDetails: ['市场与学习随机种子', 'Market and learning seeds'],
    runs: ['选择训练任务', 'Select training run'], refresh: ['刷新列表', 'Refresh'],
    view: ['查看评估结果', 'View evaluation results'], download: ['下载评估记录（JSON）', 'Download evaluation (JSON)'],
    series: ['候选模型与学习种子', 'Model candidate & seed'], metric: ['纵轴指标', 'Chart metric'],
    chart: ['训练曲线', 'Chart'], data: ['逐回合数据', 'Data'],
    waitingForEpisodes: ['暂无已完成的训练回合。', 'No completed training episodes yet.'],
    model: ['模型', 'Model'], learningSeed: ['学习种子', 'Learning seed'],
    optimizerSteps: ['优化步数', 'Optimizer steps'],
    worth: ['期末净资产', 'Final net worth'], loss: ['平均训练损失', 'Mean training loss'],
    validation: ['检查点验证净资产', 'Checkpoint validation net worth'],
    episode: ['训练回合', 'Training episode'], epsilon: ['探索率', 'Exploration rate'],
    latest: ['跳至最新', 'Latest'], play: ['回放训练过程', 'Play training'], pause: ['暂停回放', 'Pause playback'],
    queued: ['排队等待中', 'Queued'], baseline: ['正在生成基线策略对比数据', 'Preparing baseline data'],
    training: ['正在训练 DQN 模型', 'Training model'], evaluation: ['正在留出市场上评估策略', 'Evaluating held-out markets'],
    export: ['正在导出评估结果文件', 'Exporting evaluation records'], complete: ['训练与留出市场评估完成', 'Training and evaluation complete'],
    starting: ['正在启动训练…', 'Starting training…'], loading: ['正在加载训练任务…', 'Loading training run…'],
    noRuns: ['暂无训练记录', 'No training runs yet'],
    offline: ['通过本地 Python 研究服务打开页面后，即可在线训练模型并评估。', 'Open this page through the local Python server to start training.'],
    disconnected: ['未连接本地 Python 训练服务（仅静态预览模式）。',
      'Not connected to the local Python training service (static preview mode).'],
    retrying: ['连接暂时中断，正在重试…', 'Connection interrupted. Retrying…'],
    earlier: ['该回合尚未记录此指标。', 'No value for this metric has been recorded by this episode.'],
    opening: ['正在载入评估结果…', 'Loading evaluation results…'],
  };

  const find = selector => card.querySelector(selector);
  const startButton = find('[data-agent-training-start]');
  const runPicker = find('[data-agent-training-run]');
  const seriesPicker = find('[data-series]');
  const metricPicker = find('[data-metric]');
  const seek = find('[data-agent-training-seek]');
  const playButton = find('[data-agent-training-play]');
  const latestButton = find('[data-latest]');
  const resultButton = find('[data-agent-training-results]');
  const download = find('[data-agent-training-download]');
  const progress = find('[data-progress]');
  const service = find('[data-service]');
  const historyDetails = find('[data-training-history]');
  const timelineDetails = find('[data-training-details]');
  const chartView = find('[data-timeline]');
  const chartButton = find('[data-training-chart]');
  const dataButton = find('[data-training-data]');
  const dataScroll = find('.sw-training-data-scroll');
  const dataRows = find('[data-training-data-table] tbody');
  const waitingForEpisodes = find('[data-training-waiting]');
  const configurationDetails = find('[data-training-config]');
  const savedConfiguration = find('[data-training-config-saved]');
  const results = lab.querySelector('[data-research-results]');
  const currency = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});
  const decimal = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 4});
  const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 1});
  const count = new Intl.NumberFormat('en-US');
  const series = new Map();
  const trainingEvents = [];
  let history = [];
  let run = null;
  let runId = '';
  let seriesId = '';
  let connected = false;
  let starting = false;
  let follow = true;
  let cursor = 0;
  let lastEvent = 0;
  let generation = 0;
  let pollTimer;
  let playTimer;
  let playing = false;
  let bundleLoading = false;
  let autoView = '';
  let onlyWhenResultsEmpty = false;
  let resultRevision = 0;
  let manuallyImported = false;
  let viewRevision = 0;
  let drawn = '';
  let refreshToken = 0;
  let labVisible = !lab.hidden;
  let requestedSavedConfig = '';
  let timelineMode = 'chart';

  function setText(element, labels) {
    if (element.dataset.i18nZh === labels[0] && element.dataset.i18nEn === labels[1]) return;
    globalThis.signalI18n.setText(element, ...labels);
  }

  function message(labels, error = '') {
    service.hidden = !labels;
    service.dataset.error = error ? 'true' : 'false';
    const detail = error ? (error.match(/HTTP\s+\d+/)?.[0] || error) : '';
    if (labels) setText(service, labels.map(label => detail ? `${label} (${detail})` : label));
  }

  function option(value, labels) {
    const element = document.createElement('option');
    element.value = value;
    setText(element, labels);
    return element;
  }

  const configFields = {
    version: ['训练配置版本', 'Training configuration version'],
    episodes: ['每组模型与学习种子的训练回合', 'Episodes per model and learning seed'],
    checkpoint_episodes: ['验证检查点回合', 'Validation checkpoint episodes'],
    gamma: ['折扣因子 γ', 'Discount factor γ'],
    batch_size: ['批大小', 'Batch size'],
    replay_capacity: ['经验回放容量', 'Replay buffer capacity'],
    learning_starts: ['开始学习所需样本', 'Samples before learning starts'],
    train_every_steps: ['每隔多少步训练一次', 'Training interval (steps)'],
    target_update_steps: ['目标网络更新间隔（步）', 'Target network update interval (steps)'],
    epsilon_start: ['初始探索率 ε', 'Initial exploration rate ε'],
    epsilon_end: ['最终探索率 ε', 'Final exploration rate ε'],
    epsilon_decay_episodes: ['探索率衰减回合数', 'Exploration decay episodes'],
    reward_scale_cents: ['奖励缩放（美分）', 'Reward scale (cents)'],
    gradient_clip_norm: ['梯度裁剪范数', 'Gradient clipping norm'],
  };
  const seedFields = {
    learning: ['学习种子', 'Learning seeds'],
    train: ['训练市场种子', 'Training market seeds'],
    validation: ['验证市场种子', 'Validation market seeds'],
    held_out: ['留出市场种子', 'Held-out market seeds'],
  };

  function configList(rows) {
    const list = document.createElement('dl');
    list.className = 'sw-training-settings';
    for (const [label, value] of rows) {
      const row = document.createElement('div');
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      setText(term, label);
      description.textContent = Array.isArray(value) ? value.join(', ') : String(value);
      row.append(term, description);
      list.append(row);
    }
    return list;
  }

  function showConfiguration(target, {training, seeds, protocol_version: protocolVersion}) {
    const parameters = configList([
      ...Object.entries(configFields).map(([key, label]) => [label, training[key]]),
      [['实验协议版本', 'Experiment protocol version'], protocolVersion],
    ]);
    const models = document.createElement('div');
    models.className = 'sw-training-candidates';
    for (const candidate of training.candidates) {
      const heading = document.createElement('p');
      setText(heading, [`候选模型 ${candidate.id}`, `Model candidate ${candidate.id}`]);
      models.append(heading, configList([
        [['隐藏层宽度', 'Hidden layer widths'], candidate.hidden_sizes.join(' × ')],
        [['学习率', 'Learning rate'], candidate.learning_rate],
      ]));
    }
    const seedDetails = document.createElement('details');
    const summary = document.createElement('summary');
    setText(summary, copy.seedDetails);
    seedDetails.append(summary, configList(Object.entries(seedFields).map(([key, label]) => [label, seeds[key]])));
    target.replaceChildren(parameters, models, seedDetails);
  }

  async function loadConfiguration(target, path, onError, isCurrent = () => true) {
    const status = document.createElement('p');
    status.className = 'sw-fine';
    setText(status, copy.configLoading);
    target.replaceChildren(status);
    try {
      const response = await fetch(path, {cache: 'no-store'});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const settings = await response.json();
      if (isCurrent()) showConfiguration(target, settings);
    } catch {
      if (isCurrent()) setText(status, onError);
    }
  }

  function renderSavedConfiguration() {
    savedConfiguration.hidden = !runId;
    if (!runId || !configurationDetails.open || !savedConfiguration.open) return;
    const key = `${runId}/${run?.stage || ''}/${run?.status || ''}`;
    if (key === requestedSavedConfig) return;
    requestedSavedConfig = key;
    void loadConfiguration(find('[data-training-config-run]'), `/api/runs/${encodeURIComponent(runId)}/configuration`,
      copy.unavailableSaved, () => key === requestedSavedConfig);
  }

  function active(item) {
    return item?.status === 'queued' || item?.status === 'running';
  }

  function runPhase(item) {
    if (!item) return copy.loading;
    if (item.status === 'failed') return ['训练运行失败', 'Training run failed'];
    return copy[item.stage] || copy[item.status] || copy.loading;
  }

  function remember(item) {
    const index = history.findIndex(entry => entry.id === item.id);
    if (index < 0) history.unshift(item);
    else history[index] = item;
  }

  function notifyCatalog(item) {
    document.dispatchEvent(new CustomEvent(changedEvent, {
      detail: {source: 'lab', id: item.id, status: item.status},
    }));
  }

  function renderHistory() {
    const options = history.map(item => {
      const phase = runPhase(item);
      return [item.id, `${item.id} · ${phase[0]}`, `${item.id} · ${phase[1]}`];
    });
    const key = JSON.stringify(options);
    if (runPicker.dataset.options !== key) {
      runPicker.replaceChildren(...(options.length
        ? options.map(([id, zh, en]) => option(id, [zh, en]))
        : [option('', copy.noRuns)]));
      runPicker.dataset.options = key;
    }
    runPicker.value = runId;
    runPicker.disabled = !history.length;
    historyDetails.hidden = !history.length && connected;
    startButton.disabled = !connected || starting || history.some(active);
    setText(startButton, starting ? copy.starting : copy.start);
  }

  function renderStatus() {
    find('[data-run-detail]').hidden = !runId;
    if (!runId) return;
    const status = runPhase(run);
    const total = run?.progress?.total;
    const completed = run?.progress?.completed;
    const hasProgress = Number.isFinite(total) && total > 0 && Number.isFinite(completed);
    const suffix = hasProgress && run.stage === 'training'
      ? ` · ${count.format(completed)} / ${count.format(total)}` : '';
    const error = run?.error ? ` · ${run.error}` : '';
    const node = find('[data-agent-training-status]');
    node.dataset.error = run?.status === 'failed' ? 'true' : 'false';
    setText(node, [
      `${status[0]}${suffix}${suffix ? ' 回合' : ''}${error}`,
      `${status[1]}${suffix}${suffix ? ' episodes' : ''}${error}`,
    ]);
    progress.hidden = !active(run);
    progress.max = hasProgress ? total : 1;
    if (hasProgress) progress.value = completed;
    else if (run?.status === 'completed') progress.value = 1;
    else progress.removeAttribute('value');

    const url = run?.status === 'completed' && run.bundle_url;
    find('[data-results-row]').hidden = !url;
    if (url) download.href = url;
    else download.removeAttribute('href');
    resultButton.disabled = bundleLoading;
    setText(resultButton, bundleLoading ? copy.opening : copy.view);
  }

  function ingest(events) {
    for (const event of events) {
      if (event.seq <= lastEvent) continue;
      lastEvent = event.seq;
      if (event.type !== 'training' && event.type !== 'validation') continue;
      const key = `${event.candidate_id}/${event.learning_seed}`;
      if (!series.has(key)) {
        series.set(key, {candidate: event.candidate_id, seed: event.learning_seed, training: [], validation: []});
      }
      series.get(key)[event.type].push(event);
      if (event.type === 'training') trainingEvents.push(event);
      viewRevision += 1;
    }
    if (!seriesId && series.size) seriesId = series.keys().next().value;
  }

  const fields = {
    worth: {value: event => event.final_net_worth_cents, format: value => currency.format(value / 100)},
    loss: {value: event => event.mean_loss, format: value => decimal.format(value)},
    validation: {value: event => event.mean_final_net_worth_cents, format: value => currency.format(value / 100)},
  };

  function plot(selected, time) {
    const target = find('[data-figure]');
    const metric = metricPicker.value;
    const rule = fields[metric];
    const validation = metric === 'validation';
    const rows = validation ? selected.validation : selected.training;
    const points = rows.map(row => ({episode: validation ? row.checkpoint_episode : row.episode, value: rule.value(row)}))
      .filter(point => point.episode <= time && Number.isFinite(point.value));
    target.replaceChildren();
    if (!points.length) {
      const hint = document.createElement('p');
      setText(hint, copy.earlier);
      target.append(hint);
      return;
    }

    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    const width = Math.max(260, target.clientWidth || 620);
    const left = 88;
    const right = width - 16;
    svg.setAttribute('viewBox', `0 0 ${width} 170`);
    svg.setAttribute('role', 'img');
    const add = (tag, attributes, labels) => {
      const node = document.createElementNS(namespace, tag);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      if (labels) setText(node, labels);
      svg.append(node);
    };
    add('title', {}, copy[metric]);
    const values = points.map(point => point.value);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const span = high - low;
    const maxEpisode = Math.max(2, selected.training.at(-1)?.episode || time);
    const x = episode => left + ((episode - 1) / (maxEpisode - 1)) * (right - left);
    const y = value => span ? 135 - ((value - low + span * 0.08) / (span * 1.16)) * 120 : 75;

    for (const level of new Set([low, (low + high) / 2, high])) {
      add('line', {x1: left, x2: right, y1: y(level), y2: y(level), class: 'sw-training-grid'});
      add('text', {x: left - 8, y: y(level) + 4, 'text-anchor': 'end'}, [rule.format(level), rule.format(level)]);
    }
    for (const tick of [1, maxEpisode]) {
      add('text', {x: x(tick), y: 156, 'text-anchor': 'middle'}, [String(tick), String(tick)]);
    }
    add('path', {class: 'sw-training-line', d: points.map((point, index) =>
      `${index ? 'L' : 'M'} ${x(point.episode)} ${y(point.value)}`).join(' ')});
    for (const point of validation ? points : points.slice(-1)) {
      add('circle', {class: 'sw-training-point', cx: x(point.episode), cy: y(point.value), r: 4});
    }
    target.append(svg);
  }

  function renderTrainingData() {
    const firstNewRow = dataRows.rows.length;
    if (firstNewRow >= trainingEvents.length) return;
    const atBottom = dataScroll.scrollHeight - dataScroll.scrollTop - dataScroll.clientHeight <= 4;
    const fragment = document.createDocumentFragment();
    for (let index = firstNewRow; index < trainingEvents.length; index += 1) {
      const event = trainingEvents[index];
      const row = document.createElement('tr');
      row.dataset.eventSeq = event.seq;
      const values = [
        event.candidate_id, event.learning_seed, event.episode,
        Number.isFinite(event.mean_loss) ? fields.loss.format(event.mean_loss) : '—',
        Number.isFinite(event.epsilon) ? percent.format(event.epsilon) : '—',
        Number.isFinite(event.final_net_worth_cents) ? fields.worth.format(event.final_net_worth_cents) : '—',
        Number.isFinite(event.optimizer_steps) ? count.format(event.optimizer_steps) : '—',
      ];
      for (const value of values) {
        const cell = row.insertCell();
        cell.textContent = value;
      }
      fragment.append(row);
    }
    dataRows.append(fragment);
    if (atBottom) dataScroll.scrollTop = dataScroll.scrollHeight;
  }

  function renderTimeline() {
    timelineDetails.hidden = !runId;
    if (!runId || !timelineDetails.open || lab.hidden) return;
    const hasEpisodes = trainingEvents.length > 0;
    waitingForEpisodes.hidden = hasEpisodes;
    chartView.hidden = !hasEpisodes || timelineMode !== 'chart';
    dataScroll.hidden = !hasEpisodes || timelineMode !== 'data';
    if (!hasEpisodes) return;
    if (timelineMode === 'data') {
      renderTrainingData();
      return;
    }
    const selected = series.get(seriesId);
    const newest = selected?.training.at(-1)?.episode || 0;
    if (!newest) return;
    if (seriesPicker.options.length !== series.size) {
      seriesPicker.replaceChildren(...[...series].map(([id, entry]) =>
        option(id, [`${entry.candidate} · 种子 ${entry.seed}`, `${entry.candidate} · seed ${entry.seed}`])));
    }
    seriesPicker.value = seriesId;
    cursor = follow ? newest : Math.min(Math.max(cursor, 1), newest);
    seek.max = newest;
    seek.value = cursor;
    seek.disabled = newest === 1;
    latestButton.disabled = follow;
    playButton.disabled = newest === 1;
    setText(playButton, playing ? copy.pause : copy.play);
    setText(find('[data-seek-label]'), [`第 ${cursor} / ${newest} 回合`, `Episode ${cursor} / ${newest}`]);

    const row = selected.training[cursor - 1];
    const entries = {
      episode: row?.episode, worth: row?.final_net_worth_cents,
      loss: row?.mean_loss, epsilon: row?.epsilon,
    };
    const formats = {episode: value => count.format(value), worth: fields.worth.format, loss: fields.loss.format,
      epsilon: value => percent.format(value)};
    for (const [metric, value] of Object.entries(entries)) {
      const display = Number.isFinite(value) ? formats[metric](value) : '—';
      setText(find(`[data-stat="${metric}"]`), [display, display]);
    }
    const checkpoint = selected.validation.findLast(event => event.checkpoint_episode <= cursor);
    const checkpointWorth = checkpoint && Number.isFinite(checkpoint.mean_final_net_worth_cents)
      ? `${fields.validation.format(checkpoint.mean_final_net_worth_cents)} (#${checkpoint.checkpoint_episode})` : '—';
    setText(find('[data-stat="validation"]'), [checkpointWorth, checkpointWorth]);
    const revision = `${seriesId}/${metricPicker.value}/${viewRevision}/${cursor}/${find('[data-figure]').clientWidth}`;
    if (revision !== drawn) {
      drawn = revision;
      plot(selected, cursor);
    }
  }

  function render() {
    renderHistory();
    renderStatus();
    renderTimeline();
    renderSavedConfiguration();
  }

  function stopPlayback() {
    clearInterval(playTimer);
    playing = false;
  }

  function advance() {
    const newest = series.get(seriesId)?.training.at(-1)?.episode || 0;
    cursor = Math.min(newest, cursor + Math.max(1, Math.ceil(newest / 125)));
    if (cursor >= newest) stopPlayback();
    renderTimeline();
  }

  function maybeViewResults() {
    if (onlyWhenResultsEmpty && !results.hidden) autoView = '';
    if (autoView && autoView === runId && run?.bundle_url && !lab.hidden) void viewResults();
  }

  async function viewResults(openPanel = false) {
    if (!run?.bundle_url || bundleLoading || lab.hidden) return;
    const requested = runId;
    const revision = resultRevision;
    const requireEmpty = !openPanel && onlyWhenResultsEmpty;
    const isCurrent = () => requested === runId && revision === resultRevision && !lab.hidden;
    const shouldApply = () => isCurrent() && (!requireEmpty || results.hidden);
    bundleLoading = true;
    renderStatus();
    try {
      const response = await fetch(run.bundle_url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const file = await response.blob();
      if (!shouldApply()) return;
      const shown = await globalThis.LittleSignalApp.importResearch(file, {shouldApply});
      if (!isCurrent()) return;
      autoView = '';
      if (shown) {
        message();
        if (openPanel) {
          const heading = results.querySelector('h3');
          if (heading) {
            heading.tabIndex = -1;
            heading.focus();
          }
        }
      }
    } catch (error) {
      if (shouldApply()) {
        autoView = '';
        message(['无法打开评估结果。', 'Could not open the evaluation.'], error.message);
      }
    } finally {
      bundleLoading = false;
      renderStatus();
      if (!shouldApply()) maybeViewResults();
    }
  }

  async function poll(id, token) {
    try {
      const current = await web.get(id);
      if (token !== generation) return;
      const batch = await web.events(id, lastEvent);
      if (token !== generation) return;
      const justFinished = active(run) && !active(current);
      run = current;
      connected = true;
      remember(run);
      ingest(batch.events);
      message();
      render();
      if (justFinished) notifyCatalog(run);
      if (active(run) || batch.has_more) {
        pollTimer = setTimeout(() => void poll(id, token), batch.has_more ? 0 : 750);
      } else maybeViewResults();
    } catch (error) {
      if (token !== generation) return;
      message(copy.retrying, error.message);
      pollTimer = setTimeout(() => void poll(id, token), 2500);
    }
  }

  function selectRun(id, initial = null) {
    const token = ++generation;
    clearTimeout(pollTimer);
    stopPlayback();
    if (id !== runId) {
      resultRevision += 1;
      requestedSavedConfig = '';
      find('[data-training-config-run]').replaceChildren();
      if (id) setText(savedConfiguration.querySelector('summary'),
        copy.savedConfiguration.map(label => `${label} · ${id.slice(0, 8)}`));
    }
    runId = id;
    run = initial;
    series.clear();
    trainingEvents.length = 0;
    dataRows.replaceChildren();
    dataScroll.scrollTop = 0;
    seriesPicker.replaceChildren();
    seriesId = '';
    follow = true;
    cursor = 0;
    lastEvent = 0;
    drawn = '';
    render();
    if (runId) void poll(runId, token);
  }

  async function refresh() {
    const request = ++refreshToken;
    try {
      const response = await web.list();
      if (request !== refreshToken) return;
      history = response.runs.filter(item => item.kind === 'training');
      connected = true;
      message();
      const selected = history.find(item => item.id === runId) || history.find(active) || history[0];
      if (selected && !runId && !manuallyImported && results.hidden && selected.status !== 'failed') {
        autoView = selected.id;
        onlyWhenResultsEmpty = true;
      }
      if (selected && selected.id === runId) {
        const token = ++generation;
        clearTimeout(pollTimer);
        run = selected;
        render();
        void poll(runId, token);
        return;
      }
      selectRun(selected?.id || '', selected);
    } catch (error) {
      if (request !== refreshToken) return;
      connected = false;
      message(copy.disconnected, error.message);
      renderHistory();
    }
  }

  async function start() {
    if (starting || !connected) return;
    starting = true;
    message();
    renderHistory();
    try {
      const created = await web.start({kind: 'training'});
      refreshToken += 1;
      autoView = created.id;
      onlyWhenResultsEmpty = false;
      remember(created);
      selectRun(created.id, created);
      notifyCatalog(created);
    } catch (error) {
      await refresh();
      message(['无法启动训练。', 'Could not start training.'], error.message);
    } finally {
      starting = false;
      renderHistory();
    }
  }

  for (const element of card.querySelectorAll('[data-copy]')) setText(element, copy[element.dataset.copy]);
  lab.querySelector('.sw-section-heading').after(card);
  startButton.addEventListener('click', () => void start());
  find('[data-refresh]').addEventListener('click', () => void refresh());
  runPicker.addEventListener('change', () => {
    autoView = runPicker.value;
    onlyWhenResultsEmpty = false;
    selectRun(runPicker.value, history.find(item => item.id === runPicker.value));
  });
  lab.querySelector('[data-research-file]').addEventListener('change', () => {
    manuallyImported = true;
    autoView = '';
    resultRevision += 1;
  });
  configurationDetails.addEventListener('toggle', () => {
    if (!configurationDetails.open) return;
    const target = find('[data-training-config-current]');
    if (web.isAvailable) {
      void loadConfiguration(target, '/api/runs/training-configuration', copy.unavailableCurrent);
    } else {
      setText(target, copy.offline);
    }
    renderSavedConfiguration();
  });
  savedConfiguration.addEventListener('toggle', renderSavedConfiguration);
  timelineDetails.addEventListener('toggle', () => {
    if (!timelineDetails.open) stopPlayback();
    renderTimeline();
  });
  function selectTimelineMode(mode) {
    if (mode === timelineMode) return;
    timelineMode = mode;
    if (mode === 'data') stopPlayback();
    chartButton.setAttribute('aria-pressed', String(mode === 'chart'));
    dataButton.setAttribute('aria-pressed', String(mode === 'data'));
    renderTimeline();
  }
  chartButton.addEventListener('click', () => selectTimelineMode('chart'));
  dataButton.addEventListener('click', () => selectTimelineMode('data'));
  seriesPicker.addEventListener('change', () => {
    stopPlayback();
    seriesId = seriesPicker.value;
    follow = true;
    renderTimeline();
  });
  metricPicker.addEventListener('change', renderTimeline);
  seek.addEventListener('input', () => {
    stopPlayback();
    follow = false;
    cursor = Number(seek.value);
    renderTimeline();
  });
  latestButton.addEventListener('click', () => {
    stopPlayback();
    follow = true;
    renderTimeline();
  });
  playButton.addEventListener('click', () => {
    if (playing) stopPlayback();
    else {
      if (follow || cursor >= Number(seek.max)) cursor = 1;
      follow = false;
      playing = true;
      playTimer = setInterval(advance, 100);
    }
    renderTimeline();
  });
  resultButton.addEventListener('click', () => void viewResults(true));
  new ResizeObserver(renderTimeline).observe(find('[data-figure]'));
  new MutationObserver(() => {
    const visible = !lab.hidden;
    if (visible && !labVisible && web.isAvailable) {
      void refresh();
      renderTimeline();
      maybeViewResults();
    } else if (!visible && labVisible) {
      resultRevision += 1;
      stopPlayback();
    }
    labVisible = visible;
  }).observe(lab, {attributes: true, attributeFilter: ['hidden']});
  if (web.isAvailable) {
    renderHistory();
    void refresh();
  } else {
    message(copy.offline);
  }
})();
