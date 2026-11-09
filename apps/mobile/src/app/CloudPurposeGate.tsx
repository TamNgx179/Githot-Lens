import { useEffect, useState, type ReactNode } from 'react';
import { AppState, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import type { CloudCapabilities } from '../features/document-jobs/cloud-capabilities';
import type { DocumentPurpose } from '../features/document-jobs/contracts';
import { usePreferences } from '../shared/preferences/PreferencesProvider';

/** Root composition only: no changes to Thanh's document UI/consent implementation. */
export function CloudPurposeGate({ api, purpose, children }: { api: { capabilities(): Promise<CloudCapabilities> };
  purpose: DocumentPurpose; children(available: boolean): ReactNode }) {
  const { t } = usePreferences();
  const [attempt, setAttempt] = useState(0), [state, setState] = useState<'checking' | 'ready' | 'unsupported' | 'unavailable' | 'error'>('checking');
  useEffect(() => {
    let alive = true, sequence = 0;
    const read = async () => {
      const ticket = ++sequence;
      setState('checking');
      try {
        const result = await api.capabilities(), capability = result.purposeSupport[purpose];
        if (alive && ticket === sequence) setState(result.intakeAvailable && result.mediaTypes.includes('text/plain') && capability.available
          ? 'ready' : capability.reason === 'unsupported' ? 'unsupported' : 'unavailable');
      } catch { if (alive && ticket === sequence) setState('error'); }
    };
    void read();
    const sub = AppState.addEventListener('change', next => { if (next === 'active') void read(); else { ++sequence; if (alive) setState('unavailable'); } });
    return () => { alive = false; ++sequence; sub.remove(); };
  }, [api, purpose, attempt]);
  return <>{children(state === 'ready')}{state !== 'ready' && <View style={{ gap: 8, padding: 16 }}>
    <Text accessibilityLiveRegion="polite">{state === 'checking' ? t('Checking cloud action…', 'Đang kiểm tra chức năng cloud…')
      : state === 'unsupported' ? t('This cloud action is not supported yet. Local processing and other available cloud actions are unchanged.', 'Chức năng cloud này chưa được hỗ trợ. Bạn vẫn có thể xử lý trên máy và dùng các chức năng cloud khả dụng khác.')
      : state === 'error' ? t('Cannot check cloud availability. Check your connection and try again.', 'Chưa kiểm tra được cloud. Kiểm tra kết nối rồi thử lại.')
      : t('This cloud action is temporarily unavailable. Your local document is kept.', 'Chức năng cloud này tạm thời chưa khả dụng. Tài liệu trên máy vẫn được giữ nguyên.')}</Text>
    {state !== 'checking' && <Button onPress={() => setAttempt(value => value + 1)}>{t('Check again', 'Kiểm tra lại')}</Button>}
  </View>}</>;
}
