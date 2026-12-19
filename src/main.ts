import './style.css';
import { t, type Language, type TranslationKey } from './i18n';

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

function render(language: Language): void {
  document.documentElement.lang = language;
  document.title = t('title', language);
  for (const element of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n as TranslationKey, language);
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-language]')) {
    button.setAttribute('aria-pressed', String(button.dataset.language === language));
  }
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
