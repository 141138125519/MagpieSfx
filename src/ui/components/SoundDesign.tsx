import { createContext, type ComponentChildren } from 'preact';
import { useContext, useState } from 'preact/hooks';
import type { FieldName } from '../store';

export type SoundTab = 'oscillators' | 'noise' | 'filter' | 'modulation' | 'effects';

interface TabInfo {
  id: SoundTab;
  title: string;
  /** Field ids in this tab start with this, so an error there marks the tab. */
  prefix: string;
  /** A short introduction, shown at the top of the tab's panel. */
  intro?: string;
}

export const SOUND_TABS: readonly TabInfo[] = [
  { id: 'oscillators', title: 'Oscillators', prefix: 'osc-' },
  { id: 'noise', title: 'Noise', prefix: 'noise-' },
  { id: 'filter', title: 'Filter', prefix: 'filter-' },
  { id: 'modulation', title: 'Modulation', prefix: 'mod-', intro: 'Modulators change a setting while the sound plays.' },
  { id: 'effects', title: 'Effects', prefix: 'fx-', intro: 'Effects change the whole sound, in order from the first to the last.' },
];

const ActiveTab = createContext<SoundTab>('oscillators');

interface Props {
  errors: Record<FieldName, string>;
  children: ComponentChildren;
}

/**
 * The Sound design panel: one tab per part of the sound (D-61). Oscillators
 * shows first on every load. Arrow keys, Home and End move between tabs and
 * show each one; Tab goes on into the shown panel. A tab with a field that
 * needs fixing is marked. Focus going to a field in a hidden tab shows that
 * tab first (see focusField).
 */
export function SoundDesign({ errors, children }: Props) {
  const [active, setActive] = useState<SoundTab>('oscillators');
  const invalid = Object.keys(errors);

  function select(index: number) {
    const tab = SOUND_TABS[(index + SOUND_TABS.length) % SOUND_TABS.length]!;
    setActive(tab.id);
    document.getElementById(`${tab.id}-tab`)?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    const index = SOUND_TABS.findIndex((t) => t.id === active);
    const to = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: SOUND_TABS.length - 1 }[event.key];
    if (to === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    select(to);
  }

  return (
    <section class="panel sound-design" aria-labelledby="sound-design-heading">
      <h2 id="sound-design-heading">Sound design</h2>
      <div class="tabs" role="tablist" aria-labelledby="sound-design-heading" onKeyDown={onKeyDown}>
        {SOUND_TABS.map(({ id, title, prefix }) => {
          const selected = id === active;
          const flagged = invalid.some((field) => field.startsWith(prefix));
          return (
            <button
              key={id}
              id={`${id}-tab`}
              type="button"
              role="tab"
              class="tab"
              aria-selected={selected ? 'true' : 'false'}
              aria-controls={`${id}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(id)}
            >
              {title}
              {flagged && (
                <>
                  <span class="tab-flag" aria-hidden="true">
                    {' '}
                    ⚠
                  </span>
                  <span class="visually-hidden"> (needs fixing)</span>
                </>
              )}
            </button>
          );
        })}
      </div>
      <ActiveTab.Provider value={active}>{children}</ActiveTab.Provider>
    </section>
  );
}

/** One tab's panel in Sound design. Only the selected one is shown. */
export function TabPanel({ id, children }: { id: SoundTab; children: ComponentChildren }) {
  const active = useContext(ActiveTab);
  const intro = SOUND_TABS.find((t) => t.id === id)?.intro;
  return (
    <div class="tab-panel" id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab`} hidden={id !== active}>
      {intro && <p class="help tab-intro">{intro}</p>}
      {children}
    </div>
  );
}
