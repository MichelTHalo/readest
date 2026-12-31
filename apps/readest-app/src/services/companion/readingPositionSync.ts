/**
 * Exact-file progress follows the most recent saved reading position, even
 * when a reader intentionally goes backwards. Older devices cannot advance
 * it just because they were further into the book. Missing legacy clocks
 * and equal timestamps retain the reader's established forward-only rule.
 */
export function shouldAdoptReadingPosition({
  localLocation,
  remoteLocation,
  localSavedAt,
  remoteSavedAt,
  remoteIsAhead,
  readingChanged,
}: {
  localLocation?: string;
  remoteLocation: string;
  localSavedAt: number;
  remoteSavedAt?: number;
  remoteIsAhead: boolean;
  readingChanged: boolean;
}): boolean {
  if (readingChanged || localLocation === remoteLocation) return false;
  if (!localLocation) return true;
  if (remoteSavedAt && remoteSavedAt > localSavedAt) return true;
  return (!remoteSavedAt || remoteSavedAt === localSavedAt) && remoteIsAhead;
}
