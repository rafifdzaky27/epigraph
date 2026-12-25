import { expect, it } from 'vitest';
import { calmTitle } from './calm-title';

it('calms titles in capitals only', () => {
  expect(calmTitle('THE GALLERY OF MAPS')).toBe('The Gallery of Maps');
  expect(calmTitle('EYES, HANDS, OR SPHERES?')).toBe('Eyes, Hands, or Spheres?');
  expect(calmTitle('A LIGHT BY WHICH TO SEE')).toBe('A Light by which to See');
  expect(calmTitle('To Kill')).toBe('To Kill');
  expect(calmTitle('1984')).toBe('1984');
  expect(calmTitle(null)).toBeNull();
});
