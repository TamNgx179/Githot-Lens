import { AppState } from 'react-native';
import * as Picker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { LensDocuments } from '../../modules/documents';
import { DocumentImportController, type PickedFile } from '../features/documents/services/document-import-controller';
import { DocumentProcessor } from '../features/documents/services/document-processor';
import { createNativeDocumentSource } from '../features/documents/services/native-document-source';
import { createDeviceSampler, createDeviceStatusReader, readAvailableStorage } from '../features/documents/services/device-state-reader';
import type { DocumentImportTools } from '../features/documents/components/DocumentImportPanel';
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
    pickFiles: async () => {
      check(); const result = await Picker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true,
        type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] });
      const assets = result.canceled ? [] : result.assets;
      // Record all returned copies first, including callbacks invalidated during the picker.
      for (const asset of assets) if (asset.uri.startsWith(Paths.cache.uri)) cached.add(asset.uri);
      try { check(); return assets.map((asset): PickedFile => ({ id: randomUUID(), name: asset.name, uri: asset.uri,
        kind: asset.mimeType === 'application/pdf' ? 'pdf' : 'image', sizeBytes: asset.size ?? null })); }
      catch (error) { for (const asset of assets) await deleteFile(asset.uri); throw error; }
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
  return { importTools, deleteFile,
    readDeviceStatus: createDeviceStatusReader({ binding: LensDocuments, isForeground: () => AppState.currentState === 'active' }),
    writeText: async (name: string, text: string) => {
      check(); if (!/^[a-f0-9-]{36}\.txt$/i.test(name)) throw new Error('INVALID_CACHE_NAME');
      const file = new File(Paths.cache, 'lens-upload-' + name); file.create({ overwrite: true });
      cached.add(file.uri); file.write(text); check(); return file.uri;
    },
    dispose: () => { disposed = true; controllers.forEach(controller => controller.cancel()); controllers.clear(); for (const uri of cached) void deleteFile(uri).catch(() => undefined); },
  };
}
