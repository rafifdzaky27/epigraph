import './fonts.css';
import './tokens.css';
import './base.css';
import type { Palette } from '@epigraph/shared';
import { edgeColour } from './edge';
import { bookColours } from './palette';

const DEFAULT_PAGE = '#16110c';
let applied: string[] = [];
let turn = 0;

let edge = DEFAULT_PAGE;
let cover: string | null = null;
const showEdge = () => {
  const colour = cover ?? edge;
  document.documentElement.style.setProperty('--color-edge', colour);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colour);
};
const setEdge = (colour: string) => {
  edge = colour;
  showEdge();
};

/** For a screen with a page colour of its own. Null gives the edge back to the book. */
export const coverEdge = (colour: string | null): void => {
  cover = colour;
  showEdge();
};

/**
 * Sets the colours of a book on `<html>`, because the fades are declared there. Null goes back to the
 * default palette. `Atmosphere` draws the background picture. Here it only gives the colour of the upper
 * edge, for the status bar.
 */
export const applyTheme = (book: { palette: Palette | null; backdrop?: string | null } | null): void => {
  const root = document.documentElement;
  const colours = book?.palette ? bookColours(book.palette) : {};
  root.dataset.palette = book?.palette ? 'cover' : 'default';
  for (const name of applied) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(colours)) root.style.setProperty(name, value);
  applied = Object.keys(colours);

  const page = colours['--color-page'] ?? DEFAULT_PAGE;
  turn += 1;
  const mine = turn;
  setEdge(page);
  if (book?.backdrop) {
    edgeColour(book.backdrop, page).then(
      (colour) => mine === turn && setEdge(colour),
      // The colour of the page is close enough.
      () => undefined,
    );
  }
};
