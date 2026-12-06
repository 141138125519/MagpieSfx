# MagpieSfx

A free, open-source sound effect maker that runs entirely in your browser.

**Use it at <https://141138125519.github.io/MagpieSfx/>.**

## What it does

- **Design a sound** in the Sound design tabs:
  - **Oscillators:** up to 4, each sine, square, sawtooth or triangle, with frequency, detune and volume.
  - **Noise:** white, pink or brown, with volume.
  - **Filter:** low-pass, high-pass, band-pass or notch, with cutoff and resonance.
  - **Modulation:** up to 8 LFOs (for vibrato or tremolo) and envelopes (for fades or falling pitch), each controlling one setting.
  - **Effects:** up to 6 distortion, delay and reverb effects, applied in order.
- **Preview** the sound with Play (or Ctrl+Enter), see its waveform, length and peak level, and turn on Auto-play to hear each change.
- **Randomise** to start from a new random sound effect.
- **Export** a mono WAV file, from 0.01 to 5 seconds long, at 8000 to 96000 Hz and 8, 16, 24 or 32-bit.
- **Keep your sounds:**
  - **History** keeps the last 20 sounds you played or exported, until you close the tab.
  - **Save patch** and **Load patch** store a sound as a small `.magpiesfx.json` file, to open again later.
- **Diagnostics** shows how long rendering and playing take in your browser, and can copy them as JSON.

Every setting has a help text: point at its "i" icon, or move to it with the keyboard.

## Browsers and accessibility

MagpieSfx is designed for desktop screens, and is tested in current Chrome and Firefox on Windows. It still works below 1024 px wide, in one column.

Everything works with the keyboard alone, and it is tested with the NVDA screen reader. In Sound design, use the arrow keys to move between tabs.

## Privacy

The page makes no network requests after loading, and its content security policy blocks them. Sounds, History and Diagnostics stay in your browser's memory, and patch files are saved only where you choose.

## Develop

Requires Node 24. Built with Preact, TypeScript and Vite, using the Web Audio API.

```
npm ci
npm run dev      # local development server
npm run lint
npm test
npm run build    # production build in dist/
npm run preview  # serve the production build
```

Pushes to `main` are built and deployed to GitHub Pages.

## Licence

MIT licence. There are no restrictions on commercial use of audio you export.
