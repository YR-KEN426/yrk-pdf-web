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

// Each language has its own address, so what a page says never depends on the browser: search engines read it as it is.
// Only someone who chose English before goes from the Thai home page to the English one. Others are told that it exists.
(function () {
  const english = document.currentScript.dataset.english;
  if (!english) return;
  let language;
  try {
    language = localStorage.getItem('language');
  } catch {
    // Without storage there is no choice to follow.
  }
  if (language === 'en' && location.pathname === '/') location.replace(english + location.search + location.hash);
  else if (language !== 'th' && !navigator.language.toLowerCase().startsWith('th')) document.documentElement.setAttribute('data-offer-english', '');
})();
