const DAY = 86400;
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
    this.byId = new Map();
    this.hits = [];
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

  id(event) { return `earnings:${event.date}:${event.when || 'tbc'}`; }
  event(id) { return this.byId.get(id) || null; }

  setEnabled(on) {
    this.enabled = !!on;
    this.request?.();
  }

  setEvents(events) {
    this.events = Array.isArray(events) ? events : [];
    this.byId.clear();
    for (const event of this.events) this.byId.set(this.id(event), event);
    this.request?.();
  }

  hitTest(x, y) {
    if (!this.enabled) return null;
    let best = null;
    for (const hit of this.hits) {
      const d = Math.hypot(x - hit.x, y - hit.y);
      if (d <= 10 && (!best || d < best.distance)) best = { hit, distance: d };
    }
    return best ? {
      zOrder: 'top', externalId: best.hit.id, cursorStyle: 'pointer',
      itemType: 'marker', hitTestPriority: 2, distance: best.distance,
    } : null;
  }

  draw(target) {
    this.hits = [];
    const bars = this.view.bars;
    if (!this.enabled || !this.chart || !bars.length || !this.events.length) return;

    const ts = this.chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return;

    const style = getComputedStyle(document.documentElement);
    const up = style.getPropertyValue('--up').trim() || '#26a69a';
    const down = style.getPropertyValue('--down').trim() || '#ef5350';
    const neutral = style.getPropertyValue('--muted').trim() || '#8a8f98';
    const bg = style.getPropertyValue('--chart-bg').trim() || style.getPropertyValue('--bg').trim() || '#111';
    const items = [];

    for (const event of this.events) {
      const i = reactionIndex(bars, event);
      if (i < 0 || i < range.from - 1 || i > range.to + 1) continue;
      const x = ts.logicalToCoordinate(i);
      if (x == null) continue;
      const color = event.surprise > 0 ? up : event.surprise < 0 ? down : neutral;
      const reactionDate = isoDay(dayOf(bars[i]));
      items.push({ x, color, id: this.id(event), event: { ...event, reactionDate } });
    }
    if (!items.length) return;

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const y = mediaSize.height - 14;
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const item of items) {
        const x = Math.round(item.x);
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = item.color;
        ctx.stroke();
        ctx.fillStyle = item.color;
        ctx.fillText('E', x, y + 0.5);
        this.hits.push({ x, y, id: item.id });
        this.byId.set(item.id, item.event);
      }
    });
  }
}
