import React, { createContext, useContext } from 'react';
import type { Language } from '@solo-sprints/shared';
import { de } from './de.js';
import { en } from './en.js';

export type Translations = typeof de;

interface I18nContextValue {
  lang: Language;
  t: Translations;
}

const I18nContext = createContext<I18nContextValue>({ lang: 'de', t: de });

export function I18nProvider({
  lang,
  children,
}: {
  lang: Language;
  children: React.ReactNode;
}) {
  const t = (lang === 'en' ? en : de) as unknown as Translations;
  return <I18nContext.Provider value={{ lang, t }}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
