import { createRemoteJWKSet, type JWTPayload, jwtVerify } from 'jose';

/**
 * Checks tokens of one Access application against the keys of the team domain. The key set is cached, and an
 * unknown key id refetches it at most once per cooldown. Returns null for every kind of invalid token.
 */
export const accessVerifier = (teamDomain: string, audience: string) => {
  const issuer = `https://${teamDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  const keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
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
