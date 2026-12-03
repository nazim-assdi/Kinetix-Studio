const MAX_UINT64 = 0xffff_ffff_ffff_ffffn;

/** Parse the decimal NT handle emitted by the native OpenFX helper. */
export function parseNativeSharedTextureHandle(value: unknown): bigint {
  if (typeof value !== 'string' || value.length === 0 || [...value].some((char) => char < '0' || char > '9')) {
    throw new Error('The native OpenFX service returned an invalid shared texture handle.');
  }

  const handle = BigInt(value);
  if (handle === 0n || handle > MAX_UINT64) {
    throw new Error('The native OpenFX service returned an out-of-range shared texture handle.');
  }
  return handle;
}
