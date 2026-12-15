(() => {
  'use strict';

  const i18n = globalThis.signalI18n;
  const research = globalThis.LittleSignalResearchView;
  const columns = [
    ['营业日', 'Day'],
    ['调查决策', 'Investigation'],
    ['工具费', 'Tool fees'],
    ['订货', 'Ordered'],
    ['销量', 'Sold'],
    ['缺货', 'Unfilled'],
    ['净资产', 'Net worth'],
  ];

  function append(parent, tag, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function textPair(node, zh, en) {
    if (node.dataset.i18nZh !== zh || node.dataset.i18nEn !== en) i18n.setText(node, zh, en);
  }

  function terminal(day) {
    return day.stop_minute === null;
  }

  function actionText(day) {
    if (terminal(day)) return ['期末结算', 'Final settlement'];
    const calls = day.tools.map(tool => research.toolNames[tool.id] || [tool.id, tool.id]);
    calls.push(['停止调查', 'Stop investigation']);
    return [0, 1].map(language => calls.map(labels => labels[language]).join(' → '));
  }

  function mount(container, {selectDay}) {
    container.classList.add('sw-warehouse-data');
    const heading = append(container, 'h4');
    heading.id = 'sw-warehouse-data-heading';
    textPair(heading, '逐日经营数据', 'Daily operating data');

    const empty = append(container, 'p', 'sw-warehouse-data-empty');
    textPair(empty, '选择有经营记录的运行后，这里会显示逐日数据。', 'Select a run with operating records to view its daily data.');

    const summary = append(container, 'dl', 'sw-warehouse-data-summary');
    summary.setAttribute('data-warehouse-data-summary', '');
    const metric = (attribute, labels) => {
      const item = append(summary, 'div');
      const label = append(item, 'dt');
      textPair(label, ...labels);
      const value = append(item, 'dd');
      value.setAttribute(attribute, '');
      return {label, value};
    };
    const netWorth = metric('data-warehouse-data-net-worth', ['最新净资产', 'Latest net worth']);
    const fees = metric('data-warehouse-data-fees', ['累计工具费', 'Total tool fees']);
    const unfilled = metric('data-warehouse-data-unfilled', ['累计缺货件数', 'Total unfilled units']);

    const scroll = append(container, 'div', 'sw-warehouse-data-scroll');
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-labelledby', heading.id);
    const table = append(scroll, 'table', 'sw-warehouse-data-table');
    table.setAttribute('data-warehouse-data-table', '');
    const header = append(append(table, 'thead'), 'tr');
    columns.forEach(labels => {
      const th = append(header, 'th');
      th.scope = 'col';
      textPair(th, ...labels);
    });
    const body = append(table, 'tbody');

    let displayedRecord = null;
    let rows = [];
    let selection = -1;
    let totalFees = 0;
    let totalUnfilled = 0;
    let wasVisible = false;

    function appendDay(day, index, fragment) {
      const row = append(fragment, 'tr');
      const dayCell = append(row, 'th');
      dayCell.scope = 'row';
      const button = append(dayCell, 'button');
      button.type = 'button';
      button.value = String(index);
      button.setAttribute('data-warehouse-data-day', '');
      const result = day.settlement;
      textPair(button, `第 ${result.day} 天`, `Day ${result.day}`);
      button.addEventListener('click', () => selectDay(index));
      textPair(append(row, 'td', 'sw-warehouse-data-action'), ...actionText(day));
      const dayFees = day.tools.reduce((sum, tool) => sum + tool.fee_cents, 0);
      for (const value of [research.cents(dayFees), result.ordered_units, result.sold_units,
        result.unfilled_units, research.cents(result.net_worth_cents)]) append(row, 'td').textContent = value;
      rows.push({row, button});
      totalFees += dayFees;
      totalUnfilled += result.unfilled_units;
    }

    function revealSelection() {
      const selected = rows[selection]?.row;
      if (!selected) return;
      const bounds = scroll.getBoundingClientRect();
      const row = selected.getBoundingClientRect();
      const headerHeight = header.getBoundingClientRect().height;
      if (row.top < bounds.top + headerHeight) scroll.scrollTop += row.top - bounds.top - headerHeight;
      else if (row.bottom > bounds.bottom) scroll.scrollTop += row.bottom - bounds.bottom;
    }

    function render(record, dayIndex, revealedCount = 0) {
      const days = record?.episode && Array.isArray(record.records) ? record.records : [];
      const count = Math.min(days.length, revealedCount);
      if (record !== displayedRecord || count < rows.length) {
        displayedRecord = record;
        body.replaceChildren();
        rows = [];
        selection = -1;
        totalFees = 0;
        totalUnfilled = 0;
        scroll.scrollTop = 0;
      }

      const lastDay = days[count - 1];
      empty.hidden = Boolean(lastDay);
      summary.hidden = !lastDay;
      scroll.hidden = !lastDay;
      if (!lastDay) {
        wasVisible = false;
        return;
      }

      if (rows.length < count) {
        const fragment = document.createDocumentFragment();
        for (let index = rows.length; index < count; index++) appendDay(days[index], index, fragment);
        body.append(fragment);
        if (terminal(lastDay)) textPair(netWorth.label, '期末净资产', 'Final net worth');
        else textPair(netWorth.label, '最新净资产', 'Latest net worth');
        netWorth.value.textContent = research.cents(lastDay.settlement.net_worth_cents);
        fees.value.textContent = research.cents(totalFees);
        unfilled.value.textContent = totalUnfilled;
      }

      const selectedIndex = rows[dayIndex] ? dayIndex : -1;
      const changed = selectedIndex !== selection;
      if (changed) {
        const previous = rows[selection];
        if (previous) {
          delete previous.row.dataset.selected;
          previous.button.removeAttribute('aria-current');
        }
        selection = selectedIndex;
        if (selection >= 0) {
          rows[selection].row.dataset.selected = 'true';
          rows[selection].button.setAttribute('aria-current', 'date');
        }
      }
      const visible = scroll.clientHeight > 0;
      if (visible && (changed || !wasVisible)) revealSelection();
      wasVisible = visible;
    }

    render(null, -1);
    return Object.freeze({render});
  }

  globalThis.LittleSignalWarehouseData = Object.freeze({mount});
})();
