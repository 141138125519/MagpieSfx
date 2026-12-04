import type { AppError } from '../../errors/appError';
import { fieldsToFix } from '../../errors/messages';
import type { State } from '../store';

const ICONS = { error: '⛔', warning: '⚠', info: 'ℹ', success: '✔' } as const;
const WORDS = { error: 'Error:', warning: 'Warning:', info: 'Information:', success: 'Success:' } as const;

interface Props {
  banners: AppError[];
  announcement: State['announcement'];
  /** Fields to fix, while an edit has made another field invalid. */
  fixCount: number | null;
  onDismiss: (code: string) => void;
}

/**
 * The live regions are always on the page, because screen readers can miss
 * regions that are added with their text already inside.
 */
export function MessageArea({ banners, announcement, fixCount, onDismiss }: Props) {
  const { id, text, urgent } = announcement;
  return (
    <>
      <div class="visually-hidden" role="alert">
        {urgent && <span key={id}>{text}</span>}
      </div>
      <div class="visually-hidden" role="status">
        {!urgent && <span key={id}>{text}</span>}
      </div>
      <section aria-label="Messages" hidden={banners.length === 0 && fixCount === null}>
        {/* Not dismissable: it goes away when the fields are fixed. */}
        {fixCount !== null && (
          <div class="banner banner-warning">
            <span class="banner-icon" aria-hidden="true">
              {ICONS.warning}
            </span>
            <div class="banner-body">
              <p class="banner-title">
                <span class="visually-hidden">{WORDS.warning} </span>
                Fix the highlighted fields
              </p>
              <p>{fieldsToFix(fixCount)}</p>
            </div>
          </div>
        )}
        {banners.map((b) => (
          <div key={b.code} class={`banner banner-${b.severity}`}>
            <span class="banner-icon" aria-hidden="true">
              {ICONS[b.severity]}
            </span>
            <div class="banner-body">
              <p class="banner-title">
                <span class="visually-hidden">{WORDS[b.severity]} </span>
                {b.title}
              </p>
              <p>{b.message}</p>
              {b.details && (
                <details>
                  <summary>Technical details</summary>
                  {b.details.map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                </details>
              )}
              {b.actions?.map((a) => (
                <button key={a.label} type="button" onClick={a.run}>
                  {a.label}
                </button>
              ))}
            </div>
            <button type="button" aria-label={`Dismiss: ${b.title}`} onClick={() => onDismiss(b.code)}>
              ✕
            </button>
          </div>
        ))}
      </section>
    </>
  );
}
