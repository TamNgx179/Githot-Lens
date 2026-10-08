import LottieView from 'lottie-react-native';
export function LottieStartup({ onDone }: { onDone: () => void }) {
  return <LottieView source={require('../../../../assets/auth/startup.json')} autoPlay loop={false}
    style={{ width: 240, height: 240 }} resizeMode="contain"
    onAnimationFinish={cancelled => { if (!cancelled) onDone(); }} onAnimationFailure={onDone}/>;
}
