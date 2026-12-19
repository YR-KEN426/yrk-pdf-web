import th from './th.json';
import en from './en.json';

export type TranslationKey = keyof typeof th;
export type Language = 'th' | 'en';
const translations: Record<Language, Record<TranslationKey, string>> = { th, en };

export function t(key: TranslationKey, language: Language): string {
  return translations[language][key];
}
