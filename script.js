// =============== 页面变量 ===============
const priceElement = document.querySelector('.price');
const timeElement = document.querySelector('.time');
const statusElement = document.querySelector('.status');
const changeValueElements = document.querySelectorAll('.change-value');
const changeExtraElements = document.querySelectorAll('.change-extra');
const fullscreenButton = document.getElementById('fullscreenButton');
const backgroundCanvas = document.getElementById('backgroundChart');
const backgroundCtx = backgroundCanvas ? backgroundCanvas.getContext('2d') : null;
const changeCards = document.querySelectorAll('.change-card');

let selectedPeriod = 'day';

function readSafeAreaInsets() {
  const style = getComputedStyle(document.body);
  return Object.fromEntries(['top', 'right', 'bottom', 'left'].map(side =>
    [side, parseFloat(style.getPropertyValue(`padding-${side}`)) || 0]));
}

const PERIOD_RANGES = {
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 30 * 24 * 60 * 60 * 1000
};

function createEmptySeriesMap() {
  return Object.fromEntries(Object.keys(PERIOD_RANGES).map((key) => [key, []]));
}

let cachedSeriesByPeriod = createEmptySeriesMap();

function updateCardSelectionUI() {
  changeCards.forEach((card) => {
    const period = card.getAttribute('data-card-period');
    const isActive = period === selectedPeriod;
    card.classList.toggle('active', isActive);
    card.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
}

function setSelectedPeriod(period) {
  if (!Object.prototype.hasOwnProperty.call(PERIOD_RANGES, period)) {
    return;
  }
  if (selectedPeriod === period) {
    return;
  }
  selectedPeriod = period;
  updateCardSelectionUI();
  chartRenderer.render(cachedSeriesByPeriod, selectedPeriod, true, lastPrimary);
  autoSwitch.syncPeriod();
}

// 功能：管理布局高度并彻底关闭滚动
const layoutController = (() => {
  // Canvas, content and controls share one visible viewport, including Safari toolbar/keyboard changes.
  function setAppHeight() {
    const viewport = window.visualViewport;
    const style = document.documentElement.style;
    style.setProperty('--app-height', `${viewport?.height || window.innerHeight}px`);
    style.setProperty('--app-width', `${viewport?.width || document.documentElement.clientWidth || window.innerWidth}px`);
    style.setProperty('--app-left', `${viewport?.offsetLeft || 0}px`);
    style.setProperty('--app-top', `${viewport?.offsetTop || 0}px`);
  }

  // 功能：禁用浏览器滚轮与触摸滚动
  function disableManualScroll() {
    const preventScrollHandler = (event) => {
      if (event.target.closest?.('dialog, input, select, #fullscreenButton')) return;
      event.preventDefault();
    };
    window.addEventListener('wheel', preventScrollHandler, { passive: false });
    window.addEventListener('touchmove', preventScrollHandler, { passive: false });
  }

  setAppHeight();
  disableManualScroll();
  window.visualViewport?.addEventListener('resize', setAppHeight);
  window.visualViewport?.addEventListener('scroll', setAppHeight);
  window.addEventListener('resize', setAppHeight);
  function settleViewport() {
    setAppHeight();
    requestAnimationFrame(setAppHeight);
    setTimeout(setAppHeight, 350);
  }
  window.addEventListener('orientationchange', settleViewport);
  window.addEventListener('pageshow', settleViewport);

  return {
    refreshHeight: setAppHeight
  };
})();



// 功能：负责管理全屏进入/退出
const fullscreenController = (() => {
  let active = false;
  let pending = false;
  let nativeActive = false;

  function setMode(enabled) {
    active = enabled;
    document.body.classList.toggle('fullscreen', enabled);
    const color = enabled ? '#000' : '#f0f0f0';
    document.documentElement.style.backgroundColor = color;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
    fullscreenButton.textContent = enabled ? '退出全屏' : '全屏';
    fullscreenButton.setAttribute('aria-pressed', String(enabled));
    layoutController.refreshHeight();
  }

  // iPhone Safari has no page Fullscreen API; keep an explicit, stable display-mode toggle.
  async function requestFullscreen() {
    if (pending || active) return;
    setMode(true);
    if (typeof document.documentElement.requestFullscreen !== 'function') return;
    pending = true;
    try {
      await document.documentElement.requestFullscreen();
      nativeActive = Boolean(document.fullscreenElement);
    } catch (_) { /* The display mode remains usable if Safari denies native fullscreen. */ }
    finally { pending = false; }
  }

  async function exitFullscreen() {
    if (pending || !active) return;
    if (!document.fullscreenElement) { setMode(false); return; }
    pending = true;
    try {
      await document.exitFullscreen();
    } catch (_) { /* Keep the button consistent with the browser's actual state. */ }
    finally {
      nativeActive = Boolean(document.fullscreenElement);
      setMode(nativeActive);
      pending = false;
    }
  }

  function toggleMode() {
    if (active) exitFullscreen(); else requestFullscreen();
  }

  // Safari may omit the compatibility click after a slightly moving touch.
  // Activate on release and consume its subsequent click, without affecting mouse/keyboard clicks.
  let gesture = null;
  let handledTouch = false;
  const TAP_SLOP = 12;
  function startTouch(id, x, y) {
    handledTouch = true;
    gesture = { id, x, y, moved: false };
  }
  function moveTouch(id, x, y) {
    if (gesture?.id === id && Math.hypot(x - gesture.x, y - gesture.y) > TAP_SLOP) gesture.moved = true;
  }
  function endTouch(id, x, y) {
    if (gesture?.id !== id) return;
    moveTouch(id, x, y);
    const activate = !gesture.moved;
    gesture = null;
    if (activate) toggleMode();
  }
  if (typeof window.PointerEvent === 'function') {
    fullscreenButton.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse') { handledTouch = false; gesture = null; return; }
      if (event.isPrimary === false) { gesture = null; return; }
      startTouch(event.pointerId, event.clientX, event.clientY);
      try { fullscreenButton.setPointerCapture?.(event.pointerId); } catch (_) {}
    });
    fullscreenButton.addEventListener('pointermove', event => moveTouch(event.pointerId, event.clientX, event.clientY));
    fullscreenButton.addEventListener('pointerup', event => {
      if (event.pointerType === 'mouse') return;
      event.stopPropagation();
      endTouch(event.pointerId, event.clientX, event.clientY);
    });
    fullscreenButton.addEventListener('pointercancel', () => { gesture = null; });
  } else {
    let compatibilityClickUntil = 0;
    fullscreenButton.addEventListener('touchstart', event => {
      if (event.touches.length !== 1) { gesture = null; return; }
      const point = event.changedTouches[0];
      startTouch(point.identifier, point.clientX, point.clientY);
    }, { passive: true });
    fullscreenButton.addEventListener('touchmove', event => {
      if (event.touches.length !== 1) { gesture = null; return; }
      const point = event.changedTouches[0];
      moveTouch(point.identifier, point.clientX, point.clientY);
    }, { passive: true });
    fullscreenButton.addEventListener('touchend', event => {
      compatibilityClickUntil = Date.now() + 700;
      event.preventDefault();
      event.stopPropagation();
      const point = event.changedTouches[0];
      if (point) endTouch(point.identifier, point.clientX, point.clientY);
    }, { passive: false });
    fullscreenButton.addEventListener('touchcancel', () => { gesture = null; });
    fullscreenButton.addEventListener('mousedown', () => {
      if (Date.now() > compatibilityClickUntil) handledTouch = false;
    });
  }
  fullscreenButton.addEventListener('click', event => {
    event.stopPropagation();
    if (handledTouch && event.detail !== 0) { event.preventDefault(); return; }
    toggleMode();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) exitFullscreen();
  });

  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) {
      nativeActive = true;
      setMode(true);
    } else if (nativeActive) {
      nativeActive = false;
      setMode(false);
    }
  });

  return {
    requestFullscreen,
    exitFullscreen
  };
})();

