import { useEffect } from 'react';
import type { TextScale } from '@solo-sprints/shared';

export function useTextScale(scale: TextScale): void {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('scale-large', 'scale-xl');
    if (scale === 'large') root.classList.add('scale-large');
    if (scale === 'xl') root.classList.add('scale-xl');
  }, [scale]);
}
