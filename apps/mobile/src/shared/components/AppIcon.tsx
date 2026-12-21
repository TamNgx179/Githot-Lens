import Download from 'lucide-react-native/icons/download';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import ArrowUp from 'lucide-react-native/icons/arrow-up';
import Bell from 'lucide-react-native/icons/bell';
import CalendarDays from 'lucide-react-native/icons/calendar-days';
import Camera from 'lucide-react-native/icons/camera';
import Check from 'lucide-react-native/icons/check';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import ChevronUp from 'lucide-react-native/icons/chevron-up';
import Eye from 'lucide-react-native/icons/eye';
import EyeOff from 'lucide-react-native/icons/eye-off';
import FileText from 'lucide-react-native/icons/file-text';
import FileUp from 'lucide-react-native/icons/file-up';
import ClipboardPaste from 'lucide-react-native/icons/clipboard-paste';
import Archive from 'lucide-react-native/icons/archive';
import Folder from 'lucide-react-native/icons/folder';
import EllipsisVertical from 'lucide-react-native/icons/ellipsis-vertical';
import CircleAlert from 'lucide-react-native/icons/circle-alert';
import Clock from 'lucide-react-native/icons/clock';
import CalendarPlus from 'lucide-react-native/icons/calendar-plus';
import Globe from 'lucide-react-native/icons/globe';
import Languages from 'lucide-react-native/icons/languages';
import HelpCircle from 'lucide-react-native/icons/circle-question-mark';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import Info from 'lucide-react-native/icons/info';
import LockKeyhole from 'lucide-react-native/icons/lock-keyhole';
import LogOut from 'lucide-react-native/icons/log-out';
import Mail from 'lucide-react-native/icons/mail';
import MapPin from 'lucide-react-native/icons/map-pin';
import Pin from 'lucide-react-native/icons/pin';
import PinOff from 'lucide-react-native/icons/pin-off';
import Menu from 'lucide-react-native/icons/menu';
import MessageCircle from 'lucide-react-native/icons/message-circle';
import Moon from 'lucide-react-native/icons/moon';
import Pencil from 'lucide-react-native/icons/pencil';
import Phone from 'lucide-react-native/icons/phone';
import Plus from 'lucide-react-native/icons/plus';
import RefreshCw from 'lucide-react-native/icons/refresh-cw';
import CircleSlash from 'lucide-react-native/icons/circle-slash';
import Store from 'lucide-react-native/icons/store';
import Repeat2 from 'lucide-react-native/icons/repeat-2';
import Settings from 'lucide-react-native/icons/settings';
import ShieldCheck from 'lucide-react-native/icons/shield-check';
import Sun from 'lucide-react-native/icons/sun';
import Trash2 from 'lucide-react-native/icons/trash';
import UserRound from 'lucide-react-native/icons/user-round';
import X from 'lucide-react-native/icons/x';
// Paper and custom controls share one explicitly imported icon set.
const icons = {
  'download-outline': Download, 'arrow-left': ArrowLeft, 'arrow-up': ArrowUp, 'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight, 'chevron-up': ChevronUp, 'chevron-down': ChevronDown,
  'chat-outline': MessageCircle, 'file-document-outline': FileText,
  'file-upload-outline': FileUp, 'clipboard-text-outline': ClipboardPaste,
  history: Archive, 'folder-outline': Folder, 'dots-vertical': EllipsisVertical, pin: Pin, 'pin-off': PinOff,
  'alert-circle-outline': CircleAlert, 'clock-outline': Clock, 'calendar-plus': CalendarPlus,
  'calendar-outline': CalendarDays, 'file-restore-outline': Archive,
  'calendar-month-outline': CalendarDays, 'account-outline': UserRound,
  'pencil-outline': Pencil, 'camera-outline': Camera, 'lock-outline': LockKeyhole,
  'email-outline': Mail, 'phone-outline': Phone, 'map-marker-outline': MapPin,
  'eye-outline': Eye, 'eye-off-outline': EyeOff, 'cog-outline': Settings,
  'shield-check-outline': ShieldCheck, 'bell-outline': Bell,
  'help-circle-outline': HelpCircle, 'wifi-off': WifiOff,
  'white-balance-sunny': Sun, 'moon-waning-crescent': Moon,
  translate: Languages, globe: Globe, logout: LogOut, 'delete-outline': Trash2,
  plus: Plus, refresh: RefreshCw, cancel: CircleSlash, 'cloud-clock-outline': Clock, 'google-play': Store, repeat: Repeat2, check: Check, close: X, menu: Menu, 'information-outline': Info,
} as const;
export type AppIconName = keyof typeof icons;
export function AppIcon({ name, size = 24, color = '#75665A' }: {
  name: string; size?: number; color?: string;
}) {
  const Component = icons[name as AppIconName] || HelpCircle;
  return <Component size={size} color={color} strokeWidth={1.8} accessible={false} />;
}
