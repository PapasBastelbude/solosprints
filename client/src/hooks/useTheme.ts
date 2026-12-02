import { useEffect } from 'react';
import type { ThemePreference } from '@solo-sprints/shared';

export function useTheme(preference: ThemePreference): void {
  useEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');

    const apply = () => {
      const dark =
        preference === 'dark' || (preference === 'system' && mq.matches);
      root.classList.toggle('dark', dark);
    };

    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [preference]);
}
