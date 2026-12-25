import { ApiError } from '@epigraph/shared';

/** Stands in for a function that has a signature and no body yet. Routes answer it with 501. */
export const notImplemented = (name: string): never => {
  throw new ApiError('not_implemented', `${name} is not built yet.`);
};
