import { UI_LANGUAGES } from '@/lib/ui-text';

/**
 * The language tag for the interface if the browser is in this language. It keeps the region, which
 * decides how dates and numbers look, and is English if the popup is not translated.
 */
export function matchUiLanguage(tag: string | undefined): string {
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale((tag ?? '').trim().replace(/_/g, '-'));
  } catch {
    return 'en';
  }
  const { language, region } = locale;
  if (!UI_LANGUAGES.includes(language)) return 'en';
  // All Chinese is the simplified one, and most Portuguese without a country is Brazilian.
  if (language === 'zh') return 'zh-CN';
  if (language === 'pt' && !region) return 'pt-BR';
  const code = region ? `${language}-${region}` : language;
  // The Arabic texts have Western digits in them, so the counts next to them do too.
  return language === 'ar' ? `${code}-u-nu-latn` : code;
}

/**
 * The language of the browser, which the whole interface is in. The language of summaries and
 * answers is a choice of its own, see getReplyLanguage.
 */
export function getUiLanguage(): string {
  try {
    const language = browser.i18n.getUILanguage();
    if (language) return matchUiLanguage(language);
  } catch {
    // Not there outside of an extension.
  }
  return matchUiLanguage(globalThis.navigator?.language);
}
