import { type ComponentType, lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, type RouteObject, RouterProvider } from 'react-router';
import { patterns, type ScreenName } from './routes';

const screens: Record<ScreenName, () => Promise<{ default: ComponentType }>> = {
  library: () => import('./screens/library'),
  addBook: () => import('./screens/add-book'),
  bookHome: () => import('./screens/book-home'),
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

export const routes: RouteObject[] = [
  ...(Object.keys(patterns) as ScreenName[]).map((name) => {
    const Screen = lazy(screens[name]);
    return {
      path: patterns[name],
      element: (
        <Suspense fallback={null}>
          <Screen />
        </Suspense>
      ),
    };
  }),
  { path: '*', element: <Navigate to={patterns.library} replace /> },
];

const router = createBrowserRouter(routes);

export const App = () => <RouterProvider router={router} />;
