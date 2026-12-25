import { paths } from '../routes';
import { Button, EmptyState, Page, ScreenTitle } from '../ui';
import styles from './shell.module.css';

/** For an address that is none of the screens. */
export const NotFound = () => (
  <Page title="Page not found">
    <ScreenTitle>Page not found</ScreenTitle>
    <div className={styles.notFound}>
      <EmptyState
        title="This page does not exist."
        action={
          <Button variant="outline" to={paths.library()}>
            Open library
          </Button>
        }
      />
    </div>
  </Page>
);
