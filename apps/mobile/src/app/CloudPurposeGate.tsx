import { useEffect, useState, type ReactNode } from 'react';
import { AppState, View } from 'react-native';
import { Text } from 'react-native-paper';
import { Button } from '../shared/components/DepthControls';
import type { CloudCapabilities } from '../features/document-jobs/cloud-capabilities';
import type { DocumentPurpose } from '../features/document-jobs/contracts';
import { usePreferences } from '../shared/preferences/PreferencesProvider';

/** Root composition only: no changes to Thanh's document UI/consent implementation. */
export function CloudPurposeGate({ api, purpose, children, inlineNotice = false }: { api: { capabilities(): Promise<CloudCapabilities> };
  purpose: DocumentPurpose; children(available: boolean, notice?: ReactNode): ReactNode; inlineNotice?: boolean }) {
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
  const notice = state !== 'ready' && <View style={{ gap: 8, padding: 16 }}>
    <Text accessibilityLiveRegion="polite">{state === 'checking' ? t('Checking server processing…', 'Đang kiểm tra dịch vụ xử lý…')
      : state === 'unsupported' ? t('General document processing on the server is not available yet.', 'Máy chủ chưa hỗ trợ xử lý tài liệu thông thường.')
      : state === 'error' ? t('Could not check server processing. Check your connection and try again.', 'Chưa kiểm tra được dịch vụ xử lý. Kiểm tra kết nối rồi thử lại.')
      : t('Server processing is temporarily unavailable. You can still read documents on this device.', 'Máy chủ tạm thời chưa xử lý được. Bạn vẫn có thể đọc tài liệu trên máy.')}</Text>
    {state !== 'checking' && <Button onPress={() => setAttempt(value => value + 1)}>{t('Check again', 'Kiểm tra lại')}</Button>}
  </View>;
  return inlineNotice ? children(state === 'ready', notice) : <>{children(state === 'ready')}{notice}</>;
}