// 功能：负责在背景绘制折线图
const chartRenderer = (() => {
  if (!backgroundCanvas || !backgroundCtx) {
    return { render() {} };
  }

  const ANIMATION_DURATION = 650;
  let cachedSeries = [];
  let animationFrame = null;
  let resizeFrame = null;
  let animationStartTime = 0;
  let lastDrawProgress = 1;

  function resizeCanvas() {
    const width = backgroundCanvas.clientWidth;
    const height = backgroundCanvas.clientHeight;

    if (!width || !height) {
      return null;
    }

    const devicePixelRatio = window.devicePixelRatio || 1;
    backgroundCanvas.width = width * devicePixelRatio;
    backgroundCanvas.height = height * devicePixelRatio;
    backgroundCtx.setTransform(1, 0, 0, 1, 0, 0);
    backgroundCtx.scale(devicePixelRatio, devicePixelRatio);

    return { width, height };
  }

  function cancelAnimation() {
    if (animationFrame) {
      cancelAnimationFrame(animationFrame);
      animationFrame = null;
    }
  }

  function interpolateSeries(progress) {
    if (!Array.isArray(cachedSeries) || cachedSeries.length === 0) {
      return [];
    }

    if (cachedSeries.length === 1) {
      return [cachedSeries[0]];
    }

    const totalSegments = cachedSeries.length - 1;
    const scaledIndex = Math.min(Math.max(progress, 0), 1) * totalSegments;
    const endIndex = Math.floor(scaledIndex);
    const fraction = scaledIndex - endIndex;
    const visible = cachedSeries.slice(0, Math.min(endIndex + 1, cachedSeries.length));

    if (fraction > 0 && endIndex + 1 < cachedSeries.length) {
      const [startTime, startPrice] = cachedSeries[endIndex];
      const [endTime, endPrice] = cachedSeries[endIndex + 1];
      visible.push([
        startTime + (endTime - startTime) * fraction,
        startPrice + (endPrice - startPrice) * fraction
      ]);
    }

    if (visible.length === 0 && cachedSeries.length > 0) {
      visible.push(cachedSeries[0]);
    }

    return visible;
  }

  function draw(progress = 1) {
    const dimensions = resizeCanvas();
    if (!dimensions) {
      return;
    }

    const { width, height } = dimensions;
    const trend = document.querySelector('.trend-window');
    const plotInLane = trend && !document.body.classList.contains('fullscreen');
    const rangeTitle = { day: '24 小时', week: '7 天', month: '30 天' }[selectedPeriod];
    const highlights = document.getElementById('trend-title');
    if (highlights) highlights.textContent = rangeTitle + '走势';
    if (trend) trend.querySelector('.trend-empty').hidden = cachedSeries.length > 0;
    if (cachedSeries.length === 0 && trend) {
      for (const id of ['trend-high', 'trend-low', 'trend-start', 'trend-end']) {
        document.getElementById(id).textContent = '';
      }
      trend.querySelector('.trend-empty').textContent = '此时段暂无历史行情';
    }
    backgroundCtx.clearRect(0, 0, width, height);
    backgroundCtx.globalAlpha = plotInLane ? 0.88 : 0.6;
    document.querySelector('.chart-description').textContent = '';

    if (!Array.isArray(cachedSeries) || cachedSeries.length === 0) {
      return;
    }

    const safeArea = readSafeAreaInsets();

    const times = cachedSeries.map(([timestamp]) => timestamp);
    const prices = cachedSeries.map(([, price]) => price);

    const minTime = Math.min(...times);
    const maxTime = Math.max(...times);
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);

    const timeRange = maxTime - minTime || 1;
    const priceRange = maxPrice - minPrice || 1;

    // Keep both extrema in clear lanes outside the central content.
    const canvasRect = backgroundCanvas.getBoundingClientRect();
    function canvasBounds(element) {
      const rect = element.getBoundingClientRect();
      return { top: rect.top - canvasRect.top, bottom: rect.bottom - canvasRect.top,
        left: rect.left - canvasRect.left, right: rect.right - canvasRect.left,
        width: rect.width, height: rect.height };
    }
    const content = canvasBounds(document.querySelector('.container'));
    const lanes = GoldChartLayout.lanes(height, safeArea, content);
    const lane = plotInLane ? canvasBounds(trend) : null;
    const verticalOffset = lane ? lane.top + 5 : lanes.plotHigh;
    const chartHeight = lane ? Math.max(1, lane.height - 10) : lanes.plotLow - lanes.plotHigh;
    const xMin = lane ? lane.left + 4 : 0;
    const xMax = lane ? lane.right - 4 : width;
    if (trend && (progress === 1 || progress === 0)) {
      const formatValue = value => MarketPriceModel.formatPrice(value, currentAsset);
      const crossesDate = new Date(minTime).toDateString() !== new Date(maxTime).toDateString();
      const timeFormatter = new Intl.DateTimeFormat('zh-CN', {
        ...(selectedPeriod === 'day' && !crossesDate ? {} : { month: 'numeric', day: 'numeric' }),
        hour: '2-digit', minute: '2-digit', hour12: false
      });
      document.getElementById('trend-high').textContent = '最高 ' + formatValue(maxPrice);
      document.getElementById('trend-low').textContent = '最低 ' + formatValue(minPrice);
      document.getElementById('trend-start').textContent = timeFormatter.format(minTime);
      document.getElementById('trend-end').textContent = maxTime === minTime ? '' : timeFormatter.format(maxTime);
    }

    const toX = (timestamp) => {
      const ratio = (timestamp - minTime) / timeRange;
      const x = lane && minTime === maxTime ? (xMin + xMax) / 2 : xMin + ratio * (xMax - xMin);
      return Math.min(xMax, Math.max(xMin, x));
    };
    const toY = (price) => {
      const normalized = (price - minPrice) / priceRange;
      return minPrice === maxPrice ? verticalOffset + chartHeight / 2 : verticalOffset + chartHeight - normalized * chartHeight;
    };

    const visibleSeries = interpolateSeries(progress);

    if (visibleSeries.length === 0) {
      return;
    }

    if (visibleSeries.length === 1) {
      const [timestamp, price] = visibleSeries[0];
      const x = toX(timestamp);
      const y = toY(price);
      backgroundCtx.beginPath();
      backgroundCtx.arc(x, y, 3, 0, Math.PI * 2);
      backgroundCtx.fillStyle = lane ? '#82621e' : 'rgba(236, 198, 76, 0.95)';
      backgroundCtx.fill();
      if (progress === 1) drawLabels();
      return;
    }

    const firstPoint = visibleSeries[0];
    const lastPoint = visibleSeries[visibleSeries.length - 1];

    // 绘制折线
    backgroundCtx.beginPath();
    visibleSeries.forEach(([timestamp, price], index) => {
      const x = toX(timestamp);
      const y = toY(price);
      if (index === 0) {
        backgroundCtx.moveTo(x, y);
      } else {
        backgroundCtx.lineTo(x, y);
      }
    });
    backgroundCtx.lineWidth = 3.2;
    backgroundCtx.lineJoin = 'round';
    backgroundCtx.lineCap = 'round';
    backgroundCtx.strokeStyle = lane ? '#82621e' : 'rgba(236, 198, 76, 0.78)';
    backgroundCtx.stroke();

    // 绘制填充区域
    const fillBaselineY = lane ? lane.bottom : height - safeArea.bottom;
    const gradient = backgroundCtx.createLinearGradient(0, verticalOffset, 0, fillBaselineY);
    gradient.addColorStop(0, lane ? '#a4833860' : 'rgba(236, 198, 76, 0.26)');
    gradient.addColorStop(1, lane ? '#a4833800' : 'rgba(236, 198, 76, 0.025)');

    backgroundCtx.beginPath();
    backgroundCtx.moveTo(toX(firstPoint[0]), fillBaselineY);
    visibleSeries.forEach(([timestamp, price]) => {
      backgroundCtx.lineTo(toX(timestamp), toY(price));
    });
    backgroundCtx.lineTo(toX(lastPoint[0]), fillBaselineY);
    backgroundCtx.closePath();
    backgroundCtx.fillStyle = gradient;
    backgroundCtx.fill();
    if (progress === 1) drawLabels();

    function drawLabels() {
      backgroundCtx.globalAlpha = 1;
      const fontSize = Math.max(13, Math.min(22, width * .016, height * .045));
      backgroundCtx.font = `600 ${fontSize}px Arial, sans-serif`;
      const extrema = minPrice === maxPrice ? [['最高/最低', maxPrice]] : [['最高', maxPrice], ['最低', minPrice]];
      const descriptions = [];
      for (const [name, value] of extrema) {
        const text = `${name} ${MarketPriceModel.formatPrice(value, currentAsset)} ${currentCurrency === 'CNY' ? '元' : currentCurrency}`;
        descriptions.push(text);
        if (lane) continue;
        const point = cachedSeries.find(([, price]) => price === value);
        const anchor = { x: toX(point[0]), y: toY(value) };
        // Keep text outside the quote/cards even though the compressed curve runs behind them.
        const labelAnchor = { x: anchor.x, y: value === maxPrice ? lanes.high : lanes.low };
        const label = GoldChartLayout.label(labelAnchor, backgroundCtx.measureText(text).width, width, safeArea,
          [canvasBounds(fullscreenButton), canvasBounds(document.getElementById('assetSwitchButton')),
            canvasBounds(document.getElementById('autoSwitchButton'))], fontSize);
        const labelColor = value === maxPrice ? '#e1bd69' : '#b9b7a9';
        backgroundCtx.strokeStyle = labelColor;
        backgroundCtx.fillStyle = labelColor;
        backgroundCtx.lineWidth = 1.5;
        backgroundCtx.beginPath();
        backgroundCtx.moveTo(anchor.x, anchor.y);
        backgroundCtx.lineTo(anchor.x, labelAnchor.y);
        backgroundCtx.lineTo(label.end, labelAnchor.y);
        backgroundCtx.stroke();
        backgroundCtx.textBaseline = 'bottom';
        backgroundCtx.fillText(text, label.x, labelAnchor.y - 6);
      }
      document.querySelector('.chart-description').textContent = `${currentAsset.name}，当前${{day: '24小时', week: '7天', month: '30天'}[selectedPeriod]}，${descriptions.join('，')}，单位${currentCurrency}/${currentAsset.unit}`;
    }
  }

  function startAnimation() {
    cancelAnimation();
    animationStartTime = performance.now();

    const step = (timestamp) => {
      const progress = Math.min((timestamp - animationStartTime) / ANIMATION_DURATION, 1);
      lastDrawProgress = progress;
      draw(progress);

      if (progress < 1) {
        animationFrame = requestAnimationFrame(step);
      } else {
        animationFrame = null;
      }
    };

    animationFrame = requestAnimationFrame(step);
  }

  function requestStaticDraw(progress = 1) {
    if (animationFrame) {
      return;
    }

    const clampedProgress = Math.min(Math.max(progress, 0), 1);

    if (resizeFrame) {
      cancelAnimationFrame(resizeFrame);
    }

    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = null;
      draw(clampedProgress);
      lastDrawProgress = clampedProgress;
    });
  }

  window.addEventListener('resize', () => requestStaticDraw(lastDrawProgress));
  window.addEventListener('orientationchange', () => requestStaticDraw(lastDrawProgress));

  new ResizeObserver(() => { layoutController.refreshHeight(); requestStaticDraw(); }).observe(document.querySelector('.container'));
  new MutationObserver(() => requestStaticDraw()).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  window.visualViewport?.addEventListener('resize', () => requestStaticDraw());
  window.visualViewport?.addEventListener('scroll', () => requestStaticDraw());
  requestStaticDraw();

  return {
    render(seriesByPeriod = {}, period = 'day', shouldAnimate = false, quote = null) {
      const activePeriod = Object.prototype.hasOwnProperty.call(PERIOD_RANGES, period) ? period : 'day';
      const rawSeries = Array.isArray(seriesByPeriod[activePeriod]) ? seriesByPeriod[activePeriod] : [];
      cachedSeries = rawSeries.filter((point) => Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && point[1] > 0);

      // Never invent a historical period, or let an older quote move the trend backwards.
      if (cachedSeries.length && Number.isFinite(quote?.timestamp) && Number.isFinite(quote?.price) && quote.price > 0) {
        const [endTime, endPrice] = cachedSeries.at(-1);
        if (quote.timestamp > endTime) cachedSeries.push([quote.timestamp, quote.price]);
        else if (quote.timestamp === endTime && quote.price !== endPrice) cachedSeries[cachedSeries.length - 1] = [quote.timestamp, quote.price];
      }

      if (resizeFrame) {
        cancelAnimationFrame(resizeFrame);
        resizeFrame = null;
      }

      if (cachedSeries.length < 2) {
        cancelAnimation();
        requestStaticDraw();
        return;
      }

      if (shouldAnimate && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        lastDrawProgress = 0;
        startAnimation();
      } else {
        cancelAnimation();
        requestStaticDraw();
      }
    }
  };
})();

