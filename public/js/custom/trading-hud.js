import * as LWC from '../../vendor/lightweight-charts.mjs';
import { apiUrl, dataMode } from '../env.js';
import { esc } from '../util.js';
import { locale } from '../i18n.js';
import { tradingSettings } from './trading-settings.js';

const DAY = 86400;
const SNAPSHOT_TTL = 60000;
const snapshotCache = new Map();
const earningsCache = new Map();

const dayNumber = (date) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000);
const isoDay = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
const barDay = (bar) => Math.floor(bar.time / DAY);
const pct = (v) => Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(1)}%` : '—';

function cap(v) {
  if (!Number.isFinite(v)) return '—';
  if (v >= 1e12) return `$${(v / 1e12).toFixed(v >= 1e13 ? 1 : 2)}T`;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(v >= 1e11 ? 0 : 1)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(v >= 1e8 ? 0 : 1)}M`;
  return `$${Math.round(v).toLocaleString(locale)}`;
}

function dateInZone(date, zone) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date);
    const get = (type) => parts.find((p) => p.type === type)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

const whenLabel = (when) => when === 'bmo' ? 'BMO' : when === 'amc' ? 'AMC' : 'TBC';
const whenLong = (when) => when === 'bmo' ? 'Before market open' : when === 'amc' ? 'After market close' : 'Time not confirmed';

async function snapshot(symbol) {
  const hit = snapshotCache.get(symbol);
  if (hit && Date.now() - hit.t < SNAPSHOT_TTL) return hit.data;
  const r = await fetch(apiUrl(`api/trading/snapshot?symbol=${encodeURIComponent(symbol)}`));
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  snapshotCache.set(symbol, { t: Date.now(), data });
  return data;
}

async function earningsRange(symbol, fromDay, toDay) {
  let hit = earningsCache.get(symbol);
  const requests = [];
  if (!hit) {
    requests.push([fromDay, toDay]);
    hit = { from: fromDay, to: toDay, events: [] };
  } else {
    if (fromDay < hit.from) requests.push([fromDay, hit.from - 1]);
    if (toDay > hit.to) requests.push([hit.to + 1, toDay]);
  }
  for (const [a, b] of requests) {
    if (a > b) continue;
    const q = new URLSearchParams({ symbol, from: isoDay(a), to: isoDay(b) });
    const r = await fetch(apiUrl(`api/trading/earnings?${q}`));
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    const map = new Map(hit.events.map((e) => [`${e.date}|${e.when || ''}|${e.act ?? ''}|${e.est ?? ''}`, e]));
    for (const e of data.events || []) map.set(`${e.date}|${e.when || ''}|${e.act ?? ''}|${e.est ?? ''}`, e);
    hit = { from: Math.min(hit.from, a), to: Math.max(hit.to, b), events: [...map.values()].sort((x, y) => x.t - y.t) };
  }
  earningsCache.set(symbol, hit);
  return hit.events.filter((e) => {
    const d = dayNumber(e.date);
    return d >= fromDay && d <= toDay;
  });
}

function reactionIndex(bars, event) {
  const target = dayNumber(event.date);
  let lo = 0, hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const d = barDay(bars[mid]);
    const before = event.when === 'amc' ? d <= target : d < target;
    if (before) lo = mid + 1; else hi = mid;
  }
  return lo < bars.length ? lo : -1;
}

