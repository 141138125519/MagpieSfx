import { render } from 'preact';
import { App } from './ui/App';
import { createHistory } from './storage/history';
import { createStore } from './ui/store';
import { Unsupported } from './ui/Unsupported';
import './ui/styles/app.css';

const supported =
  typeof AudioContext === 'function' &&
  typeof OfflineAudioContext === 'function' &&
  typeof Blob === 'function' &&
  typeof URL.createObjectURL === 'function';

const root = document.getElementById('app')!;

if (supported) {
  // Some browsers throw just for reading sessionStorage when it is blocked.
  let storage: Storage | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    storage = null;
  }
  const store = createStore(undefined, undefined, (onUnavailable) => createHistory({ storage, onUnavailable }));
  window.addEventListener('error', (event) => store.reportUnexpected(event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) => store.reportUnexpected(event.reason));
  render(<App store={store} />, root);
  void store.refresh();
} else {
  render(<Unsupported />, root);
}