// 最新主报价每分钟更新；历史趋势每五分钟更新。
const API_BASE = 'https://api.goldprice.yanrrd.com';
const historyStatusElement = document.querySelector('.history-status');
let currentAsset = MarketPriceModel.assets.gold;
let currentCurrency = 'CNY';
let refreshEpoch = 0;
let refreshInProgressEpoch = 0;
const activeRequests = new Set();
let lastPrimary = null;
let primaryFailed = false;
let lastHistoryRefresh = 0;
let refreshInProgress = false;

async function fetchPayload(path) {
  const controller = new AbortController();
  activeRequests.add(controller);
  const timeout = setTimeout(() => controller.abort(), 22000);
  try {
    const response = await fetch(path.startsWith('/api/') ? path : `${API_BASE}${path}`, { signal: controller.signal });
    if (!response.ok) {
      if (path.startsWith('/api/')) {
        const body = await response.json().catch(() => ({}));
        throw Error(body.error || '暂时无法获取行情');
      }
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally { clearTimeout(timeout); activeRequests.delete(controller); }
}

// 报价时间：当天只显示时分，其余显示月日；附带“几分钟前”，远处一眼可判断数据新旧。
function formatQuoteTime(timestamp, now = Date.now()) {
  const date = new Date(timestamp);
  const pad = value => String(value).padStart(2, '0');
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay = new Date(now).toDateString() === date.toDateString();
  const absolute = sameDay ? clock : `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`;
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60000));
  const relative = minutes < 1 ? '刚刚' : minutes < 60 ? `${minutes} 分钟前` :
    minutes < 1440 ? `${Math.floor(minutes / 60)} 小时前` : `${Math.floor(minutes / 1440)} 天前`;
  return `报价 ${absolute} · ${relative}`;
}

