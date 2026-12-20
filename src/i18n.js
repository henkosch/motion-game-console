import hu from './hu.js';

let current = 'en';

export function language() {
  return current;
}

export function setLanguage(code) {
  current = code === 'hu' ? 'hu' : 'en';
}

// Use the English source as the key so new games work without a translation.
// Call at display time, including for metadata imported before settings load.
export function tr(english, ...values) {
  const pattern = current === 'hu' && Object.hasOwn(hu, english) ? hu[english] : english;
  return values.length ? pattern.replace(/\{(\d+)\}/g, (_, i) => String(values[i])) : pattern;
}
