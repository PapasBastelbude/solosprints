import { useEffect, useState } from 'react';

export interface OrientationState {
  isLandscape: boolean;
  viewportWidth: number;
}

function readState(): OrientationState {
  if (typeof window === 'undefined') {
    return { isLandscape: false, viewportWidth: 390 };
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  return {
    isLandscape: w >= 640 && w > h * 0.95 ? true : w >= 768,
    viewportWidth: w,
  };
}

export function useOrientation(): OrientationState {
  const [state, setState] = useState<OrientationState>(readState);

  useEffect(() => {
    const update = () => setState(readState());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return state;
}