// 同一资产的报价变动时短暂闪烁红/绿（涨红跌绿），切换资产不闪。
let renderedQuote = null;
function flashPriceChange() {
  const key = `${currentAsset.type}:${currentAsset.symbol}`;
  const price = lastPrimary?.price;
  const previous = renderedQuote;
  renderedQuote = price == null ? null : { key, price };
  if (!previous || price == null || previous.key !== key || previous.price === price) return;
  priceElement.classList.remove('tick-up', 'tick-down');
  void priceElement.offsetWidth; // 重新触发同名动画
  priceElement.classList.add(price > previous.price ? 'tick-up' : 'tick-down');
}

function renderPrimary() {
  const timestamp = lastPrimary?.timestamp;
  priceElement.textContent = lastPrimary ? `${MarketPriceModel.formatPrice(lastPrimary.price, currentAsset)} ` : '暂无数据';
  if (lastPrimary) {
    const unit = document.createElement('span');
    unit.className = 'price-unit';
    unit.textContent = `${currentCurrency}/${currentAsset.unit}`;
    priceElement.append(unit);
  }
  priceElement.title = lastPrimary ? `${lastPrimary.price.toFixed(2)} ${currentCurrency}/${currentAsset.unit}` : '';
  flashPriceChange();
  timeElement.textContent = timestamp ? formatQuoteTime(timestamp) : '—';
  timeElement.title = timestamp ? new Date(timestamp).toLocaleString('zh-CN', { hour12: false }) : '';
  const status = GoldPriceModel.status(timestamp, primaryFailed);
  statusElement.textContent = status.text;
  statusElement.classList.remove('stopped', 'active');
  statusElement.classList.add(status.className);
}

