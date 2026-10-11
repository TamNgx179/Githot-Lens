import { useEffect, useRef } from 'react';
import lottie from 'lottie-web';
// Same bundled vector JSON; web preview needs no CDN or WASM.
export function LottieStartup({ onDone }: { onDone: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!container.current) return;
    try {
      const animation = lottie.loadAnimation({ container: container.current, renderer: 'svg', loop: false, autoplay: true,
        animationData: JSON.parse(JSON.stringify(require('../../../../assets/auth/startup.json'))) });
      animation.addEventListener('complete', onDone);
      animation.addEventListener('data_failed', onDone);
      return () => animation.destroy();
    } catch { onDone(); }
  }, [onDone]);
  return <div ref={container} aria-hidden="true" style={{ width: '100%', height: '100%' }}/>;
}
