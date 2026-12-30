const NOTES_CACHE_KEY = 'comment-catcher:notes';
// Up to a few hundred kilobytes each, so fewer than there are summaries.
const MAX_CACHED_NOTES = 5;
// With more new comments than this, the notes no longer describe the thread.
const MAX_CHANGE = 0.05;

/** What the AI wrote down about a long thread. It answers most questions from these. */
interface SavedNotes {
  videoId: string;
  notes: string;
  /** How many comments the AI read, and whether others were hidden from it as spam. */
  comments: number;
  spamHidden: boolean;
  savedAt: string;
}

async function readNotesCache(): Promise<SavedNotes[]> {
  const stored = await browser.storage.local.get(NOTES_CACHE_KEY);
  const cache = stored[NOTES_CACHE_KEY];
  return Array.isArray(cache) ? (cache as SavedNotes[]) : [];
}

export async function saveNotes(
  videoId: string,
  notes: string,
  comments: number,
  spamHidden: boolean,
): Promise<void> {
  const others = (await readNotesCache()).filter((entry) => entry.videoId !== videoId);
  const saved: SavedNotes = {
    videoId,
    notes,
    comments,
    spamHidden,
    savedAt: new Date().toISOString(),
  };
  await browser.storage.local.set({
    [NOTES_CACHE_KEY]: [saved, ...others].slice(0, MAX_CACHED_NOTES),
  });
}

/** Undefined if there are none, or if they are about too different a set of comments. */
export async function readNotes(
  videoId: string,
  comments: number,
  spamHidden: boolean,
): Promise<string | undefined> {
  const saved = (await readNotesCache()).find((entry) => entry.videoId === videoId);
  if (!saved || saved.spamHidden !== spamHidden) return undefined;
  const change = Math.abs(comments - saved.comments);
  return change <= saved.comments * MAX_CHANGE ? saved.notes : undefined;
}
