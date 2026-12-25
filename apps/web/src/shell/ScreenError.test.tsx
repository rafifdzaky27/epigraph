import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';
import { paths } from '../routes';
import { ScreenError } from './ScreenError';

it('offers a way out when a screen fails to load', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const lazy = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
  const router = createMemoryRouter([
    { path: '/', errorElement: <ScreenError />, children: [{ index: true, lazy }] },
  ]);
  render(<RouterProvider router={router} />);
  expect(await screen.findByRole('heading', { name: 'This screen could not be shown.' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Load again' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open library' })).toHaveAttribute('href', paths.library());
  vi.restoreAllMocks();
});
