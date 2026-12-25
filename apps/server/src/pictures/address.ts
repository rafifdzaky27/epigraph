import { BlockList, isIPv4 } from 'node:net';

const reserved = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  reserved.addSubnet(network, prefix);
}

/**
 * Only IPv4. Devices of a home network often have public IPv6 addresses, so those cannot be told apart from
 * the internet.
 */
export const isPublicAddress = (address: string): boolean => isIPv4(address) && !reserved.check(address);

/** `port` as in `URL.port`: empty for the default port of the protocol. */
export const isWebPort = (port: string): boolean => port === '' || port === '80' || port === '443';
