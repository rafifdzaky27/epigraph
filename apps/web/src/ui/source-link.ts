/** Places that tell the whole story of a book. Sites of artists and shops are fine. */
const TELLS_STORIES =
  /(^|\.)(coppermind\.net|fandom\.com|wikia\.com|tvtropes\.org|reddit\.com|goodreads\.com|quora\.com)$|wiki/i;

/** The address of a picture, or null when the page behind it could spoil the book. The artist stays named. */
export const safeSource = (address: string | null | undefined): string | null => {
  if (!address || !URL.canParse(address)) return null;
  return TELLS_STORIES.test(new URL(address).hostname) ? null : address;
};
