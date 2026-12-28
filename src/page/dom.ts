export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** Setting even the same text costs a repaint. */
export const setText = (e: Element, text: string) => {
  if (e.textContent !== text) e.textContent = text;
};
