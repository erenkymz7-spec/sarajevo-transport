// Text helpers.

/** Stop names compared loosely: no accents, case, suffixes like "A"/"B" or "(BUS)". */
export function normalizeName(s) {
  return (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'dj')
    .toUpperCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b(TERMINAL|OKRETALJKA|OKRETNICA|OKR|NASELJE|SAM)\b/g, ' ')
    .replace(/\s(T|P|RD|S|A|B|I|II)\b/g, ' ')
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
