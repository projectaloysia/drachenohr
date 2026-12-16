// Both sides prove knowledge of the pairing key without sending it over the socket.
export const address = '127.0.0.1:4317';
export const keyPattern = /^[0-9a-f]{32}$/;
const bytes = new TextEncoder();

export function nonce() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
}

export async function proof(secret, role, client, server) {
  const key = await crypto.subtle.importKey('raw', bytes.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, bytes.encode(`${role}:${client}:${server}`));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}
