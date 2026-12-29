const NOTES_CACHE_KEY = 'comment-catcher:notes';
// Up to a few hundred kilobytes each, so fewer than there are summaries.
const MAX_CACHED_NOTES = 5;
// With more new comments than this, the notes no longer describe the thread.
const MAX_CHANGE = 0.05;

/** What the AI wrote down about a long thread. It answers most questions from these. */
interface SavedNotes {
  videoId: string;
  notes: string;
  loadedComments: number;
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
  loadedComments: number,
): Promise<void> {
  const others = (await readNotesCache()).filter((entry) => entry.videoId !== videoId);
  const saved: SavedNotes = {
    videoId,
    notes,
    loadedComments,
    savedAt: new Date().toISOString(),
  };
  await browser.storage.local.set({
    [NOTES_CACHE_KEY]: [saved, ...others].slice(0, MAX_CACHED_NOTES),
  });
}

/** Undefined if there are none, or if the thread has changed too much since. */
export async function readNotes(
  videoId: string,
  loadedComments: number,
): Promise<string | undefined> {
  const saved = (await readNotesCache()).find((entry) => entry.videoId === videoId);
  if (!saved) return undefined;
  const change = Math.abs(loadedComments - saved.loadedComments);
  return change <= saved.loadedComments * MAX_CHANGE ? saved.notes : undefined;
}
