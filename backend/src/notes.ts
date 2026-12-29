// What the AI writes down about a part of a thread that is too long to read at
// once. One fact per line instead of JSON: it costs fewer tokens, works with
// every model, and an answer that was cut off keeps its complete lines.

const MOODS = ['positive', 'negative', 'mixed', 'neutral'] as const;

export interface Topic {
  /** Roughly how many comments are about it. */
  comments: number;
  mood: (typeof MOODS)[number];
  text: string;
}

export interface Quote {
  likes: number;
  text: string;
}

export interface Notes {
  /** How many comments these notes cover. */
  comments: number;
  /** The overall sentiment. */
  mood: string;
  topics: Topic[];
  quotes: Quote[];
}

const NOTHING = /^\W*NONE\W*$/i;
const LINE = /^(MOOD|TOPIC|QUOTE)([^:]*):\s*(.+)$/i;
const MOOD = new RegExp(MOODS.join('|'), 'i');

/** The first number in it. Counts are whole numbers, whatever separates the thousands. */
const numberIn = (text: string) => Number(/\d[\d.,]*/.exec(text)?.[0].replace(/\D/g, '') ?? 0);

/** Null when the answer contains no notes at all. */
export function parseNotes(answer: string, comments: number): Notes | null {
  const notes: Notes = { comments, mood: '', topics: [], quotes: [] };
  if (NOTHING.test(answer)) return notes;

  for (const line of answer.split('\n')) {
    // Models like to decorate lists.
    const plain = line.replace(/\*\*/g, '').replace(/^[\s*•#-]+/, '').trim();
    const [, kind, about = '', text = ''] = LINE.exec(plain) ?? [];
    switch (kind?.toUpperCase()) {
      case 'MOOD':
        notes.mood = text;
        break;
      case 'TOPIC': {
        const mood = (MOOD.exec(about)?.[0].toLowerCase() ?? 'neutral') as Topic['mood'];
        notes.topics.push({ comments: Math.min(numberIn(about), comments), mood, text });
        break;
      }
      case 'QUOTE':
        notes.quotes.push({ likes: numberIn(about), text });
        break;
    }
  }
  return notes.mood || notes.topics.length > 0 || notes.quotes.length > 0 ? notes : null;
}

const isEmpty = ({ mood, topics, quotes }: Notes) =>
  !mood && topics.length === 0 && quotes.length === 0;

/** The notes as the next AI call reads them, in the form they were written in. */
export function renderNotes(parts: Notes[]): string {
  const covered = parts.reduce((sum, { comments }) => sum + comments, 0);
  return (
    parts
      .filter((notes) => !isEmpty(notes))
      .map((notes) =>
        [
          `Notes on ${notes.comments} of the ${covered} comments:`,
          ...(notes.mood ? [`MOOD: ${notes.mood}`] : []),
          ...notes.topics.map(({ comments, mood, text }) => `TOPIC ~${comments} ${mood}: ${text}`),
          ...notes.quotes.map(({ likes, text }) => `QUOTE ${likes}: ${text}`),
        ].join('\n'),
      )
      .join('\n\n') || 'None of the comments helps.'
  );
}
