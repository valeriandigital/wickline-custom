// Custom trading preferences kept separate from Wickline's core settings.

import { store } from '../util.js';

const KEY = 'custom.trading';
const DEFAULTS = Object.freeze({
  horizontalGrid: false,
  verticalGrid: false,
  sessionOpenLines: true,
});

function normalized(value) {
  const v = value && typeof value === 'object' ? value : {};
  return {
    horizontalGrid: typeof v.horizontalGrid === 'boolean' ? v.horizontalGrid : DEFAULTS.horizontalGrid,
    verticalGrid: typeof v.verticalGrid === 'boolean' ? v.verticalGrid : DEFAULTS.verticalGrid,
    sessionOpenLines: typeof v.sessionOpenLines === 'boolean' ? v.sessionOpenLines : DEFAULTS.sessionOpenLines,
  };
}

let state = normalized(store.get(KEY, null));

export const tradingSettings = {
  get horizontalGrid() { return state.horizontalGrid; },
  get verticalGrid() { return state.verticalGrid; },
  get sessionOpenLines() { return state.sessionOpenLines; },
};

export function saveTradingSettings(value) {
  state = normalized(value);
  store.set(KEY, state);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === `wickline.${KEY}`) location.reload();
  });
}
