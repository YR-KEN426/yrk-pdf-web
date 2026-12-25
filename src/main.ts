import './style.css';
import { t, type Language, type TranslationKey } from './i18n';
import { setupTheme } from './ui/theme';
import { setupOpenFlow } from './ui/open-flow';
import { setupWorkspace } from './ui/workspace';

const storageKey = 'language';

const currentLanguage = (): Language => document.documentElement.lang as Language;
const translate = (key: TranslationKey): string => t(key, currentLanguage());
const workspace = setupWorkspace(translate);
const languageLinks = [...document.querySelectorAll<HTMLAnchorElement>('[data-language]')];

function render(language: Language): void {
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.getAttribute('data-i18n') as TranslationKey, language);
  }
  for (const element of document.querySelectorAll('[data-i18n-label]')) {
    element.setAttribute('aria-label', t(element.getAttribute('data-i18n-label') as TranslationKey, language));
  }
  for (const link of document.querySelectorAll('.language a')) {
    if (link.getAttribute('data-language') === language) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-privacy]')) link.href = language === 'en' ? '/en/privacy/' : '/privacy/';
  workspace.refresh();
}

/** Takes the title and the parts that only this page has from the same page in the other language. */
async function renderParts(address: string, language: Language): Promise<void> {
  const response = await fetch(address);
  if (!response.ok) return;
  const other = new DOMParser().parseFromString(await response.text(), 'text/html');
  if (currentLanguage() !== language) return; // Changed again meanwhile.
  document.title = other.title;
  for (const part of document.querySelectorAll('[data-part]')) {
    const same = other.querySelector(`[data-part="${part.getAttribute('data-part')}"]`);
    if (!same) continue;
    part.replaceChildren(...same.childNodes);
    part.removeAttribute('lang');
  }
}

for (const link of languageLinks) {
  link.addEventListener('click', event => {
    const language = link.dataset.language === 'en' ? 'en' : 'th';
    try {
      localStorage.setItem(storageKey, language);
    } catch {
      // The link works without storage.
    }
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (language === currentLanguage() && !document.querySelector('[data-part][lang]')) {
      // Loading the same page again would only lose a file that is being chosen.
      event.preventDefault();
      document.documentElement.removeAttribute('data-offer-english');
      return;
    }
    // With a file open, leaving the page would lose it. Then the language changes in place. So does a second try at what is missing.
    if (!document.body.classList.contains('working') && language !== currentLanguage()) return;
    event.preventDefault();
    // Until the other page is here, these parts keep the language they are written in. Offline they stay so, and a second click tries again.
    for (const part of document.querySelectorAll('[data-part]:not([lang])')) {
      if (!part.querySelector('[data-i18n]')) part.setAttribute('lang', currentLanguage());
    }
    render(language);
    history.replaceState(null, '', link.href);
    // A phone can share this address instead of the one in the address bar.
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')!;
    canonical.href = new URL(link.pathname, canonical.href).href;
    void renderParts(link.href, language).catch(() => {});
  });
}
workspace.refresh();
setupTheme(currentLanguage);
setupOpenFlow({ translate, workspace });
