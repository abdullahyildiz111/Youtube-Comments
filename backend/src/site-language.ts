export interface SiteLanguage {
  /** What goes in the address, the lang attribute and the name of the file in site/i18n. */
  code: string;
  /** What the language calls itself. */
  name: string;
  direction: 'ltr' | 'rtl';
  /** How numbers are written, if that is not simply the code. */
  numbers?: string;
}

const ENGLISH: SiteLanguage = { code: 'en', name: 'English', direction: 'ltr' };

export const SITE_LANGUAGES: readonly SiteLanguage[] = [
  ENGLISH,
  { code: 'tr', name: 'Türkçe', direction: 'ltr' },
  { code: 'es', name: 'Español', direction: 'ltr' },
  { code: 'pt-BR', name: 'Português (Brasil)', direction: 'ltr' },
  { code: 'fr', name: 'Français', direction: 'ltr' },
  { code: 'de', name: 'Deutsch', direction: 'ltr' },
  { code: 'it', name: 'Italiano', direction: 'ltr' },
  { code: 'ru', name: 'Русский', direction: 'ltr' },
  // The texts have Western digits in them, like most Arabic websites.
  { code: 'ar', name: 'العربية', direction: 'rtl', numbers: 'ar-u-nu-latn' },
  { code: 'hi', name: 'हिन्दी', direction: 'ltr' },
  { code: 'id', name: 'Bahasa Indonesia', direction: 'ltr' },
  { code: 'ja', name: '日本語', direction: 'ltr' },
  { code: 'ko', name: '한국어', direction: 'ltr' },
  { code: 'zh-CN', name: '简体中文', direction: 'ltr' },
  { code: 'vi', name: 'Tiếng Việt', direction: 'ltr' },
];

const primary = (tag: string) => tag.trim().toLowerCase().split(/[-_]/)[0] ?? '';

// There is one version of each language, so es-419 gets es, pt-PT gets pt-BR and zh-TW gets zh-CN.
const BY_PRIMARY = new Map(SITE_LANGUAGES.map((language) => [primary(language.code), language]));
// What Java and old Android still call Indonesian.
BY_PRIMARY.set('in', BY_PRIMARY.get('id')!);

/** The version of the website for a tag such as "pt-PT". Undefined if there is none. */
export function matchLanguage(tag: string | undefined): SiteLanguage | undefined {
  return tag ? BY_PRIMARY.get(primary(tag)) : undefined;
}

/** The languages of an Accept-Language header, the most wanted first. */
export function parseAcceptLanguage(header: string | undefined): string[] {
  return (header ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', ...parameters] = part.split(';').map((piece) => piece.trim());
      const quality = parameters.find((parameter) => /^q\s*=/i.test(parameter));
      return { tag, quality: quality ? Number(quality.slice(quality.indexOf('=') + 1)) : 1 };
    })
    .filter(
      ({ tag, quality }) =>
        /^(\*|[a-z]{1,8}([-_][a-z0-9]{1,8})*)$/i.test(tag) && quality > 0 && quality <= 1,
    )
    .sort((first, second) => second.quality - first.quality)
    .map(({ tag }) => tag);
}

/** The language picked in the footer, or else the first one of the browser that there is. */
export function chooseLanguage(picked: string | undefined, header: string | undefined): SiteLanguage {
  const explicit = matchLanguage(picked);
  if (explicit) return explicit;
  for (const tag of parseAcceptLanguage(header)) {
    // Anything goes, and the original is the safest.
    if (tag === '*') return ENGLISH;
    const language = matchLanguage(tag);
    if (language) return language;
  }
  return ENGLISH;
}
