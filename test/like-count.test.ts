import { describe, expect, it } from 'vitest';
import { parseLikeCount } from '@/lib/like-count';

describe('like counts', () => {
  it('are read in the language of the page', () => {
    const labels: Array<[string, string, number]> = [
      ['en', '864', 864],
      ['en-US', '1.2K', 1_200],
      ['en', '34M', 34_000_000],
      ['tr-TR', '1,2 B', 1_200],
      ['tr', '1,2 Mn', 1_200_000],
      ['de-DE', '1.234', 1_234],
      ['de-DE', '1,2 Mio.', 1_200_000],
      ['es-ES', '12 mil', 12_000],
      ['ja-JP', '1.2万', 12_000],
      ['ko-KR', '1.5천', 1_500],
      ['ru-RU', '1,2 тыс.', 1_200],
      ['hi-IN', '1.2 लाख', 120_000],
      ['fa-IR', '۱٫۲ هزار', 1_200],
      ['sw', 'elfu 12', 12_000],
    ];
    for (const [language, label, likes] of labels) {
      expect(parseLikeCount(label, language), `${language} ${label}`).toBe(likes);
    }
  });

  it('are the same as what the browser writes, in every size', () => {
    for (const language of ['en', 'tr', 'de', 'fr', 'pt-BR', 'zh-CN', 'ar', 'bn', 'en-IN']) {
      const compact = new Intl.NumberFormat(language, { notation: 'compact' });
      for (const likes of [7, 950, 1_200, 48_000, 310_000, 2_500_000, 12_000_000]) {
        const label = compact.format(likes);
        const read = parseLikeCount(label, language);
        expect(Math.abs((read ?? 0) - likes) / likes, `${language} ${label}: ${read}`).toBeLessThan(0.05);
      }
    }
  });

  it('are left out when they are not clear', () => {
    expect(parseLikeCount(null, 'en')).toBeUndefined();
    expect(parseLikeCount('', 'en')).toBeUndefined();
    expect(parseLikeCount('many', 'en')).toBeUndefined();
    expect(parseLikeCount('3 zillion', 'en')).toBeUndefined();
    expect(parseLikeCount('1.2K', 'not a language')).toBe(1_200);
  });
});
