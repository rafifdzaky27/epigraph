import { lookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { ApiError } from '@epigraph/shared';
import { isPublicAddress, isWebPort } from './address';

export const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

/** The address that was checked is the one that is used, so a second DNS answer cannot replace it. */
const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { family: 4, all: true }, (error, found) => {
    const first = found?.[0];
    if (error || !first || !found.every(({ address }) => isPublicAddress(address))) {
      done(error ?? new Error('Not a public address'), '', 4);
    } else if (options.all) done(null, found);
    else done(null, first.address, 4);
  });
};

const checked = (address: string | URL, base?: URL): URL => {
  const url = new URL(address, base);
  const host = url.hostname;
  // Node does not look up literal addresses, so they are checked here. IPv6 ones start with a bracket.
  const literal = isIP(host) !== 0 || host.startsWith('[');
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username !== '' ||
    url.password !== '' ||
    !isWebPort(url.port) ||
    (literal && !isPublicAddress(host))
  ) {
    throw new Error('Address not allowed');
  }
  return url;
};

/** Answers with the bytes, or with the address of a redirect. */
const get = (url: URL, signal: AbortSignal): Promise<Buffer | string> =>
  new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).get(
      url,
      {
        agent: false,
        family: 4,
        lookup: publicLookup,
        signal,
        headers: {
          accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.8',
          'user-agent': 'Mozilla/5.0 (compatible; Epigraph/1.0)',
        },
      },
      (response) => {
        const refuse = (reason: string) => {
          request.destroy();
          reject(new Error(reason));
        };
        const { statusCode = 0, headers } = response;
        if (statusCode >= 300 && statusCode < 400 && headers.location) {
          request.destroy();
          resolve(headers.location);
          return;
        }
        if (statusCode !== 200) return refuse(`Status ${statusCode}`);
        if (Number(headers['content-length'] ?? 0) > MAX_DOWNLOAD_BYTES) return refuse('Too large');
        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_DOWNLOAD_BYTES) refuse('Too large');
          else chunks.push(chunk);
        });
        response.on('end', () => resolve(Buffer.concat(chunks)));
        response.on('error', reject);
        response.on('aborted', () => reject(new Error('Cut off')));
      },
    );
    request.on('error', reject);
  });

/**
 * Loads a file from an address that nobody vouches for. Private addresses, other ports, large files and slow
 * servers are refused, also behind a redirect. What the bytes are is decided by `preparePicture`.
 */
export const download = async (address: string, signal?: AbortSignal): Promise<Buffer> => {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const either = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    let url = checked(address);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const answer = await get(url, either);
      if (typeof answer !== 'string') return answer;
      url = checked(answer, url);
    }
  } catch {
    // The reason would tell a reader about the network of the server.
  }
  throw new ApiError('image_unavailable');
};
