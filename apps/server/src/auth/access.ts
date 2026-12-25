import { createRemoteJWKSet, type JWTPayload, jwtVerify } from 'jose';

/** Keys change every few weeks, and a new one is fetched at once. Old ones stay valid for some days. */
const KEEP_KEYS_MS = 24 * 60 * 60 * 1000;

/**
 * Checks tokens of one Access application against the keys of the team domain. The key set is kept for a day,
 * so that logins work while its address does not answer, and an unknown key id refetches it at most once per
 * cooldown. Returns null for every kind of invalid token.
 */
export const accessVerifier = (teamDomain: string, audience: string) => {
  const issuer = `https://${teamDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  const keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`), { cacheMaxAge: KEEP_KEYS_MS });
  return async (token: string | undefined): Promise<JWTPayload | null> => {
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer,
        audience,
        algorithms: ['RS256'],
        clockTolerance: 60,
        requiredClaims: ['exp'],
      });
      return payload;
    } catch {
      return null;
    }
  };
};

export const ACCESS_HEADER = 'cf-access-jwt-assertion';
