import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { getSaraiV2Fonts, SARAI_V2_FONTS, type SaraiV2Fonts } from "@sarai/shared";
import {
  parseStoredLang,
  translateStaffKey,
  type AppLang,
  type StaffI18nKey,
} from "./i18n-dict";

const STORAGE_KEY = "sarai_app_lang_v1";

interface I18nContextValue {
  lang: AppLang;
  fonts: SaraiV2Fonts;
  setLang: (next: AppLang) => void;
  toggleLang: () => void;
  t: (key: StaffI18nKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: "en",
  fonts: SARAI_V2_FONTS,
  setLang: () => {},
  toggleLang: () => {},
  t: (key, vars) => translateStaffKey("en", key, vars),
});

async function readStoredLang(): Promise<AppLang> {
  try {
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && window.localStorage) {
        return parseStoredLang(window.localStorage.getItem(STORAGE_KEY));
      }
      return "en";
    }
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    return parseStoredLang(raw);
  } catch {
    return "en";
  }
}

async function persistLang(lang: AppLang): Promise<void> {
  try {
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY, lang);
      }
      return;
    }
    await SecureStore.setItemAsync(STORAGE_KEY, lang);
  } catch {
    // Ignore storage write errors on restricted contexts.
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLang>("en");

  useEffect(() => {
    let active = true;
    void readStoredLang().then((stored) => {
      if (active) setLangState(stored);
    });
    return () => {
      active = false;
    };
  }, []);

  const setLang = useCallback((next: AppLang) => {
    setLangState(next);
    void persistLang(next);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next: AppLang = prev === "en" ? "hi" : "en";
      void persistLang(next);
      return next;
    });
  }, []);

  const t = useCallback(
    (key: StaffI18nKey, vars?: Record<string, string | number>) =>
      translateStaffKey(lang, key, vars),
    [lang],
  );

  const fonts = useMemo(() => getSaraiV2Fonts(lang), [lang]);

  const value = useMemo(
    () => ({ lang, fonts, setLang, toggleLang, t }),
    [lang, fonts, setLang, toggleLang, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export type { AppLang, StaffI18nKey };
