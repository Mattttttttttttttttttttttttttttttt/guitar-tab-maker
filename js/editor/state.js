import { clone } from '../model.js';
import { saveTab } from '../store.js';

const HISTORY_LIMIT = 200;
const MERGE_MS = 1000;
const SAVE_DELAY_MS = 500;

export function createStore(initial, { onSaved } = {}) {
  const undoStack = [];
  const redoStack = [];
  const listeners = new Set();
  let lastKey = null;
  let lastAt = 0;
  let timer = 0;
  let dirty = false;

  const store = {
    tab: initial,
    status: 'idle',

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    commit(mutate, { key = null, quiet = false, part = null } = {}) {
      const now = Date.now();
      if (!(key && key === lastKey && now - lastAt < MERGE_MS)) {
        undoStack.push(clone(store.tab));
        if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
      }
      redoStack.length = 0;
      lastKey = key;
      lastAt = now;
      mutate(store.tab);
      changed({ quiet, part });
    },

    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },

    undo() { travel(undoStack, redoStack); },
    redo() { travel(redoStack, undoStack); },

    flush() {
      clearTimeout(timer);
      if (dirty) save();
    },

    destroy() {
      clearTimeout(timer);
      dirty = false;
    },
  };

  function travel(from, to) {
    if (!from.length) return;
    to.push(clone(store.tab));
    const { id, updated } = store.tab;
    store.tab = from.pop();
    store.tab.id = id;
    store.tab.updated = updated;
    lastKey = null;
    changed({ quiet: false, part: null });
  }

  function changed(meta) {
    dirty = true;
    store.status = 'saving';
    clearTimeout(timer);
    timer = setTimeout(save, SAVE_DELAY_MS);
    listeners.forEach(listener => listener(meta));
  }

  function save() {
    dirty = false;
    const saved = saveTab(store.tab);
    if (saved) {
      store.tab.id = saved.id;
      store.tab.updated = saved.updated;
    }
    store.status = saved ? 'saved' : 'failed';
    onSaved?.(store);
    listeners.forEach(listener => listener({ status: true, quiet: true }));
  }

  addEventListener('pagehide', () => store.flush());
  return store;
}
