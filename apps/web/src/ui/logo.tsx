/** Two bookmarks that form a quotation mark: an epigraph is the quotation that opens a chapter. */
export const LogoMark = ({ size = 18 }: { size?: number }) => (
  <svg viewBox="4 18 88 64" width={(size * 88) / 64} height={size} aria-hidden>
    <path d="M17.5 18H45.5L33.5 82L21 69L4.5 82Z" fill="currentColor" />
    <path d="M63.5 18H91.5L79.5 82L67 69L50.5 82Z" fill="var(--color-accent)" />
  </svg>
);
