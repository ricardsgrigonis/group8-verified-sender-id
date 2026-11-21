/**
 * Interface language. Latvian is the default; English is optional.
 * The choice is a display preference, so it is remembered in localStorage
 * (unlike credentials, which stay in tab memory only).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { setLocale } from "../format.ts";
import { en } from "./en.ts";
import { lv, type Dictionary } from "./lv.ts";

export type Language = "lv" | "en";
export const LANGUAGES: readonly Language[] = ["lv", "en"];

const DICTIONARIES: Record<Language, Dictionary> = { lv, en };
const LOCALES: Record<Language, string> = { lv: "lv-LV", en: "en-GB" };
const STORAGE_KEY = "trusted-sender-names.language";

function storedLanguage(): Language {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === "lv" || value === "en") return value;
  } catch {
    // Storage can be unavailable (private mode, blocked site data).
  }
  return "lv";
}

type LanguageContextValue = { language: Language; setLanguage: (language: Language) => void; t: Dictionary };
const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(storedLanguage);
  // Dates and times format with the active language before children render.
  setLocale(LOCALES[language]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The choice still applies for this page view.
    }
  }, []);

  const value = useMemo(() => ({ language, setLanguage, t: DICTIONARIES[language] }), [language, setLanguage]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage outside LanguageProvider");
  return context;
}

/** The active dictionary. Components call this instead of importing a language. */
export function useT(): Dictionary {
  return useLanguage().t;
}