async function refreshPrimary(epoch = refreshEpoch) {
  try {
    const payload = await fetchPayload('/price?currency=cny&unit=grams');
    if (epoch !== refreshEpoch) return;
    const points = GoldPriceModel.series(payload);
    const latest = points[points.length - 1];
    if (latest && (!lastPrimary || latest[0] >= lastPrimary.timestamp)) {
      lastPrimary = { price: latest[1], timestamp: latest[0] };
    }
    primaryFailed = payload.updateFailed === true;
  } catch (_) { if (epoch !== refreshEpoch) return; primaryFailed = true; }
  renderPrimary();
  // 主报价每分钟更新而曲线每五分钟更新：卡片终点跟随主报价，避免与大字价格不一致。
  changeBoardRenderer.render(cachedSeriesByPeriod, lastPrimary);
  chartRenderer.render(cachedSeriesByPeriod, selectedPeriod, false, lastPrimary);
}

async function refreshHistory(animate, epoch = refreshEpoch) {
  const periods = Object.keys(PERIOD_RANGES);
  const results = await Promise.allSettled(periods.map(async period => {
    const payload = await fetchPayload(`/price?currency=cny&unit=grams&period=${period}`);
    return { points: GoldPriceModel.series(payload), failed: payload.updateFailed === true };
  }));
  if (epoch !== refreshEpoch) return;
  const failed = [];
  results.forEach((result, index) => {
    const period = periods[index];
    if (result.status === 'fulfilled' && !result.value.failed) {
      cachedSeriesByPeriod[period] = result.value.points;
    } else {
      // 故障不清空上次成功曲线，也不混入对照数据。
      if (!cachedSeriesByPeriod[period].length && result.status === 'fulfilled') {
        cachedSeriesByPeriod[period] = result.value.points;
      }
      failed.push({ day: '24H', week: '7天', month: '30天' }[period]);
    }
  });
  historyStatusElement.textContent = failed.length ? `${failed.join('、')}曲线更新失败，已有曲线保留` : '';
  lastHistoryRefresh = failed.length ? 0 : Date.now();
  // 最新价请求较慢或失败时，仍可显示同一来源历史中的最后一笔真实报价。
  for (const points of Object.values(cachedSeriesByPeriod)) {
    const latest = points[points.length - 1];
    if (latest && (!lastPrimary || latest[0] > lastPrimary.timestamp)) {
      lastPrimary = { price: latest[1], timestamp: latest[0] };
    }
  }
  renderPrimary();
  changeBoardRenderer.render(cachedSeriesByPeriod, lastPrimary);
  chartRenderer.render(cachedSeriesByPeriod, selectedPeriod, animate, lastPrimary);
}

