/** Internal helpers for inspecting untrusted boundary data. */

export function safeErrorCause(error: unknown): string {
  // JavaScript permits throwing any value, including revoked proxies and
  // objects with throwing getters or no primitive conversion.
  try {
    if (error instanceof Error) {
      const message: unknown = error.message;
      if (typeof message === 'string') return message;
    }
    return String(error);
  } catch {
    return 'Uninspectable thrown value';
  }
}

export function captureArrayLength(array: readonly unknown[]): number {
  // A Proxy over an Array can lie about length. Do not silently turn an
  // invalid length into an empty array or a partially traversed array.
  const length: unknown = array.length;
  if (typeof length !== 'number' || !Number.isInteger(length) ||
      length < 0 || length > 0xffffffff) {
    throw new TypeError('Invalid array length at input boundary.');
  }
  return length;
}
