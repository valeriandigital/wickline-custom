// Vertical markers for the regular session open, drawn as a custom chart primitive.

import { tradingSettings } from './trading-settings.js';

const DAY = 86400;
const timeOfDay = (t) => ((t % DAY) + DAY) % DAY;
const dayOf = (t) => Math.floor(t / DAY);

export class SessionOpenLines {
  constructor(view, color) {
    this.view = view;
    this.color = color;
    this.chart = null;
    this.request = null;
    this._views = [{ zOrder: () => 'normal', renderer: () => ({ draw: (target) => this.draw(target) }) }];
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

  draw(target) {
    const v = this.view;
    const sessionOpen = Number.isFinite(v.feed?.sessionOpen) ? v.feed.sessionOpen : v.meta?.sessionOpen;
    if (!tradingSettings.sessionOpenLines || v.tf.daily || !Number.isFinite(sessionOpen) || !v.bars.length || !this.chart) return;

    const ts = this.chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return;

    const from = Math.max(0, Math.floor(range.from) - 2);
    const to = Math.min(v.bars.length - 1, Math.ceil(range.to) + 2);
    if (from > to) return;

    const xs = [];
    let lastDay = null;
    for (let i = from; i <= to; i++) {
      const bar = v.bars[i];
      const day = dayOf(bar.time);
      if (day === lastDay || timeOfDay(bar.time) < sessionOpen) continue;
      lastDay = day;
      const x = ts.logicalToCoordinate(i);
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
