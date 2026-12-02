import { BROWSER_UNSUPPORTED } from '../errors/messages';

export function Unsupported() {
  return (
    <main class="page">
      <h1>MagpieSfx</h1>
      <p>{BROWSER_UNSUPPORTED.message}</p>
      <h2>Supported browsers</h2>
      <ul>
        {BROWSER_UNSUPPORTED.browsers.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
    </main>
  );
}
