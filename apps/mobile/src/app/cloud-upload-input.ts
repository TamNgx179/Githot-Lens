/** Expo fetch replaces Content-Type for File/Blob bodies. Raw bytes preserve the upload contract. */
export async function cloudUploadBytes(file: { exists: boolean; size: number; arrayBuffer(): Promise<ArrayBuffer> }, limit: number): Promise<Uint8Array> {
  const size = file.size;
  if (!file.exists || !Number.isSafeInteger(size) || size < 1 || size > limit) throw new Error('JOB_INPUT_INVALID');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength !== size || bytes.byteLength > limit) throw new Error('JOB_INPUT_INVALID');
  return bytes;
}
