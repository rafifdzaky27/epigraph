import '@fontsource-variable/hanken-grotesk';
import './tokens.css';
import './base.css';
import type { Palette } from '@epigraph/shared';

/** Sets the colours and the background picture of a book on `<html>`. Null goes back to the default. */
export const applyTheme = (book: { palette: Palette | null; backdrop: string | null } | null): void => {
  const root = document.documentElement;
  root.dataset.palette = book?.palette ? 'cover' : 'default';
  const set = (name: string, value: string | undefined) =>
    value ? root.style.setProperty(name, value) : root.style.removeProperty(name);
  set('--color-background', book?.palette?.background);
  set('--color-glow', book?.palette?.glow);
  set('--color-accent', book?.palette?.accent);
  set('--backdrop', book?.backdrop ? `url("${book.backdrop}")` : undefined);
};
