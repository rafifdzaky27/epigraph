import './fonts.css';
import './tokens.css';
import './base.css';
import type { Palette } from '@epigraph/shared';
import { bookColours } from './palette';

const DEFAULT_PAGE = '#16110c';
let applied: string[] = [];

/**
 * Sets the colours of a book on `<html>`, because the fades are declared there. Null goes back to the
 * default palette. The background picture is drawn by `Atmosphere`.
 */
export const applyTheme = (book: { palette: Palette | null } | null): void => {
  const root = document.documentElement;
  const colours = book?.palette ? bookColours(book.palette) : {};
  root.dataset.palette = book?.palette ? 'cover' : 'default';
  for (const name of applied) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(colours)) root.style.setProperty(name, value);
  applied = Object.keys(colours);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', colours['--color-page'] ?? DEFAULT_PAGE);
};
