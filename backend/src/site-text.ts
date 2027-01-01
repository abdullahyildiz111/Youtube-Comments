import { readFileSync } from 'node:fs';

// The English texts are the original: the templates in site/, the plan cards in site.ts and
// checkout-texts.ts. site/i18n/en.json gives each of them a name, and the other files there have
// the translation under the same name. A text that changes no longer matches en.json and is shown
// in English until it is translated again, so an outdated translation is never shown.

/** Gives the translation of a text, or the text itself. */
export type Translate = (text: string) => string;

/** Tags inside a sentence. All others end it. */
const INLINE = new Set(['a', 'b', 'em', 'i', 'span', 'strong']);
const VOID = new Set(['br', 'hr', 'img', 'input', 'link', 'meta']);
const ATTRIBUTES = /(\s(?:alt|aria-label|title)=")([^"]+)(")/g;

interface Tag {
  name: string;
  closes: boolean;
}

function readTag(token: string): Tag | undefined {
  const match = /^<(\/?)([a-z][a-z0-9]*)/i.exec(token);
  return match ? { closes: match[1] === '/', name: match[2]!.toLowerCase() } : undefined;
}

/** Whether there is anything to translate, apart from tags and {{values}}. */
const hasWords = (text: string) => /\p{L}/u.test(text.replace(/<[^>]*>|\{\{\w+\}\}/g, ''));

/** Where the element that starts at this token ends. */
function endOf(tokens: string[], start: number): number {
  const name = readTag(tokens[start]!)?.name;
  let depth = 0;
  for (let index = start; index < tokens.length; index += 1) {
    const tag = readTag(tokens[index]!);
    if (tag?.name !== name) continue;
    depth += tag?.closes ? -1 : 1;
    if (depth === 0) return index;
  }
  throw new Error(`The website has a tag without an end: ${tokens[start]}`);
}

function translateRun(tokens: string[], translate: Translate): string {
  if (!hasWords(tokens.join(''))) return tokens.join('');

  // Only links or labels next to each other, such as a menu: each is a text of its own.
  const ends = new Map<number, number>();
  let isList = true;
  for (let index = 0; index < tokens.length && isList; index += 1) {
    if (readTag(tokens[index]!)) {
      const end = endOf(tokens, index);
      ends.set(index, end);
      index = end;
    } else {
      isList = !tokens[index]!.trim();
    }
  }
  if (isList) {
    const parts: string[] = [];
    for (let index = 0; index < tokens.length; index += 1) {
      const end = ends.get(index);
      parts.push(tokens[index]!);
      if (end === undefined) continue;
      parts.push(translateRun(tokens.slice(index + 1, end), translate), tokens[end]!);
      index = end;
    }
    return parts.join('');
  }

  // A sentence. Its tags become <1>…</1>, so a translation can move them but not change them.
  const opened: string[] = [];
  const open: number[] = [];
  const text = tokens
    .map((token) => {
      const tag = readTag(token);
      if (!tag) return token;
      if (tag.closes) return `</${open.pop()}>`;
      open.push(opened.push(token));
      return `<${opened.length}>`;
    })
    .join('');
  const [, before, sentence, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  const translated = translate(sentence!.replace(/\s+/g, ' ')).replace(
    /<(\/?)(\d+)>/g,
    (_, slash: string, number: string) => {
      const original = opened[Number(number) - 1];
      if (!original) return '';
      return slash ? `</${readTag(original)!.name}>` : original;
    },
  );
  return before + translated + after;
}

/** Puts every text of a template through translate, except in elements with translate="no". */
export function translateTemplate(template: string, translate: Translate): string {
  const tokens = template.split(/(<!--[\s\S]*?-->|<[^>]+>)/).filter((token) => token !== '');
  const output: string[] = [];
  let run: string[] = [];
  const finishRun = () => {
    output.push(translateRun(run, translate));
    run = [];
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const tag = readTag(tokens[index]!);
    if (tag && !tag.closes && /\stranslate="no"/.test(tokens[index]!)) {
      finishRun();
      const end = VOID.has(tag.name) ? index : endOf(tokens, index);
      output.push(...tokens.slice(index, end + 1));
      index = end;
      continue;
    }
    const token = tokens[index]!.startsWith('<')
      ? tokens[index]!.replace(
          ATTRIBUTES,
          (match, start: string, text: string, end: string) =>
            hasWords(text) ? start + translate(text) + end : match,
        )
      : tokens[index]!;
    if (!tokens[index]!.startsWith('<') || (tag && INLINE.has(tag.name))) {
      run.push(token);
    } else {
      finishRun();
      output.push(token);
    }
  }
  finishRun();
  return output.join('');
}

const FOLDER = new URL('../site/i18n/', import.meta.url);

/** The texts of one language by name. */
export function readTexts(code: string): Record<string, string> {
  return JSON.parse(readFileSync(new URL(`${code}.json`, FOLDER), 'utf8')) as Record<string, string>;
}

export function translator(code: string): Translate {
  if (code === 'en') return (text) => text;
  const translations = readTexts(code);
  const byText = new Map(
    Object.entries(readTexts('en')).map(([name, text]) => [text, translations[name]]),
  );
  return (text) => byText.get(text) ?? text;
}
