import { render } from 'preact';
import { App } from './ui/App';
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
  const store = createStore();
  window.addEventListener('error', (event) => store.reportUnexpected(event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) => store.reportUnexpected(event.reason));
  render(<App store={store} />, root);
  void store.refresh();
} else {
  render(<Unsupported />, root);
}
