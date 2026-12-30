import { type ComponentType, lazy, Suspense } from 'react';
import { createBrowserRouter, type RouteObject, RouterProvider } from 'react-router';
import { patterns, type ScreenName } from './routes';
import { AppShell } from './shell/AppShell';
import { NotFound } from './shell/NotFound';
import { ScreenError } from './shell/ScreenError';
import { startAtLastBook } from './ui/route-frame';

const screens: Record<ScreenName, () => Promise<{ default: ComponentType }>> = {
  library: () => import('./screens/library'),
  addBook: () => import('./screens/add-book'),
  bookHome: () => import('./screens/book-home'),
  reader: () => import('./screens/reader'),
  storySoFar: () => import('./screens/story-so-far'),
  chapters: () => import('./screens/chapters'),
  chapterRecap: () => import('./screens/chapter-recap'),
  ask: () => import('./screens/ask'),
  cards: () => import('./screens/cards'),
  cardDetail: () => import('./screens/card-detail'),
  imagePicker: () => import('./screens/image-picker'),
  relationshipMap: () => import('./screens/relationship-map'),
  mysteries: () => import('./screens/mysteries'),
  mysteryDetail: () => import('./screens/mystery-detail'),
  notes: () => import('./screens/notes'),
  settings: () => import('./screens/settings'),
};

/** Shows every shared component. It is not part of the built app. */
const Gallery = import.meta.env.DEV ? lazy(() => import('./shell/dev/Gallery')) : null;

export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <ScreenError />,
    children: [
      ...(Object.keys(patterns) as ScreenName[]).map((name): RouteObject => {
        const Screen = lazy(screens[name]);
        return {
          path: patterns[name],
          element: (
            <Suspense fallback={null}>
              <Screen />
            </Suspense>
          ),
          // Here too, so that the navigation stays when one screen fails.
          errorElement: <ScreenError />,
        };
      }),
      { path: '*', element: <NotFound /> },
    ],
  },
  ...(Gallery
    ? [
        {
          path: '/dev/ui',
          element: (
            <Suspense fallback={null}>
              <Gallery />
            </Suspense>
          ),
        },
      ]
    : []),
];

startAtLastBook();
const router = createBrowserRouter(routes);

export const App = () => <RouterProvider router={router} />;
