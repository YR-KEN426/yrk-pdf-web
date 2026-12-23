import './style.css';
import { t, type Language, type TranslationKey } from './i18n';
import { setupTheme } from './ui/theme';
import { setupOpenFlow } from './ui/open-flow';
import { setupWorkspace } from './ui/workspace';

const storageKey = 'language';

function readLanguage(): Language {
  try {
    const savedLanguage = localStorage.getItem(storageKey);
    if (savedLanguage === 'th' || savedLanguage === 'en') return savedLanguage;
  } catch {
    // Fall back to the browser language when storage is unavailable.
  }
  return navigator.language.toLowerCase().startsWith('th') ? 'th' : 'en';
}

const currentLanguage = (): Language => document.documentElement.lang as Language;
const translate = (key: TranslationKey): string => t(key, currentLanguage());
const workspace = setupWorkspace(translate);

function render(language: Language): void {
  document.documentElement.lang = language;
  document.title = t('title', language);
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.getAttribute('data-i18n') as TranslationKey, language);
  }
  for (const element of document.querySelectorAll('[data-i18n-label]')) {
    element.setAttribute('aria-label', t(element.getAttribute('data-i18n-label') as TranslationKey, language));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-language]')) {
    button.setAttribute('aria-pressed', String(button.dataset.language === language));
  }
  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-privacy]')) link.href = language === 'en' ? '/en/privacy/' : '/privacy/';
  workspace.refresh();
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-language]')) {
  button.addEventListener('click', () => {
    const language = button.dataset.language === 'en' ? 'en' : 'th';
    render(language);
    try {
      localStorage.setItem(storageKey, language);
    } catch {
      // The language switch remains usable without storage.
    }
  });
}
render(readLanguage());
setupTheme(currentLanguage);
setupOpenFlow({ translate, workspace });
