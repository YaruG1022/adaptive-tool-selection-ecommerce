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
    <div class="sw-training-controls" data-run-controls>
      <label><span data-copy="runs"></span><select data-agent-training-run disabled></select></label>
      <button type="button" data-refresh data-copy="refresh"></button>
    </div>
    <div data-run-detail hidden>
      <div class="sw-training-progress">
        <p data-agent-training-status role="status" aria-live="polite" aria-atomic="true"></p>
        <progress data-progress aria-labelledby="sw-training-title"></progress>
      </div>
      <div class="sw-training-results" data-results-row hidden>
        <button type="button" data-agent-training-results data-copy="view"></button>
        <a data-agent-training-download data-copy="download" download></a>
      </div>
      <div class="sw-training-timeline" data-timeline hidden>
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
    </div>`;

  const copy = {
    title: ['模型训练', 'Model training'], start: ['训练并评估', 'Train and evaluate'],
    runs: ['训练记录', 'Training runs'], refresh: ['刷新', 'Refresh'],
    view: ['查看评估结果', 'View evaluation'], download: ['下载评估记录', 'Download evaluation'],
    series: ['模型与随机种子', 'Model and seed'], metric: ['图表指标', 'Chart metric'],
    worth: ['期末净资产', 'Final net worth'], loss: ['平均训练损失', 'Mean training loss'],
    validation: ['检查点验证净资产', 'Checkpoint validation net worth'],
    episode: ['训练回合', 'Training episode'], epsilon: ['探索率', 'Exploration rate'],
    latest: ['最新进度', 'Latest'], play: ['回放训练', 'Play training'], pause: ['暂停回放', 'Pause playback'],
    queued: ['等待运行', 'Queued'], baseline: ['正在准备基线数据', 'Preparing baseline data'],
    training: ['正在训练模型', 'Training model'], evaluation: ['正在评估留出市场', 'Evaluating held-out markets'],
    export: ['正在生成评估记录', 'Exporting evaluation records'], complete: ['训练与评估完成', 'Training and evaluation complete'],
    starting: ['正在启动训练…', 'Starting training…'], loading: ['正在加载训练记录…', 'Loading training run…'],
    noRuns: ['暂无训练记录', 'No training runs yet'],
    offline: ['通过本地 Python 服务打开页面即可启动训练。', 'Open this page through the local Python server to start training.'],
    disconnected: ['无法连接训练服务。请通过本地 Python 服务打开页面。',
      'Could not connect to the training service. Open this page through the local Python server.'],
    retrying: ['连接暂时中断，正在重试。', 'Connection interrupted. Retrying.'],
    earlier: ['该回合还没有此指标的记录。', 'No value for this metric has been recorded by this episode.'],
    opening: ['正在加载评估结果…', 'Opening evaluation…'],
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
  const currency = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});
  const decimal = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 4});
  const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 1});
  const count = new Intl.NumberFormat('en-US');
  const series = new Map();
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
  let viewRevision = 0;
  let drawn = '';
  let refreshToken = 0;
  let preferredRun = '';
  let labVisible = !lab.hidden;

  function setText(element, labels) {
    if (element.dataset.i18nZh === labels[0] && element.dataset.i18nEn === labels[1]) return;
    globalThis.signalI18n.setText(element, ...labels);
  }

  function message(labels, error = '') {
    service.hidden = !labels;
    service.dataset.error = error ? 'true' : 'false';
    if (labels) setText(service, labels.map(label => error ? `${label} ${error}` : label));
  }

  function option(value, labels) {
    const element = document.createElement('option');
    element.value = value;
    setText(element, labels);
    return element;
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
    progress.hidden = run?.status === 'failed';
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

  function renderTimeline() {
    const selected = series.get(seriesId);
    const newest = selected?.training.at(-1)?.episode || 0;
    find('[data-timeline]').hidden = !newest;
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

  async function viewResults(openPanel = false) {
    if (!run?.bundle_url || bundleLoading || lab.hidden) return;
    const requested = runId;
    bundleLoading = true;
    renderStatus();
    try {
      const response = await fetch(run.bundle_url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const file = await response.blob();
      if (requested !== runId || lab.hidden) return;
      const shown = await globalThis.LittleSignalApp.importResearch(file);
      if (shown) {
        autoView = '';
        message();
        if (openPanel) {
          const heading = lab.querySelector('[data-research-results] h3');
          if (heading) {
            heading.tabIndex = -1;
            heading.focus();
          }
        }
      }
    } catch (error) {
      autoView = '';
      message(['无法打开评估结果。', 'Could not open the evaluation.'], error.message);
    } finally {
      bundleLoading = false;
      renderStatus();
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
      } else if (run.id === autoView && run.bundle_url) {
        void viewResults();
      }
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
    runId = id;
    run = initial;
    series.clear();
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
      const selected = history.find(item => item.id === preferredRun)
        || history.find(item => item.id === runId) || history.find(active) || history[0];
      preferredRun = '';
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
  runPicker.addEventListener('change', () => selectRun(runPicker.value,
    history.find(item => item.id === runPicker.value)));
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
      if (autoView === runId && run?.bundle_url) void viewResults();
    }
    labVisible = visible;
  }).observe(lab, {attributes: true, attributeFilter: ['hidden']});
  document.addEventListener(changedEvent, ({detail}) => {
    if (detail?.source !== 'warehouse') return;
    if (detail.focusRun || active(detail)) preferredRun = detail.id;
    if (!lab.hidden && web.isAvailable) void refresh();
  });

  if (web.isAvailable) {
    renderHistory();
    void refresh();
  } else {
    find('[data-run-controls]').hidden = true;
    message(copy.offline);
  }
})();
