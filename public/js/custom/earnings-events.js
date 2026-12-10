import { UP, DOWN } from '../indicators.js';

const DAY = 86400;
const NEUTRAL = '#787B86';
const dayOf = (bar) => Math.floor(bar.time / DAY);
const dayNumber = (date) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000);
const isoDay = (n) => new Date(n * 86400000).toISOString().slice(0, 10);

function reactionIndex(bars, event) {
  const target = dayNumber(event.date);
  let lo = 0, hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const d = dayOf(bars[mid]);
    const before = event.when === 'amc' ? d <= target : d < target;
    if (before) lo = mid + 1; else hi = mid;
  }
  return lo < bars.length ? lo : -1;
}

export class EarningsEvents {
  constructor(view) {
    this.view = view;
    this.enabled = true;
    this.events = [];
    this.items = [];
    this.byId = new Map();
    this.hits = [];
    this.barsKey = '';
    this.chart = null;
    this.request = null;
    this._views = [{ zOrder: () => 'top', renderer: () => ({ draw: (target) => this.draw(target) }) }];
  }

  attached({ chart, requestUpdate }) {
    this.chart = chart;
    this.request = requestUpdate;
  }

  detached() {
    this.chart = null;
    this.request = null;
    this.hits = [];
  }

  updateAllViews() {}
  paneViews() { return this._views; }

  id(event) { return `earnings:${event.date}:${event.when || 'tbd'}`; }
  event(id) { return this.byId.get(id) || null; }

  setEnabled(on) {
    this.enabled = !!on;
    this.request?.();
  }

  setEvents(events) {
    this.events = Array.isArray(events) ? events : [];
    this.barsKey = '';
    this.rebuild();
    this.request?.();
  }

  currentBarsKey() {
    const b = this.view.bars;
    return b.length ? `${b.length}|${b[0].time}|${b[b.length - 1].time}` : '0';
  }

  rebuild() {
    const bars = this.view.bars;
    this.items = [];
    this.byId.clear();
    this.barsKey = this.currentBarsKey();
    if (!bars.length) return;
    for (const event of this.events) {
      const i = reactionIndex(bars, event);
      if (i < 0) continue; // future event: the HUD shows it until a real reaction bar exists
      const id = this.id(event);
      const item = { i, id, event: { ...event, reactionDate: isoDay(dayOf(bars[i])) } };
      this.items.push(item);
      this.byId.set(id, item.event);
    }
  }

  hitTest(x, y) {
    if (!this.enabled) return null;
    let best = null;
    for (const hit of this.hits) {
      const d = Math.hypot(x - hit.x, y - hit.y);
      if (d <= 11 && (!best || d < best.distance)) best = { hit, distance: d };
    }
    return best ? {
      zOrder: 'top', externalId: best.hit.id, cursorStyle: 'pointer',
      itemType: 'marker', hitTestPriority: 2, distance: best.distance,
    } : null;
  }

  draw(target) {
    this.hits = [];
    if (!this.enabled || !this.chart || !this.events.length) return;
    if (this.barsKey !== this.currentBarsKey()) this.rebuild();
    if (!this.items.length) return;

    const ts = this.chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const visible = [];
    for (const item of this.items) {
      if (item.i < range.from - 1 || item.i > range.to + 1) continue;
      const x = ts.logicalToCoordinate(item.i);
      if (x != null) visible.push({ ...item, x });
    }
    if (!visible.length) return;

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const y = mediaSize.height - 13;
      ctx.font = '700 10px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const item of visible) {
        const x = Math.round(item.x);
        const color = item.event.surprise > 0 ? UP : item.event.surprise < 0 ? DOWN : NEUTRAL;
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillText('E', x, y + 0.5);
        this.hits.push({ x, y, id: item.id });
      }
    });
  }
}
