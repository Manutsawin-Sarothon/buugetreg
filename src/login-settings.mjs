/** Local-only login toggle. Never accept credentials when bound to a network interface. */
export function isLocalLoginEnabled({host, envValue} = {}) {
  const loopback = new Set(['127.0.0.1', '::1', 'localhost']);
  return loopback.has(host) && (envValue === undefined || envValue === '1');
}
