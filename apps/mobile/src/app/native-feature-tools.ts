import { DocumentError } from '../features/documents/types/document.types';
import { AppState } from 'react-native';
import * as Picker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { LensDocuments } from '../../modules/documents';
import { DocumentImportController } from '../features/documents/services/document-import-controller';
import { DocumentProcessor } from '../features/documents/services/document-processor';
import { createNativeDocumentSource } from '../features/documents/services/native-document-source';
import { createDeviceSampler, createDeviceStatusReader, readAvailableStorage } from '../features/documents/services/device-state-reader';
import type { DocumentImportTools, ImportFile } from '../features/documents/components/DocumentImportPanel';
import type { LocalFeatures } from './local-feature-runtime';

/** Only app-cache copies allocated by this adapter may be deleted, never original content:// sources. */
export function nativeFeatureTools(features: Pick<LocalFeatures, 'ownerId' | 'isCurrent' | 'documentStore'>) {
  const cached = new Set<string>(), controllers = new Set<DocumentImportController>();
  let disposed = false;
  const check = () => { if (disposed || !features.isCurrent()) throw new Error('SESSION_CHANGED'); };
  const deleteFile = async (uri: string) => {
    if (!cached.delete(uri)) return;
    const file = new File(uri); if (file.exists) file.delete();
  };
  const importTools: DocumentImportTools = {
    pickFiles: async (single = false) => {
      check();
      const result = await Picker.getDocumentAsync({ multiple: !single, copyToCacheDirectory: true,
        type: single ? ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'text/markdown', 'text/plain', 'image/jpeg', 'image/png', 'image/webp']
          : ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] });
      const assets = result.canceled ? [] : result.assets;
      for (const asset of assets) if (asset.uri.startsWith(Paths.cache.uri)) cached.add(asset.uri);
      try {
        check();
        return assets.map((asset): ImportFile => {
          const ext = asset.name.toLowerCase().split('.').pop();
          const kind = ext === 'pdf' ? 'pdf' : ext === 'docx' && single ? 'docx' : ext === 'md' && single ? 'markdown'
            : ext === 'txt' && single ? 'text' : ['jpg', 'jpeg', 'png', 'webp'].includes(ext ?? '') ? 'image' : null;
          if (!kind) throw new DocumentError('UNSUPPORTED_TYPE');
          if (asset.size != null && asset.size > 25_000_000) throw new DocumentError('ATTACHMENTS_INVALID');
          return { id: randomUUID(), name: asset.name, uri: asset.uri, kind, sizeBytes: asset.size ?? null };
        });
      } catch (error) { for (const asset of assets) await deleteFile(asset.uri); throw error; }
    },
    releaseFile: deleteFile,
    readText: async file => {
      check();
      const source = new File(file.uri);
      const limit = file.kind === 'docx' ? 25_000_000 : 200_003;
      if (!source.exists) throw new DocumentError('SOURCE_UNAVAILABLE');
      if (source.size > limit) throw new DocumentError('TEXT_TOO_LONG');
      let content: string;
      if (file.kind === 'docx') {
        if (!LensDocuments?.readWordText) throw new DocumentError('NATIVE_UNAVAILABLE');
        try { content = await LensDocuments.readWordText(file.uri); }
        catch (error) {
          const code = (error as { code?: string } | null)?.code;
          throw new DocumentError(code === 'TEXT_TOO_LONG' ? code : 'EXTRACTION_FAILED');
        }
      } else {
        content = await source.text();
      }
      check();
      return content.replace(/^\uFEFF/, '');
    },
    createController: onChange => {
      check(); const controller = new DocumentImportController({ session: features, onChange,
        availableStorageBytes: () => readAvailableStorage(LensDocuments),
        createSource: file => createNativeDocumentSource({ binding: LensDocuments, uri: file.uri, createTaskId: randomUUID }),
        createProcessor: onProgress => new DocumentProcessor({ store: features.documentStore, session: features, createId: randomUUID,
          now: Date.now, onProgress, sampleDevice: createDeviceSampler({ binding: LensDocuments, isForeground: () => AppState.currentState === 'active' }) }),
      });
      const track = async <T,>(operation: () => Promise<T>): Promise<T> => {
        check(); controllers.add(controller);
        try { return await operation(); }
        finally { controllers.delete(controller); }
      };
      return { importAll: (...args) => track(() => controller.importAll(...args)), resume: (...args) => track(() => controller.resume(...args)),
        cancel: () => { controller.cancel(); } };
    },
  };
  /** Private copies of content shared from another app. Adopted here, so dispose() deletes them on sign-out. */
  const takeSharedFiles = async (): Promise<ImportFile[]> => {
    if (disposed || !features.isCurrent() || !LensDocuments?.takeSharedFiles) return [];
    const raw = await LensDocuments.takeSharedFiles();
    const items = (Array.isArray(raw) ? raw : []) as Partial<Record<'uri' | 'name' | 'kind' | 'sizeBytes', unknown>>[];
    const uris = items.map(item => item?.uri).filter((uri): uri is string => typeof uri === 'string' && uri.startsWith(Paths.cache.uri));
    for (const uri of uris) cached.add(uri);
    const files = items.flatMap((item): ImportFile[] => {
      const { uri, name, kind, sizeBytes } = item ?? {};
      return typeof uri === 'string' && uris.includes(uri) && typeof name === 'string' && !!name && typeof sizeBytes === 'number' &&
        (kind === 'pdf' || kind === 'image' || kind === 'docx' || kind === 'text') ? [{ id: randomUUID(), name, uri, kind, sizeBytes }] : [];
    });
    const valid = files.length === items.length && files.length <= 3 && (files.length < 2 || files.every(file => file.kind === 'pdf' || file.kind === 'image'));
    if (!valid || disposed || !features.isCurrent()) { for (const uri of uris) await deleteFile(uri); return []; }
    return files;
  };
  return { importTools, deleteFile, takeSharedFiles,
    readDeviceStatus: createDeviceStatusReader({ binding: LensDocuments, isForeground: () => AppState.currentState === 'active' }),
    writeText: async (name: string, text: string) => {
      check(); if (!/^[a-f0-9-]{36}\.txt$/i.test(name)) throw new Error('INVALID_CACHE_NAME');
      const file = new File(Paths.cache, 'lens-upload-' + name); file.create({ overwrite: true });
      cached.add(file.uri); file.write(text); check(); return file.uri;
    },
    dispose: () => { disposed = true; controllers.forEach(controller => controller.cancel()); controllers.clear(); for (const uri of cached) void deleteFile(uri).catch(() => undefined); },
  };
}