export class TradingHud {
  constructor(view) {
    this.view = view;
    this.gen = 0;
    this.symbol = null;
    this.snapshot = null;
    this.events = [];
    this.markerApi = null;
    this.markerEvents = new Map();
    this.hoveredMarker = null;

    this.el = document.createElement('div');
    this.el.className = 'trading-hud';
    this.el.hidden = true;
    view.q('.lg-ohlc').after(this.el);

    this.pop = document.createElement('div');
    this.pop.className = 'earnings-pop';
    this.pop.hidden = true;
    view.el.append(this.pop);

    this.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-earnings]');
      if (!b || !this.nextEarning) return;
      const r = b.getBoundingClientRect(), host = view.el.getBoundingClientRect();
      this.openEvent(this.nextEarning, { x: r.left - host.left, y: r.bottom - host.top });
    });
    this.pop.addEventListener('click', (e) => {
      if (!e.target.closest('[data-open-news]')) return;
      this.closePopover();
      view.hooks.onOpenNews?.(view);
    });

    this.onMove = (param) => {
      const id = param?.hoveredObjectId;
      this.hoveredMarker = typeof id === 'string' && id.startsWith('earnings:') ? id : null;
    };
    this.onClick = (param) => {
      const id = param?.hoveredObjectId;
      const event = typeof id === 'string' ? this.markerEvents.get(id) : null;
      if (event) this.openEvent(event, param.point);
    };
    view.chart.subscribeCrosshairMove(this.onMove);
    view.chart.subscribeClick(this.onClick);
  }

  isMarkerHovered() { return !!this.hoveredMarker; }

  setMainSeries(series) {
    try { this.markerApi?.detach(); } catch { /* series already gone */ }
    this.markerApi = null;
    if (series && tradingSettings.earningsEvents) this.markerApi = LWC.createSeriesMarkers(series, []);
    this.applyMarkers();
  }

  prepare() {
    this.gen++;
    this.hoveredMarker = null;
    this.closePopover();
    this.markerApi?.setMarkers([]);
    if (this.symbol && this.symbol !== this.view.ticker) {
      this.symbol = null;
      this.snapshot = null;
      this.events = [];
      this.nextEarning = null;
      this.el.hidden = true;
    }
  }

  clear() {
    this.gen++;
    this.symbol = null;
    this.snapshot = null;
    this.events = [];
    this.nextEarning = null;
    this.markerEvents.clear();
    this.markerApi?.setMarkers([]);
    this.el.hidden = true;
    this.closePopover();
  }

  eligible() {
    return this.view.source === 'YAHOO' && this.view.meta?.type === 'EQUITY';
  }

  async load() {
    const gen = ++this.gen;
    if (!this.eligible() || (!tradingSettings.tradingHud && !tradingSettings.earningsEvents) || (await dataMode()) !== 'server') {
      if (gen === this.gen) this.clear();
      return;
    }
    const symbol = this.view.ticker;
    const first = this.view.bars[0], last = this.view.lastBar;
    if (!first || !last) return;
    const fromDay = Math.max(barDay(first), Math.floor(Date.now() / 86400000) - 20 * 366);
    const toDay = Math.floor(Date.now() / 86400000) + 35;

    const [snap, events] = await Promise.all([
      tradingSettings.tradingHud ? snapshot(symbol).catch(() => null) : Promise.resolve(null),
      tradingSettings.earningsEvents ? earningsRange(symbol, fromDay, toDay).catch(() => []) : Promise.resolve([]),
    ]);
    if (gen !== this.gen || symbol !== this.view.ticker) return;
    this.symbol = symbol;
    this.snapshot = snap;
    this.events = events;
    this.renderHud();
    this.applyMarkers();
  }

  async onHistoryChanged() {
    if (!this.eligible() || !tradingSettings.earningsEvents || !this.view.bars.length) return;
    const gen = this.gen;
    const symbol = this.view.ticker;
    const fromDay = Math.max(barDay(this.view.bars[0]), Math.floor(Date.now() / 86400000) - 20 * 366);
    const toDay = Math.floor(Date.now() / 86400000) + 35;
    const events = await earningsRange(symbol, fromDay, toDay).catch(() => null);
    if (!events || gen !== this.gen || symbol !== this.view.ticker) return;
    this.events = events;
    this.renderHud();
    this.applyMarkers();
  }

  updateLive() {
    if (!this.snapshot || !tradingSettings.tradingHud || this.el.hidden) return;
    this.renderHud();
  }

  liveLod() {
    const p = this.view.lastBar?.close ?? this.snapshot?.price;
    let low = this.snapshot?.dayLow;
    if (this.view.lastBar && this.view.tf.sec <= DAY) {
      const today = barDay(this.view.lastBar);
      let chartLow = Infinity;
      for (let i = this.view.bars.length - 1; i >= 0 && barDay(this.view.bars[i]) === today; i--) {
        chartLow = Math.min(chartLow, this.view.bars[i].low);
      }
      if (Number.isFinite(chartLow)) low = Number.isFinite(low) ? Math.min(low, chartLow) : chartLow;
    }
    if (!Number.isFinite(p) || !Number.isFinite(low) || low <= 0) return null;
    return Math.max(0, (p / Math.min(low, p) - 1) * 100);
  }

  upcoming() {
    if (!tradingSettings.earningsEvents) return null;
    const today = dayNumber(dateInZone(new Date(), this.view.meta?.exchangeTz));
    return this.events.find((e) => dayNumber(e.date) >= today) || null;
  }

  renderHud() {
    if (!tradingSettings.tradingHud || !this.eligible()) { this.el.hidden = true; return; }
    this.el.hidden = false;
    const s = this.snapshot || {};
    const adrText = Number.isFinite(s.adr) ? `${s.adr.toFixed(1)}%` : '—';
    const lod = this.liveLod();
    const parts = [
      `<span>ADR20 <b>${adrText}</b></span>`,
      `<span>LoD <b>${Number.isFinite(lod) ? `${lod.toFixed(1)}%` : '—'}</b></span>`,
      `<span>MCap <b>${cap(s.marketCap)}</b></span>`,
    ];
    this.nextEarning = this.upcoming();
    if (this.nextEarning) {
      const today = dayNumber(dateInZone(new Date(), this.view.meta?.exchangeTz));
      const d = dayNumber(this.nextEarning.date), delta = d - today;
      const when = delta === 0 ? 'today' : delta === 1 ? 'tomorrow'
        : new Date(`${this.nextEarning.date}T12:00:00Z`).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
      parts.push(`<button type="button" data-earnings>Earnings ${esc(when)} · ${whenLabel(this.nextEarning.when)}</button>`);
    }
    this.el.innerHTML = parts.join('');
  }

  applyMarkers() {
    if (!this.markerApi || !tradingSettings.earningsEvents || !this.eligible() || this.view.tf.sec > DAY) {
      this.markerApi?.setMarkers([]);
      this.markerEvents.clear();
      return;
    }
    const bars = this.view.bars;
    const lastDay = bars.length ? barDay(bars.at(-1)) : -Infinity;
    const style = getComputedStyle(document.documentElement);
    const up = style.getPropertyValue('--up').trim() || '#26a69a';
    const down = style.getPropertyValue('--down').trim() || '#ef5350';
    const neutral = style.getPropertyValue('--muted').trim() || '#8a8f98';
    const markers = [];
    this.markerEvents.clear();
    for (const event of this.events) {
      if (dayNumber(event.date) > lastDay) continue;
      const i = reactionIndex(bars, event);
      if (i < 0) continue;
      const reactionDate = isoDay(barDay(bars[i]));
      const id = `earnings:${event.date}:${event.when || 'tbc'}`;
      const color = event.surprise > 0 ? up : event.surprise < 0 ? down : neutral;
      const item = { ...event, reactionDate };
      this.markerEvents.set(id, item);
      markers.push({ id, time: bars[i].time, position: 'belowBar', shape: 'circle', color, text: 'E', size: 1 });
    }
    markers.sort((a, b) => a.time - b.time);
    this.markerApi.setMarkers(markers);
  }

  openEvent(event, point) {
    const report = new Date(`${event.date}T12:00:00Z`).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
    const reaction = event.reactionDate && event.reactionDate !== event.date
      ? new Date(`${event.reactionDate}T12:00:00Z`).toLocaleDateString(locale, { month: 'short', day: 'numeric' }) : null;
    const surpriseClass = event.surprise > 0 ? 'up' : event.surprise < 0 ? 'down' : '';
    const today = Math.floor(Date.now() / 86400000);
    const eventDay = dayNumber(event.date);
    const reported = event.act != null || event.surprise != null || eventDay < today;
    const recent = reported && eventDay >= today - 7 && eventDay <= today;
    this.pop.innerHTML = `
      <div class="earnings-pop-title"><b>Earnings</b><span class="earnings-pop-time">${esc(whenLabel(event.when))}</span></div>
      <div class="earnings-pop-row"><span>${reported ? 'Reported' : 'Scheduled'}</span><b>${esc(report)} · ${esc(whenLong(event.when))}</b></div>
      ${reaction ? `<div class="earnings-pop-row"><span>Reaction bar</span><b>${esc(reaction)}</b></div>` : ''}
      <div class="earnings-pop-row"><span>EPS</span><b>${event.act ?? '—'}</b></div>
      <div class="earnings-pop-row"><span>Estimate</span><b>${event.est ?? '—'}</b></div>
      <div class="earnings-pop-row"><span>Surprise</span><b class="${surpriseClass}">${pct(event.surprise)}</b></div>
      ${recent && this.view.hooks.onOpenNews ? '<div class="earnings-pop-actions"><button type="button" data-open-news>Open News</button></div>' : ''}`;
    this.pop.hidden = false;
    const w = 250, h = this.pop.offsetHeight || 150;
    const x = Math.max(8, Math.min(this.view.el.clientWidth - w - 8, (point?.x ?? 16) + 8));
    const y = Math.max(8, Math.min(this.view.el.clientHeight - h - 8, (point?.y ?? 20) + 12));
    this.pop.style.left = `${x}px`;
    this.pop.style.top = `${y}px`;
  }

  closePopover() { this.pop.hidden = true; }

  destroy() {
    this.gen++;
    try { this.markerApi?.detach(); } catch { /* gone */ }
    try { this.view.chart.unsubscribeCrosshairMove(this.onMove); } catch { /* gone */ }
    try { this.view.chart.unsubscribeClick(this.onClick); } catch { /* gone */ }
    this.el.remove();
    this.pop.remove();
  }
}
