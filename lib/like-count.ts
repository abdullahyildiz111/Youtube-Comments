// Shortened numbers as English writes them, for pages in a language we do not know.
const ENGLISH_UNITS = new Map([
  ['k', 1_000],
  ['m', 1_000_000],
  ['b', 1_000_000_000],
]);

const cache = new Map<string, { digits: Map<string, string>; units: Map<string, number> }>();

const unitKey = (text: string) => text.replace(/[\s.\u200e\u200f\u061c]+/g, '').toLowerCase();

/** How a language writes digits, and thousands and millions in short. */
function numberFormat(language: string) {
  const known = cache.get(language);
  if (known) return known;

  const digits = new Map<string, string>();
  const units = new Map<string, number>();
  try {
    const plain = new Intl.NumberFormat(language, { useGrouping: false });
    for (let digit = 0; digit < 10; digit += 1) digits.set(plain.format(digit), String(digit));

    const compact = new Intl.NumberFormat(language, { notation: 'compact' });
    for (let power = 3; power <= 11; power += 1) {
      const value = 10 ** power;
      const parts = compact.formatToParts(value);
      const unit = parts.find(({ type }) => type === 'compact')?.value;
      const shown = parts
        .filter(({ type }) => type === 'integer')
        .map((part) => [...part.value].map((digit) => digits.get(digit) ?? '').join(''))
        .join('');
      // Bengali writes a hundred billion with the short form of ten million.
      if (unit && Number(shown) > 0 && !units.has(unitKey(unit))) {
        units.set(unitKey(unit), value / Number(shown));
      }
    }
  } catch {
    // Not a language the browser knows.
  }
  const format = { digits, units };
  cache.set(language, format);
  return format;
}

/**
 * Reads a like count as YouTube shows it. That depends on the language of the
 * page: "1,2 B" is 1,200 in Turkish. Undefined if the number is not clear.
 */
export function parseLikeCount(
  label: string | null | undefined,
  pageLanguage: string,
): number | undefined {
  if (!label) return undefined;
  const { digits, units } = numberFormat(pageLanguage || 'en');
  const text = [...label].map((character) => digits.get(character) ?? character).join('');
  const number = /\d(?:[\d.,\u066b\u066c\s]*\d)?/.exec(text)?.[0];
  if (!number) return undefined;

  const unit = unitKey(text.replace(number, ''));
  // A whole number. Whatever is between its digits separates the thousands.
  if (!unit) return Number(number.replace(/\D/g, ''));

  const scale = units.get(unit) ?? ENGLISH_UNITS.get(unit);
  const amount = Number(number.replace(/\s/g, '').replace(/[,\u066b]/g, '.'));
  return scale && Number.isFinite(amount) ? Math.round(amount * scale) : undefined;
}
