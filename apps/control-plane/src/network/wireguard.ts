import crypto from 'node:crypto';

export interface WireGuardKeyPair {
  privateKey: string;
  publicKey: string;
}

export interface SessionWireGuardTunnel {
  sessionId: string;
  clientAddress: string;
  vmAddress: string;
  relayEndpoint: string;
  clientPublicKey: string;
  vmPublicKey: string;
  clientConfig: string;
  clientConfigBase64: string;
  vmConfig: string;
  vmConfigBase64: string;
}

/**
 * Generates a standards-compliant 32-byte Curve25519 (X25519) WireGuard keypair
 * using Node.js native OpenSSL crypto — zero external binaries required.
 */
export function generateWireGuardKeyPair(): WireGuardKeyPair {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
  const privDer = privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer;
  const pubDer = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;

  // PKCS8 X25519 DER ends with the 32-byte raw private scalar; SPKI DER ends with the 32-byte raw public key
  const rawPrivate = privDer.subarray(privDer.length - 32);
  const rawPublic = pubDer.subarray(pubDer.length - 32);

  return {
    privateKey: rawPrivate.toString('base64'),
    publicKey: rawPublic.toString('base64')
  };
}

/**
 * Builds an ephemeral, per-session WireGuard point-to-point config pair
 * connecting the PepperAi thin client to a rented Linux or Windows GPU VM
 * for low-latency encrypted Sunshine/Moonlight streaming.
 */
export function createSessionWireGuardTunnel(sessionId: string): SessionWireGuardTunnel {
  const clientKeys = generateWireGuardKeyPair();
  const vmKeys = generateWireGuardKeyPair();
  const relayEndpoint = process.env.PEPPER_WG_RELAY_ENDPOINT || 'relay.pepperai.local:51820';

  // Derive deterministic /24 subnet host octet from sessionId (10.99.x.1 <-> 10.99.x.2)
  const hash = crypto.createHash('sha256').update(sessionId).digest();
  const subnet = 10 + (hash[0] % 220);
  const clientAddress = `10.99.${subnet}.1/30`;
  const vmAddress = `10.99.${subnet}.2/30`;

  const vmConfig = [
    '[Interface]',
    `PrivateKey = ${vmKeys.privateKey}`,
    `Address = ${vmAddress}`,
    'ListenPort = 51820',
    '',
    '[Peer]',
    `PublicKey = ${clientKeys.publicKey}`,
    `AllowedIPs = 10.99.${subnet}.1/32`,
    'PersistentKeepalive = 15'
  ].join('\n');

  const clientConfig = [
    '[Interface]',
    `PrivateKey = ${clientKeys.privateKey}`,
    `Address = ${clientAddress}`,
    '',
    '[Peer]',
    `PublicKey = ${vmKeys.publicKey}`,
    `Endpoint = ${relayEndpoint}`,
    `AllowedIPs = 10.99.${subnet}.2/32`,
    'PersistentKeepalive = 15'
  ].join('\n');

  return {
    sessionId,
    clientAddress,
    vmAddress,
    relayEndpoint,
    clientPublicKey: clientKeys.publicKey,
    vmPublicKey: vmKeys.publicKey,
    clientConfig,
    clientConfigBase64: Buffer.from(clientConfig, 'utf-8').toString('base64'),
    vmConfig,
    vmConfigBase64: Buffer.from(vmConfig, 'utf-8').toString('base64')
  };
}
