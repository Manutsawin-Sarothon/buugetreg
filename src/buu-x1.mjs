/**
 * Compatibility adapter for the REG form script xEpx() -> hidden input x1.
 * This is reversible obfuscation, NOT password encryption. Never persist or log
 * the source password, the x1 value, or the REG session cookies.
 *
 * The key passed by REG is used as its *literal string* (it looks like Base64).
 * The browser's xxR uses UTF-16 code units; dTF reverses UTF-16 code units.
 * bzE then uses TextEncoder (UTF-8) before btoa.
 */
export function xEpxCompatible(value, key, mode) {
  if (typeof value !== 'string' || typeof key !== 'string' || key.length === 0) {
    throw new TypeError('Expected a string value and nonempty string key');
  }
  if (mode !== 'dx') throw new RangeError('Only the observed dx mode is supported');

  let xor = '';
  for (let i = 0; i < value.length; i++) {
    xor += String.fromCharCode(value.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  }
  const reversed = xor.split('').reverse().join('');
  let transformed = '';
  for (let i = 0; i < reversed.length; i++) {
    transformed += String.fromCharCode(reversed.charCodeAt(i) ^ 0x2a);
  }
  return Buffer.from(transformed, 'utf8').toString('base64');
}

/** Equivalent to JSON.stringify(btoa([xEpx(password), xEpx(username)])) */
export function buildBuuX1(username, password, key, mode) {
  const encodedPassword = xEpxCompatible(password, key, mode);
  const encodedUsername = xEpxCompatible(username, key, mode);
  const commaJoined = `${encodedPassword},${encodedUsername}`;
  const secondBase64 = Buffer.from(commaJoined, 'latin1').toString('base64');
  return JSON.stringify(secondBase64);
}
