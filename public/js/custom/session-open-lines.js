// Vertical markers for the regular session open, drawn as a custom chart primitive.

import { tradingSettings } from './trading-settings.js';

const DAY = 86400;

function lowerBound(bars, time) {
  let lo = 0, hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time < time) lo = mid + 1; else hi = mid;
  }
  return lo;
}

export class SessionOpenLines {
  constructor(view, color) {
    this.view = view;
    this.color = color;
    this.chart = null;
    this.request = null;
    this._views = [{ zOrder: () => 'bottom', renderer: () => ({ draw: (target) => this.draw(target) }) }];
  }

  attached({ chart, requestUpdate }) {
    this.chart = chart;
    this.request = requestUpdate;
  }

  detached() {
    this.chart = null;
    this.request = null;
  }

  updateAllViews() {}
  paneViews() { return this._views; }
  update() { this.request?.(); }

  logicalAt(time, day) {
    const bars = this.view.bars;
    const k = lowerBound(bars, time);
    if (k < bars.length && bars[k].time === time) return k;
    if (k <= 0 || k >= bars.length) return null;

    const a = bars[k - 1], b = bars[k];
    if (Math.floor(a.time / DAY) !== day || Math.floor(b.time / DAY) !== day) return null;

    const span = b.time - a.time;
    const maxSide = this.view.tf.sec * 1.5;
    if (!(span > 0) || time - a.time > maxSide || b.time - time > maxSide) return null;
    return k - 1 + (time - a.time) / span;
  }

  draw(target) {
    const v = this.view;
    const sessionOpen = v.meta?.sessionOpen;
    if (!tradingSettings.sessionOpenLines || v.tf.daily || !Number.isFinite(sessionOpen) || !v.bars.length || !this.chart) return;

    const ts = this.chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return;

    const from = Math.max(0, Math.floor(range.from) - 2);
    const to = Math.min(v.bars.length - 1, Math.ceil(range.to) + 2);
    if (from > to) return;

    const firstDay = Math.floor(v.bars[from].time / DAY);
    const lastDay = Math.floor(v.bars[to].time / DAY);
    const xs = [];
    for (let day = firstDay; day <= lastDay; day++) {
      const logical = this.logicalAt(day * DAY + sessionOpen, day);
      if (logical == null) continue;
      const x = ts.logicalToCoordinate(logical);
      if (x != null) xs.push(x);
    }
    if (!xs.length) return;

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.strokeStyle = this.color();
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.beginPath();
      for (const rawX of xs) {
        const x = Math.round(rawX) + 0.5;
        if (x < -1 || x > mediaSize.width + 1) continue;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, mediaSize.height);
      }
      ctx.stroke();
    });
  }
}
