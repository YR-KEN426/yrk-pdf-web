import { t, type Language } from '../i18n';

type Theme = 'light' | 'dark';

function readTheme(): Theme | undefined {
  try {
    const saved = localStorage.getItem('theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Use the system preference when storage is unavailable.
  }
}

export function setupTheme(getLanguage: () => Language): void {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const button = document.querySelector<HTMLButtonElement>('#theme-button')!;
  let choice = readTheme();

  function apply(): void {
    const theme = choice ?? (system.matches ? 'dark' : 'light');
    root.dataset.theme = theme;
    const key = theme === 'dark' ? 'useLight' : 'useDark';
    button.dataset.i18nLabel = key;
    button.setAttribute('aria-label', t(key, getLanguage()));
  }

  button.addEventListener('click', () => {
    choice = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem('theme', choice);
    } catch {
      // The override still applies for this session.
    }
    apply();
  });
  system.addEventListener('change', apply);
  apply();
}
