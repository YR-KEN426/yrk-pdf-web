(function () {
  let theme;
  try {
    theme = localStorage.getItem('theme');
  } catch {
    // Follow the system when storage is unavailable.
  }
  if (theme !== 'light' && theme !== 'dark') {
    theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
})();

// The page is written in Thai. For another language, wait for the script that changes it rather than show both.
(function () {
  const page = document.documentElement;
  if (!document.currentScript.hasAttribute('data-languages')) return;
  let language;
  try {
    language = localStorage.getItem('language');
  } catch {
    // Follow the browser when storage is unavailable.
  }
  if (language !== 'th' && language !== 'en') language = navigator.language.toLowerCase().startsWith('th') ? 'th' : 'en';
  if (language === 'th') return;
  page.setAttribute('data-waiting', '');
  document.addEventListener('DOMContentLoaded', () => page.removeAttribute('data-waiting'));
})();
