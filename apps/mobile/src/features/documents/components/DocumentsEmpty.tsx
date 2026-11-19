import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { ClayEmptyState } from '../../../shared/components/ClayEmptyState';


export function DocumentsEmpty() {
  const { t } = usePreferences();
  return <ClayEmptyState kind="documents" framed title={t('No files yet.', 'Chưa có tệp nào.')}
    description={t('Choose a file or paste text to use in Chat and Calendar.', 'Chọn tệp hoặc dán nội dung để dùng trong Chat và Lịch.')} />;
}
