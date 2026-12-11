const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function page() {
  const nodes = {};
  const node = name => nodes[name] ||= { textContent: '', setAttribute() {},
    append(child) { this.textContent += child.textContent; }, classList: { add() {}, remove() {} } };
  const context = vm.createContext({
    Date, URL, AbortController, setTimeout, clearTimeout, Promise,
    document: { querySelector: node, getElementById: id => node('#' + id), querySelectorAll: () => [],
      createElement: () => ({ textContent: '' }) },
    priceElement: node('.price'), timeElement: node('.time'), statusElement: node('.status'),
    PERIOD_RANGES: { day: 1, week: 7, month: 30 },
    cachedSeriesByPeriod: { day: [], week: [], month: [] }, selectedPeriod: 'day',
    changeBoardRenderer: { render() {} }, chartRenderer: { render() {} },
    fetch: async () => { throw Error('offline'); }
  });
  vm.runInContext(fs.readFileSync('price-model.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('market-model.js', 'utf8'), context);
  context.createEmptySeriesMap = () => ({ day: [], week: [], month: [] });
  const source = fs.readFileSync('script.js', 'utf8');
  vm.runInContext(source.slice(source.indexOf('// 最新主报价'), source.indexOf('// 功能：负责计算与渲染涨跌幅看板')), context);
  return { context, nodes };
}
const payload = points => ({ currency: 'CNY', unit: 'grams', chartData: { CNY: points }, updateFailed: false });
test('frontend retains real primary price and timestamp when refresh fails', async () => {
  const { context, nodes } = page();
  const timestamp = Date.now() - 300000;
  context.fetch = async () => ({ ok: true, json: async () => payload([[timestamp, 938.06]]) });
  await context.refreshPrimary();
  const time = nodes['.time'].textContent;
  context.fetch = async () => { throw Error('offline'); };
  await context.refreshPrimary();
  assert.equal(nodes['.price'].textContent, '938.06 CNY/克');
  assert.equal(nodes['.time'].textContent, time);
  assert.match(nodes['.status'].textContent, /更新失败.*保留/);
});
test('partial historical failure keeps old affected curve while updating successful periods', async () => {
  const { context, nodes } = page();
  context.cachedSeriesByPeriod.week = [[1000, 930]];
  context.fetch = async url => {
    if (url.includes('period=week')) throw Error('offline');
    return { ok: true, json: async () => payload([[2000, 940]]) };
  };
  await context.refreshHistory(false);
  assert.equal(JSON.stringify(context.cachedSeriesByPeriod.week), '[[1000,930]]');
  assert.equal(JSON.stringify(context.cachedSeriesByPeriod.day), '[[2000,940]]');
  assert.match(nodes['.history-status'].textContent, /7天曲线更新失败/);
});
test('initial latest failure can still show a real primary historical quote with failure notice', async () => {
  const { context, nodes } = page();
  await context.refreshPrimary();
  context.fetch = async () => ({ ok: true, json: async () => payload([[Date.now() - 300000, 938.06]]) });
  await context.refreshHistory(false);
  assert.equal(nodes['.price'].textContent, '938.06 CNY/克');
  assert.match(nodes['.status'].textContent, /更新失败/);
});

const marketPayload = (asset = 'bitcoin', symbol = 'BTC-USD') => {
  const time = Date.now() - 60000;
  return { asset, symbol, currency: 'USD', unit: asset === 'bitcoin' ? 'BTC' : '股', source: 'Yahoo Finance',
    series: [[time - 86400000, 80000], [time, 81000]], price: 81000, dataTimestamp: time, updateFailed: false };
};
const flush = () => new Promise(resolve => setImmediate(resolve));

test('a late gold response cannot overwrite Bitcoin after switching assets', async () => {
  const { context, nodes } = page();
  let finishGold;
  context.fetch = async url => {
    if (url.includes('/api/market')) return { ok: true, json: async () => marketPayload() };
    return new Promise(resolve => { finishGold = resolve; });
  };
  const old = context.refreshPrimary();
  context.selectAsset(context.MarketPriceModel.assets.bitcoin);
  await flush();
  assert.equal(nodes['.price'].textContent, '81.0K USD/BTC');
  finishGold({ ok: true, json: async () => payload([[Date.now(), 938]]) });
  await old;
  assert.equal(nodes['.price'].textContent, '81.0K USD/BTC');
  assert.match(nodes['.asset-label'].textContent, /比特币/);
});

test('switching to a failing stock clears the previous asset price and chart', async () => {
  const { context, nodes } = page();
  context.fetch = async () => ({ ok: true, json: async () => payload([[Date.now(), 938]]) });
  await context.refreshPrimary();
  context.fetch = async () => ({ ok: false, json: async () => ({ error: '该股票代码未找到或暂无行情' }) });
  context.selectAsset(context.MarketPriceModel.stock('ZZZZZZZZ'));
  await flush();
  assert.equal(nodes['.price'].textContent, '暂无数据');
  assert.match(nodes['.status'].textContent, /股票代码未找到/);
  assert.equal(context.cachedSeriesByPeriod.day.length, 0);
});

test('Bitcoin outage retains only its own price and history', async () => {
  const { context, nodes } = page();
  context.fetch = async () => ({ ok: true, json: async () => marketPayload() });
  context.selectAsset(context.MarketPriceModel.assets.bitcoin);
  await flush();
  const history = JSON.stringify(context.cachedSeriesByPeriod);
  context.fetch = async () => { throw Error('offline'); };
  await context.refreshPrices();
  assert.equal(nodes['.price'].textContent, '81.0K USD/BTC');
  assert.match(nodes['.status'].textContent, /更新失败.*保留/);
  assert.equal(JSON.stringify(context.cachedSeriesByPeriod), history);
});

test('longer periods pause auto switching and day resumes with fresh comparisons', async () => {
  const { context, nodes } = page();
  const source = fs.readFileSync('script.js', 'utf8');
  const now = Date.now();
  const samples = (base, current) => [-420, -390, -365, -60, -30, -5]
    .map((minutes, index) => [now + minutes * 60000, index < 3 ? base : current]);
  context.fetch = async url => ({ ok: true, json: async () => url.includes('/api/market')
    ? { ...marketPayload(), series: samples(80000, 81000) }
    : payload(samples(930, 931)) });
  let tick;
  let press;
  const selected = [];
  context.setInterval = callback => { tick = callback; return 1; };
  context.clearInterval = () => { tick = null; };
  context.selectAsset = asset => selected.push(asset.type);
  context.document.addEventListener = () => {};
  context.document.querySelector = () => null;
  const button = context.document.getElementById('autoSwitchButton');
  button.addEventListener = (_, callback) => { press = callback; };
  vm.runInContext(source.slice(source.indexOf('const autoSwitch ='), source.indexOf('// Keep the selector separate')), context);

  press({ stopPropagation() {} });
  await flush();
  assert.equal(nodes['#autoSwitchButton'].textContent, '自动切换中');
  assert.deepEqual(selected, []);
  const inFlight = tick();
  const pickPeriod = period => {
    context.selectedPeriod = period;
    vm.runInContext('autoSwitch.syncPeriod()', context);
  };
  for (const period of ['week', 'month']) {
    pickPeriod(period);
    assert.equal(tick, null);
    assert.equal(button.textContent, '自动切换已暂停');
  }
  await inFlight;
  assert.deepEqual(selected, []);

  pickPeriod('day');
  await flush();
  assert.equal(button.textContent, '自动切换中');
  assert.deepEqual(selected, []);
  await tick();
  assert.deepEqual(selected, ['bitcoin']);

  press({ stopPropagation() {} });
  assert.equal(tick, null);
  assert.equal(button.textContent, '自动切换');
});

test('six hour comparison ignores a single outlier and excludes old data', () => {
  const now = Date.now();
  const model = require('../market-model.js');
  const points = [-420, -390, -365, -60, -30, -5]
    .map((minutes, index) => [now + minutes * 60000, index === 5 ? 120 : 100]);
  assert.equal(model.sixHourMove(points, now), 0);
  assert.equal(model.sixHourMove(points, now + 120 * 60000), null);
});