async function refreshPrices(animate = false) {
  const epoch = refreshEpoch;
  if (refreshInProgress && refreshInProgressEpoch === epoch) return;
  refreshInProgress = true;
  refreshInProgressEpoch = epoch;
  try {
    if (currentAsset.type === 'gold') {
      const tasks = [refreshPrimary(epoch)];
      if (Date.now() - lastHistoryRefresh >= 5 * 60_000) tasks.push(refreshHistory(animate, epoch));
      await Promise.allSettled(tasks);
    } else {
      await refreshMarket(animate, epoch);
    }
  } finally { if (epoch === refreshEpoch) refreshInProgress = false; }
}

async function refreshMarket(animate, epoch) {
  const asset = currentAsset;
  try {
    const payload = await fetchPayload(`/api/market?asset=${asset.type}&symbol=${encodeURIComponent(asset.symbol)}`);
    if (epoch !== refreshEpoch) return;
    const result = MarketPriceModel.parse(payload, asset);
    currentCurrency = result.currency;
    if (!lastPrimary || result.timestamp >= lastPrimary.timestamp) lastPrimary = { price: result.price, timestamp: result.timestamp };
    primaryFailed = result.failed;
    // Failed refreshes retain this asset's own history, never another asset's history.
    if (!result.failed || !Object.values(cachedSeriesByPeriod).some(points => points.length)) {
      cachedSeriesByPeriod = MarketPriceModel.periods(result.points);
    }
    historyStatusElement.textContent = result.failed ? '曲线更新失败，已有曲线保留' : '';
    renderAssetMeta();
    renderPrimary();
    changeBoardRenderer.render(cachedSeriesByPeriod, lastPrimary);
    chartRenderer.render(cachedSeriesByPeriod, selectedPeriod, animate, lastPrimary);
  } catch (error) {
    if (epoch !== refreshEpoch) return;
    primaryFailed = true;
    renderPrimary();
    if (!lastPrimary) statusElement.textContent += ` · ${error.message}`;
    historyStatusElement.textContent = '曲线更新失败，已有曲线保留';
  }
}

function renderAssetMeta() {
  document.querySelector('.asset-label').textContent = currentAsset.type === 'stock' ? `股票 · ${currentAsset.symbol}` : currentAsset.name;
  document.querySelector('.asset-source').textContent = currentAsset.type === 'gold' ? 'World Gold Council · CNY/克' :
    `Yahoo Finance · ${currentCurrency}/${currentAsset.unit} · 30 分钟采样 · 行情可能延迟`;
  document.getElementById('assetSwitchButton').textContent = `${currentAsset.name} ▾`;
  document.title = `${currentAsset.name} · 行情看板`;
  document.querySelectorAll('[data-asset]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.asset === currentAsset.type)));
}

function selectAsset(asset) {
  if (asset.type === currentAsset.type && asset.symbol === currentAsset.symbol) {
    refreshPrices(true);
    return;
  }
  refreshEpoch++;
  activeRequests.forEach(controller => controller.abort());
  activeRequests.clear();
  currentAsset = asset;
  currentCurrency = asset.currency;
  lastPrimary = null;
  primaryFailed = false;
  lastHistoryRefresh = 0;
  cachedSeriesByPeriod = createEmptySeriesMap();
  historyStatusElement.textContent = '正在获取曲线...';
  renderAssetMeta();
  renderPrimary();
  priceElement.textContent = '加载中...';
  statusElement.textContent = '正在获取行情...';
  changeBoardRenderer.render(cachedSeriesByPeriod);
  chartRenderer.render(cachedSeriesByPeriod, selectedPeriod, false);
  try { localStorage.setItem('market-selection', JSON.stringify({ type: asset.type, symbol: asset.symbol })); } catch (_) {}
  refreshPrices(true);
}

// 功能：负责计算与渲染涨跌幅看板
const changeBoardRenderer = (() => {
  // 功能：计算指定周期的涨跌幅
  function calculateChange(dataPoints, duration, now, latestQuote) {
    if (!Array.isArray(dataPoints) || dataPoints.length === 0) {
      return null;
    }
    // 起点来自该周期的历史曲线，终点使用看板显示的当前报价。
    const [endTime, endPrice] = dataPoints.at(-1);
    const latestPrice = latestQuote?.timestamp >= endTime ? latestQuote.price : endPrice;

    const startTime = now - duration;

    let baselinePrice = null;
    let baselineTimestamp = null;

    for (let i = dataPoints.length - 1; i >= 0; i -= 1) {
      const [timestamp, price] = dataPoints[i];
      if (timestamp <= startTime) {
        baselinePrice = price;
        baselineTimestamp = timestamp;
        break;
      }
      baselinePrice = price;
      baselineTimestamp = timestamp;
    }

    const changeValue = latestPrice - baselinePrice;
    const changePercent = baselinePrice === 0 ? 0 : (changeValue / baselinePrice) * 100;

    return {
      changeValue,
      changePercent,
      baselinePrice,
      baselineTimestamp
    };
  }

  // 功能：将涨跌幅格式化为文本
  function formatChange(changeData) {
    if (!changeData) {
      return {
        arrowSymbol: '—',
        valueLines: ['—', '—'],
        extraText: '暂无数据',
        direction: 'none'
      };
    }

    const { changeValue, changePercent, baselinePrice } = changeData;
    const direction = changeValue > 0 ? 'up' : changeValue < 0 ? 'down' : 'flat';
    const absoluteValue = MarketPriceModel.formatPrice(Math.abs(changeValue), currentAsset);
    const absolutePercent = Math.abs(changePercent).toFixed(2);
    const arrowSymbol = direction === 'up' ? '▲' : direction === 'down' ? '▼' : '▬';
    const sign = direction === 'up' ? '+' : direction === 'down' ? '−' : '';
    const signedValue = sign + absoluteValue;
    const signedPercent = sign + absolutePercent + '%';
    const valueLines = [signedValue, signedPercent];
    const extraText = `起始价：${MarketPriceModel.formatPrice(baselinePrice, currentAsset)}`;

    return { arrowSymbol, valueLines, extraText, direction };
  }

  // 功能：渲染涨跌信息
  function render(seriesByPeriod = {}, latestQuote = null) {
    const now = Date.now();
    const changeCache = {};

    Object.entries(PERIOD_RANGES).forEach(([period, duration]) => {
      const dataPoints = Array.isArray(seriesByPeriod[period]) ? seriesByPeriod[period] : [];
      changeCache[period] = calculateChange(dataPoints, duration, now, latestQuote);
    });

    changeValueElements.forEach((element) => {
      const period = element.getAttribute('data-period');
      const changeData = changeCache[period];
      const { arrowSymbol, valueLines, direction } = formatChange(changeData);
      element.innerHTML =
        `<span class="change-arrow" aria-hidden="true">${arrowSymbol}</span>` +
        `<span class="change-lines">` +
        `<span class="change-line">${valueLines[0]}</span>` +
        `<span class="change-line">${valueLines[1]}</span>` +
        `</span>`;
      element.classList.remove('change-up', 'change-down', 'change-flat');
      if (direction === 'up') {
        element.classList.add('change-up');
      } else if (direction === 'down') {
        element.classList.add('change-down');
      } else if (direction === 'flat') {
        element.classList.add('change-flat');
      }
    });

    changeExtraElements.forEach((element) => {
      const period = element.getAttribute('data-extra');
      const changeData = changeCache[period];
      const { extraText } = formatChange(changeData);
      element.textContent = extraText;
    });

    updateCardSelectionUI();
  }

  return { render };
})();

changeCards.forEach((card) => {
  const period = card.getAttribute('data-card-period');
  if (!Object.prototype.hasOwnProperty.call(PERIOD_RANGES, period)) {
    return;
  }

  card.addEventListener('click', (event) => {
    event.stopPropagation();
    setSelectedPeriod(period);
  });

  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setSelectedPeriod(period);
    }
  });
});

