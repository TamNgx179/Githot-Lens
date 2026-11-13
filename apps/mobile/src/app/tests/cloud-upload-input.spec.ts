import { cloudUploadBytes } from '../cloud-upload-input';
it('returns exact raw UTF-8 bytes instead of a MIME-bearing File/Blob', async () => {
  const bytes = new TextEncoder().encode('Tài liệu mẫu 🌿');
  const body = await cloudUploadBytes({ exists: true, size: bytes.byteLength, arrayBuffer: async () => bytes.buffer as ArrayBuffer }, 100);
  expect(body).toBeInstanceOf(Uint8Array);
  expect(Array.from(body)).toEqual(Array.from(bytes));
  expect('type' in body).toBe(false);
});
it.each([0, -1, NaN, Infinity, 101])('rejects invalid/oversized input (%s) before reading', async size => {
  const read = jest.fn();
  await expect(cloudUploadBytes({ exists: true, size, arrayBuffer: read }, 100)).rejects.toThrow('JOB_INPUT_INVALID');
  expect(read).not.toHaveBeenCalled();
});
it('rejects missing or changed files without uploading partial bytes', async () => {
  const read = jest.fn(async () => new ArrayBuffer(11));
  await expect(cloudUploadBytes({ exists: false, size: 10, arrayBuffer: read }, 100)).rejects.toThrow('JOB_INPUT_INVALID');
  expect(read).not.toHaveBeenCalled();
  await expect(cloudUploadBytes({ exists: true, size: 10, arrayBuffer: read }, 100)).rejects.toThrow('JOB_INPUT_INVALID');
});
