(() => {
  'use strict';

  const changedEvent = 'little-signal-training-runs-changed';
  const copy = {
    title: ['从零训练模型', 'Train a new model'],
    start: ['训练并评估', 'Train and evaluate'],
    starting: ['正在启动…', 'Starting…'],
    lab: ['在研究台查看详情', 'View details in Research Lab'],
    open: ['打开最新评估', 'Open latest evaluation'],
    opening: ['正在打开评估…', 'Opening evaluation…'],
    noRuns: ['暂无训练记录。', 'No training runs yet.'],
    checking: ['正在连接训练服务…', 'Connecting to the training service…'],
    offline: ['通过本地网页服务打开此页，即可训练模型。', 'Open this page through the local web server to train a model.'],
    queued: ['等待运行', 'Queued'],
    baseline: ['正在准备基线数据', 'Preparing baseline data'],
    training: ['正在训练模型', 'Training model'],
    evaluation: ['正在评估留出市场', 'Evaluating held-out markets'],
    export: ['正在生成评估记录', 'Exporting evaluation records'],
    complete: ['训练与评估完成', 'Training and evaluation complete'],
    failed: ['训练失败', 'Training failed'],
    retry: ['连接暂时中断，正在重试。', 'Connection interrupted. Retrying.'],
    startError: ['无法启动训练。', 'Could not start training.'],
    openError: ['无法打开评估。', 'Could not open the evaluation.'],
  };

  const active = run => run?.status === 'queued' || run?.status === 'running';
  const count = new Intl.NumberFormat('en-US');

  function mount(container, {openEvaluation, showLab, catalogChanged}) {
    const web = globalThis.LittleSignalWeb;
    const i18n = globalThis.signalI18n;
    const panel = document.createElement('section');
    panel.className = 'sw-warehouse-training';
    panel.setAttribute('aria-labelledby', 'sw-warehouse-training-title');
    panel.innerHTML = `
      <div class="sw-warehouse-training-info">
        <h4 id="sw-warehouse-training-title"></h4>
        <p data-warehouse-training-status role="status" aria-live="polite" aria-atomic="true"></p>
        <progress data-warehouse-training-progress aria-labelledby="sw-warehouse-training-title" hidden></progress>
        <p data-warehouse-training-message role="status" hidden></p>
      </div>
      <div class="sw-warehouse-training-actions">
        <button type="button" class="sw-secondary" data-warehouse-training-start></button>
        <button type="button" class="sw-secondary" data-warehouse-training-lab></button>
        <button type="button" class="sw-secondary" data-warehouse-training-open hidden></button>
      </div>`;
    container.append(panel);

    const find = selector => panel.querySelector(selector);
    const start = find('[data-warehouse-training-start]');
    const lab = find('[data-warehouse-training-lab]');
    const open = find('[data-warehouse-training-open]');
    const status = find('[data-warehouse-training-status]');
    const progress = find('[data-warehouse-training-progress]');
    const message = find('[data-warehouse-training-message]');
    function setText(node, [zh, en]) {
      if (node.dataset.i18nZh !== zh || node.dataset.i18nEn !== en) i18n.setText(node, zh, en);
    }
    setText(find('h4'), copy.title);
    setText(lab, copy.lab);

    let current = null;
    let completed = null;
    let connected = false;
    let attempted = false;
    let starting = false;
    let opening = false;
    let playbackBusy = false;
    let polling = false;
    let timer;

    function render() {
      const total = current?.progress?.total;
      const done = current?.progress?.completed;
      const numerical = Number.isFinite(total) && total > 0 && Number.isFinite(done);
      const phase = current
        ? copy[current.status === 'failed' ? 'failed' : current.stage] || copy.queued
        : copy[connected ? 'noRuns' : !web?.isAvailable || attempted ? 'offline' : 'checking'];
      const suffix = current?.error ? ` · ${current.error}` : '';
      const fraction = numerical ? ` · ${count.format(done)} / ${count.format(total)}` : '';
      setText(status, [
        `${phase[0]}${fraction}${fraction ? ' 回合' : ''}${suffix}`,
        `${phase[1]}${fraction}${fraction ? ' episodes' : ''}${suffix}`,
      ]);
      status.dataset.error = current?.status === 'failed' ? 'true' : 'false';
      progress.hidden = !active(current);
      if (numerical) {
        progress.max = total;
        progress.value = done;
      } else {
        progress.removeAttribute('value');
      }
      start.disabled = !connected || starting || active(current);
      setText(start, copy[starting ? 'starting' : 'start']);
      open.hidden = !completed;
      open.disabled = opening || playbackBusy;
      lab.disabled = playbackBusy;
      setText(open, copy[opening ? 'opening' : 'open']);
    }

    function inform(labels, detail = '') {
      message.hidden = !labels;
      if (labels) setText(message, labels.map(label => detail ? `${label} ${detail}` : label));
    }

    function notify(run) {
      void catalogChanged();
      document.dispatchEvent(new CustomEvent(changedEvent, {
        detail: {source: 'warehouse', id: run.id, status: run.status},
      }));
    }

    function schedule(delay = 900) {
      if (timer !== undefined || polling || !active(current)) return;
      timer = setTimeout(poll, delay);
    }

    async function poll() {
      timer = undefined;
      if (!active(current) || polling) return;
      polling = true;
      const id = current.id;
      let delay = 900;
      try {
        const latest = await web.get(id);
        if (current?.id !== id) return;
        connected = true;
        current = latest;
        if (latest.status === 'completed' && latest.bundle_url) completed = latest;
        inform();
        render();
        if (!active(latest)) notify(latest);
      } catch (error) {
        inform(copy.retry, error.message);
        delay = 2500;
      } finally {
        polling = false;
        schedule(delay);
      }
    }

    function update(catalog) {
      attempted = true;
      connected = Boolean(catalog);
      if (catalog) {
        const runs = catalog.runs.filter(run => run.kind === 'training');
        const latest = runs.find(active) || runs[0];
        current = latest || null;
        completed = runs.find(run => run.status === 'completed' && run.bundle_url) || null;
      }
      render();
      schedule();
    }

    start.addEventListener('click', async () => {
      if (start.disabled) return;
      starting = true;
      inform();
      render();
      try {
        current = await web.start({kind: 'training'});
        notify(current);
        schedule(0);
      } catch (error) {
        inform(copy.startError, error.message);
        void catalogChanged();
      } finally {
        starting = false;
        render();
      }
    });
    open.addEventListener('click', async () => {
      if (!completed || opening) return;
      opening = true;
      inform();
      render();
      try {
        if (await openEvaluation(completed) === false) inform(copy.openError);
      } catch (error) {
        inform(copy.openError, error.message);
      } finally {
        opening = false;
        render();
      }
    });
    lab.addEventListener('click', () => {
      if (current) document.dispatchEvent(new CustomEvent(changedEvent, {
        detail: {source: 'warehouse', id: current.id, status: current.status, focusRun: true},
      }));
      showLab();
    });
    document.addEventListener(changedEvent, ({detail}) => {
      if (detail?.source === 'lab') void catalogChanged();
    });
    render();
    return Object.freeze({update, setPlaybackBusy(busy) {
      if (busy === playbackBusy) return;
      playbackBusy = busy;
      lab.disabled = busy;
      open.disabled = opening || busy;
    }});
  }

  globalThis.LittleSignalWarehouseTraining = Object.freeze({mount});
})();
