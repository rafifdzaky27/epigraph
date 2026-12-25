import { mix } from './palette';

/** `Atmosphere` draws the picture this much larger, and covers it with the page colour. */
const SCALE = 1.15;
const PICTURE_SHARE = 0.22;
/** Height of the band that counts, in pixels of the window. */
const BAND = 60;

/** The colour that `Atmosphere` has along the upper edge of the window. */
export const edgeColour = async (backdrop: string, page: string): Promise<string> => {
  const picture = new Image();
  picture.src = backdrop;
  await picture.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 2;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return page;
  const { naturalWidth, naturalHeight } = picture;
  const zoom = Math.max(window.innerWidth / naturalWidth, window.innerHeight / naturalHeight) * SCALE;
  const width = window.innerWidth / zoom;
  const left = (naturalWidth - width) / 2;
  const top = (naturalHeight - window.innerHeight / zoom) / 2;
  context.drawImage(picture, left, top, width, Math.max(1, BAND / zoom), 0, 0, 16, 2);
  const { data } = context.getImageData(0, 0, 16, 2);
  const sum = [0, 0, 0];
  for (let at = 0; at < data.length; at += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      sum[channel] = (sum[channel] as number) + (data[at + channel] as number);
    }
  }
  const hex = sum.map((value) =>
    Math.round(value / (data.length / 4))
      .toString(16)
      .padStart(2, '0'),
  );
  return mix(`#${hex.join('')}`, page, PICTURE_SHARE);
};
