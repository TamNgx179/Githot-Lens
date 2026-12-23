import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { ImportFile } from '../features/documents/components/DocumentImportPanel';

export interface SharedFileSource {
  takeSharedFiles(): Promise<ImportFile[]>;
  deleteFile(uri: string): Promise<void>;
}

/**
 * Claims content shared from other apps once a signed-in session is ready, and again whenever Lens
 * returns to the foreground. It only holds the files for review: nothing is processed or uploaded here.
 */
export function useSharedFiles(source: SharedFileSource | null) {
  const [batch, setBatch] = useState<{ source: SharedFileSource; files: ImportFile[] } | null>(null);
  const waiting = useRef<typeof batch>(null);
  useEffect(() => {
    if (!source) return;
    let alive = true;
    const take = async () => {
      const files = await source.takeSharedFiles().catch(() => []);
      if (!files.length) return;
      if (!alive) { for (const file of files) void source.deleteFile(file.uri).catch(() => undefined); return; }
      // Not opened yet: the newest share wins.
      const older = waiting.current;
      if (older) for (const file of older.files) void older.source.deleteFile(file.uri).catch(() => undefined);
      waiting.current = { source, files };
      setBatch(waiting.current);
    };
    void take();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void take(); });
    // The source's own dispose() deletes files it already handed over.
    return () => { alive = false; subscription.remove(); waiting.current = null; setBatch(null); };
  }, [source]);
  const clearSharedFiles = useCallback(() => { waiting.current = null; setBatch(null); }, []);
  return { sharedFiles: batch && batch.source === source ? batch.files : null, clearSharedFiles };
}