updateCardSelectionUI();

const autoSwitch = (() => {
  const button = document.getElementById('autoSwitchButton');
  let enabled = false;
  let timer = null;
  let session = 0;
  let pending = null;

  async function compare() {
    if (document.hidden || document.querySelector('dialog[open]')) {
      pending = null;
      return;
    }
    const run = session;
    const now = Date.now();
    const results = await Promise.allSettled([
      fetchPayload('/price?currency=cny&unit=grams&period=day'),
      fetchPayload('/api/market?asset=bitcoin&symbol=BTC-USD')
    ]);
    if (run !== session) return;
    if (document.hidden || document.querySelector('dialog[open]') ||
        results.some(result => result.status === 'rejected' || result.value.updateFailed)) {
      pending = null;
      return;
    }
    const [gold, bitcoin] = results.map((result, index) => {
      try {
        const points = index === 0 ? GoldPriceModel.series(result.value) :
          MarketPriceModel.parse(result.value, MarketPriceModel.assets.bitcoin).points;
        return MarketPriceModel.sixHourMove(points, now);
      } catch (_) { return null; }
    });

    const current = currentAsset.type;
    const candidate = current === 'gold' ? 'bitcoin' : current === 'bitcoin' ? 'gold' :
      (gold ?? -1) >= (bitcoin ?? -1) ? 'gold' : 'bitcoin';
    const scores = { gold, bitcoin };
    const move = scores[candidate];
    const leads = move !== null && move >= 0.3 &&
      (scores[current] == null || move >= scores[current] + 0.2);
    if (leads && pending === candidate) {
      pending = null;
      selectAsset(MarketPriceModel.assets[candidate]);
    } else {
      pending = leads ? candidate : null;
    }
  }

  function syncPeriod() {
    session++;
    clearInterval(timer);
    timer = null;
    pending = null;
    const active = enabled && selectedPeriod === 'day';
    button.setAttribute('aria-pressed', String(enabled));
    button.textContent = active ? '自动切换中' : enabled ? '自动切换已暂停' : '自动切换';
    if (active) {
      timer = setInterval(compare, 5 * 60_000);
      compare();
    }
  }

  function stop() {
    enabled = false;
    syncPeriod();
  }

  button.addEventListener('click', event => {
    event.stopPropagation();
    enabled = !enabled;
    syncPeriod();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { session++; pending = null; }
  });
  return { stop, syncPeriod };
})();

