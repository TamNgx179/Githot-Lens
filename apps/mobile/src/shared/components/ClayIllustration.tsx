import { Image } from 'react-native';

const illustrations = {
  assistant: require('../../../assets/chat/clay-robot.png'),
  documents: require('../../../assets/documents/clay-folder.png'),
  calendar: require('../../../assets/illustrations/clay-calendar.png'),
  notifications: require('../../../assets/illustrations/clay-bell.png'),
  privacy: require('../../../assets/illustrations/clay-privacy.png'),
};

/** Decorative artwork stays outside the reading order and never loads over the network. */
export function ClayIllustration({ kind, size = 120 }: { kind: keyof typeof illustrations; size?: number }) {
  return <Image source={illustrations[kind]} accessible={false} importantForAccessibility="no"
    resizeMode="contain" style={{ width: size, height: size, flexShrink: 0 }} />;
}
