'use client';
import { createContext, useContext, useState } from 'react';
import { type Locale } from '../locales';
const LocaleContext = createContext<{ locale: Locale; setLocale: (value: Locale) => void }>({ locale: 'en', setLocale: () => {} });
export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocale] = useState<Locale>('en');
  return <LocaleContext.Provider value={{ locale, setLocale }}>{children}</LocaleContext.Provider>;
}
export function useLocale() { return useContext(LocaleContext); }