// Keep the selector separate from the ambient display and preserve the last choice.
(() => {
  const dialog = document.getElementById('assetDialog');
  const input = document.getElementById('stockSymbol');
  const market = document.getElementById('stockMarket');
  const error = document.getElementById('stockError');
  const savedElement = document.getElementById('savedStocks');
  let stocks = ['AAPL', 'TSLA', '600519.SS', '0700.HK'];
  try {
    const saved = JSON.parse(localStorage.getItem('market-stocks'));
    if (Array.isArray(saved)) stocks = [...new Set(saved.slice(0, 20).map(symbol => MarketPriceModel.stock(symbol).symbol))];
  } catch (_) {}
  const close = () => typeof dialog.close === 'function' ? dialog.close() : dialog.removeAttribute('open');
  function renderStocks() {
    savedElement.replaceChildren();
    stocks.forEach(symbol => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = symbol;
      button.setAttribute('aria-pressed', String(currentAsset.type === 'stock' && currentAsset.symbol === symbol));
      button.addEventListener('click', () => chooseStock(symbol));
      savedElement.append(button);
    });
  }
  function chooseStock(symbol, selectedMarket = 'auto') {
    try {
      const asset = MarketPriceModel.stock(symbol, selectedMarket);
      stocks = [asset.symbol, ...stocks.filter(item => item !== asset.symbol)].slice(0, 20);
      try { localStorage.setItem('market-stocks', JSON.stringify(stocks)); } catch (_) {}
      error.textContent = '';
      autoSwitch.stop();
      selectAsset(asset);
      renderStocks();
      close();
    } catch (failure) { error.textContent = failure.message; }
  }
  document.getElementById('assetSwitchButton').addEventListener('click', event => {
    event.stopPropagation();
    error.textContent = '';
    if (currentAsset.type === 'stock') { input.value = currentAsset.symbol; market.value = 'auto'; }
    renderStocks();
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  });
  document.getElementById('closeAssetDialog').addEventListener('click', close);
  dialog.addEventListener('click', event => {
    event.stopPropagation();
    const box = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) close();
  });
  document.querySelectorAll('[data-asset]').forEach(button => button.addEventListener('click', () => {
    autoSwitch.stop();
    selectAsset(MarketPriceModel.assets[button.dataset.asset]);
    close();
  }));
  document.getElementById('stockForm').addEventListener('submit', event => {
    event.preventDefault();
    chooseStock(input.value, market.value);
  });
  renderStocks();
  renderAssetMeta();
  try {
    const saved = JSON.parse(localStorage.getItem('market-selection'));
    if (saved?.type === 'bitcoin') selectAsset(MarketPriceModel.assets.bitcoin);
    else if (saved?.type === 'stock') selectAsset(MarketPriceModel.stock(saved.symbol));
  } catch (_) {}
})();

// 功能：全屏当小监控屏时保持亮屏、闲置淡化按钮、缓慢微移防烧屏。
const ambientDisplay = (() => {
  const body = document.body;
  const container = document.querySelector('.container');
  const wakeNote = document.querySelector('.wake-note');
  const IDLE_DELAY = 5000;
  const DRIFT_INTERVAL = 3 * 60_000;
  let wakeLock = null;
  let idleTimer = null;
  let driftTimer = null;
  let enabled = false;

  async function acquireWakeLock() {
    if (!enabled || document.hidden || wakeLock) return;
    if (!navigator.wakeLock?.request) { setWakeNote('此浏览器不支持保持常亮，请在系统设置中延长自动锁定'); return; }
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (!enabled) { lock.release().catch(() => {}); return; }
      wakeLock = lock;
      setWakeNote('');
      lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
    } catch (_) {
      // 低电量模式或系统拒绝时如实提示，不假装已常亮。
      setWakeNote('无法保持常亮（可能处于低电量模式）');
    }
  }
  function releaseWakeLock() {
    const lock = wakeLock;
    wakeLock = null;
    lock?.release().catch(() => {});
  }
  function setWakeNote(text) { if (wakeNote) wakeNote.textContent = text; }

  function wake() {
    body.classList.remove('idle');
    clearTimeout(idleTimer);
    if (enabled) idleTimer = setTimeout(() => {
      if (!document.querySelector('dialog[open]')) body.classList.add('idle');
    }, IDLE_DELAY);
  }

  function drift() {
    const offset = () => Math.round(Math.random() * 8 - 4);
    container.style.translate = enabled ? `${offset()}px ${offset()}px` : '';
  }

  function sync() {
    const next = body.classList.contains('fullscreen');
    if (next === enabled) return;
    enabled = next;
    if (enabled) {
      acquireWakeLock();
      wake();
      driftTimer = setInterval(drift, DRIFT_INTERVAL);
    } else {
      releaseWakeLock();
      setWakeNote('');
      clearTimeout(idleTimer);
      clearInterval(driftTimer);
      body.classList.remove('idle');
      drift();
    }
  }

  new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ['class'] });
  // 捕获阶段：任何触摸/按键先唤醒按钮，再交给原有处理逻辑，不改变按钮的点击行为。
  for (const name of ['pointerdown', 'keydown', 'mousemove']) {
    document.addEventListener(name, wake, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) acquireWakeLock(); });
  return { sync };
})();

// 后台页面暂停轮询，返回页面时刷新；防止慢请求重叠。
refreshPrices(true);
setInterval(() => {
  if (!document.hidden) refreshPrices();
}, 60000);
// “几分钟前”和休市判断随时间推进，无需等待下一次网络请求。
setInterval(() => {
  if (!document.hidden && lastPrimary) renderPrimary();
}, 20000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshPrices();
});
