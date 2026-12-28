// The page's language: the one chosen before, else the browser's.
import { en, type Texts } from './en';
import { vi } from './vi';

const languages: Record<string, { name: string; texts: Texts }> = {
  en: { name: 'English', texts: en },
  vi: { name: 'Tiếng Việt', texts: vi },
};

const wanted = [localStorage.getItem('language'), ...navigator.languages.map((l) => l.split('-')[0])];
export const language = wanted.find((l) => l && l in languages) ?? 'en';
export const t = languages[language].texts;

export const number = (n: number, digits: number) =>
  n.toLocaleString(language, { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Fills in the texts of index.html: `data-t` is the key of an element's text, `data-t-label` of its label. */
export function translatePage() {
  const text = (key: string) => t[key as keyof Texts] as string;
  document.documentElement.lang = language;
  for (const e of document.querySelectorAll<HTMLElement>('[data-t]')) e.textContent = text(e.dataset.t!);
  for (const e of document.querySelectorAll<HTMLElement>('[data-t-label]'))
    e.setAttribute('aria-label', text(e.dataset.tLabel!));
}

/** A menu to choose the language. */
export function languageMenu(menu: HTMLSelectElement) {
  menu.append(...Object.entries(languages).map(([code, { name }]) => new Option(name, code, false, code === language)));
  menu.onchange = () => {
    localStorage.setItem('language', menu.value);
    location.reload();
  };
}
