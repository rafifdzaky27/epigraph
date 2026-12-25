import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { isPublicAddress } from './address';
import { download } from './download';

let server: http.Server;
let requests = 0;
beforeAll(async () => {
  server = http.createServer((_, response) => {
    requests += 1;
    response.end('reached');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

it('knows private and reserved addresses', () => {
  const refused = ['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.53', '169.254.169.254', '172.31.0.1'];
  for (const address of [...refused, '192.168.0.1', '224.0.0.1', '255.255.255.255', '::1', 'fd00::1']) {
    expect([address, isPublicAddress(address)]).toEqual([address, false]);
  }
  for (const address of ['1.1.1.1', '172.32.0.1', '100.128.0.1']) expect(isPublicAddress(address)).toBe(true);
});

it('never connects to this machine, by address or by name', async () => {
  const { port } = server.address() as AddressInfo;
  for (const host of [`127.0.0.1:${port}`, '127.0.0.1', '2130706433', 'localhost', `localhost:${port}`]) {
    await expect(download(`http://${host}/`)).rejects.toMatchObject({ code: 'image_unavailable' });
  }
  expect(requests).toBe(0);
});
