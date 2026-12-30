import { getSiteUrl } from '@/lib/backend';

/** A text in which [words](/page) are links to pages of our website. */
export function LinkedText({ text }: { text: string }) {
  // Every match adds two parts, so the texts between links are at 0, 3, 6 and so on.
  const parts = text.split(/\[([^\]]+)\]\((\/[^)]*)\)/);
  return parts.map((part, index) => {
    if (index % 3 === 0) return part;
    if (index % 3 === 2) return null;
    return (
      <a key={index} href={getSiteUrl(parts[index + 1]!)} target="_blank" rel="noreferrer">
        {part}
      </a>
    );
  });
}
