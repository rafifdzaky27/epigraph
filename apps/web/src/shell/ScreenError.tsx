import { paths } from '../routes';
import { Button } from '../ui/buttons';
import styles from './shell.module.css';

/**
 * Stands in for a screen that failed, or for a part of the app that could not be loaded. It uses no data and
 * no other part of the app, because those can be what failed. The link loads the app from the start.
 */
export const ScreenError = () => (
  <main className={styles.error}>
    <h1 className="t-heading">This screen could not be shown.</h1>
    <p className="t-body">Everything you saved is still there.</p>
    <Button variant="main" onClick={() => window.location.reload()}>
      Load again
    </Button>
    <a href={paths.library()} className={styles.errorLink}>
      Open library
    </a>
  </main>
);
