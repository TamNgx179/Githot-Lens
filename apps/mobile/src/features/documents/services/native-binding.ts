/**
 * JS shape of the Kotlin LensDocuments module (apps/mobile/modules/documents). Services depend on
 * this interface only, so tests use fakes and missing native support degrades to `null`.
 */
export interface LensDocumentsBinding {
  getCapabilities(): unknown;
  getDeviceState(): unknown;
  getAvailableStorageBytes(): unknown;
  /** Optional: older development builds lack it and read as unknown connectivity. */
  getNetworkState?(): unknown;
  inspect(uri: string, taskId: string): Promise<unknown>;
  readWordText?(uri: string): Promise<string>;
  /** Optional: older builds have no share target. Hands each shared batch over once. */
  takeSharedFiles?(): Promise<unknown>;
  extractPage(taskId: string, page: number, maxLongEdge: number, maxPixels: number): Promise<unknown>;
  cancel(taskId: string): void;
  release(taskId: string): Promise<void>;
}

export interface NativeCapabilities {
  sdkInt: number | null;
  pdfRender: boolean;
  /** Original PDF text extraction is available on Android API 35+. */
  pdfTextLayer: boolean;
  ocr: boolean;
  thermalStatus: boolean;
}

/** Codes the native module may raise; anything else is reported as EXTRACTION_FAILED. */
export const NATIVE_ERROR_CODES: ReadonlySet<string> = new Set([
  'NATIVE_UNAVAILABLE', 'INVALID_TASK', 'TASK_EXISTS', 'TASK_NOT_FOUND', 'INVALID_URI', 'INVALID_POLICY',
  'SOURCE_UNREADABLE', 'PERMISSION_DENIED', 'DISK_FULL', 'EMPTY_FILE', 'FILE_TOO_LARGE', 'UNSUPPORTED_TYPE',
  'INVALID_PAGE_COUNT', 'INVALID_PAGE', 'PDF_LOCKED', 'PDF_INVALID', 'IMAGE_INVALID', 'IMAGE_TOO_LARGE',
  'OUT_OF_MEMORY', 'OCR_TIMEOUT', 'OCR_FAILED', 'CANCELLED', 'TEXT_TOO_LONG',
]);

export function nativeErrorCode(error: unknown): string {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' && NATIVE_ERROR_CODES.has(code) ? code : 'EXTRACTION_FAILED';
}

/** Unknown or malformed capability data means "not supported", never "supported". */
export function readCapabilities(binding: LensDocumentsBinding | null): NativeCapabilities {
  const none: NativeCapabilities = { sdkInt: null, pdfRender: false, pdfTextLayer: false, ocr: false, thermalStatus: false };
  if (!binding) return none;
  try {
    const raw = binding.getCapabilities();
    if (!raw || typeof raw !== 'object') return none;
    const value = raw as Record<string, unknown>;
    return {
      sdkInt: Number.isInteger(value.sdkInt) && (value.sdkInt as number) > 0 ? value.sdkInt as number : null,
      pdfRender: value.pdfRender === true,
      pdfTextLayer: value.pdfTextLayer === true,
      ocr: value.ocr === true,
      thermalStatus: value.thermalStatus === true,
    };
  } catch {
    return none;
  }
}
