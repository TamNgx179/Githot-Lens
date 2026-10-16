import { requireOptionalNativeModule } from 'expo';
import type { LensDocumentsBinding } from '../../src/features/documents/services/native-binding';

/**
 * Android LensDocuments module (Kotlin, ./android). `null` on web, in Expo Go or before a
 * development build includes the module: callers must treat that as "native unavailable" and
 * keep text import/manual entry working (E-12).
 */
export const LensDocuments = requireOptionalNativeModule<LensDocumentsBinding>('LensDocuments');
