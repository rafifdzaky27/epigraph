/** A choice for this device: a phone is held closer than a laptop. */
export type TextSize = 'normal' | 'large' | 'largest';

const KEY = 'epigraph.text-size';

export const textSize = (): TextSize => {
  const stored = localStorage.getItem(KEY);
  return stored === 'large' || stored === 'largest' ? stored : 'normal';
};

export const setTextSize = (size: TextSize): void => {
  localStorage.setItem(KEY, size);
  document.documentElement.dataset.text = size;
};

export const applyTextSize = (): void => {
  document.documentElement.dataset.text = textSize();
};
