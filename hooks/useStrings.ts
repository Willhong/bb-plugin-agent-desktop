// Resolves the desktop's language once per render tree.
//
// The `language` plugin setting wins; `auto` (the default) follows the
// browser. Settings load asynchronously, so `useSettings().values` is
// undefined on the first pass — that reads as `auto`, which is the same
// answer for everyone who has not changed the setting.
import { useEffect, useMemo } from "react";
import { useSettings } from "@get-bb/plugin-sdk/app";
import { resolveLocale, strings, type Locale, type Strings } from "@/lib/desktop/i18n";

export const LANGUAGE_SETTING = "language";
/** Last resolved locale, for the strings that must be known synchronously. */
const LOCALE_CACHE_KEY = "agent-desktop:locale";

/** The browser's language, or undefined where there is no browser. */
export function browserLanguage(): string | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.language;
}

/**
 * The locale without waiting for anything, for slot and command titles that
 * are registered before the plugin's settings can load. It reads what the
 * last mounted desktop resolved, so it follows the setting rather than only
 * the browser — one load behind it, since the titles are registered first.
 */
export function cachedLocale(): Locale {
  try {
    const stored = window.localStorage.getItem(LOCALE_CACHE_KEY);
    if (stored === "en" || stored === "ko") return stored;
  } catch {
    // Remembering is a convenience; private mode may forbid it.
  }
  return resolveLocale(undefined, browserLanguage());
}

export function useLocale(): Locale {
  const settings = useSettings();
  const setting = settings.values?.[LANGUAGE_SETTING];
  const locale = useMemo(
    () => resolveLocale(typeof setting === "string" ? setting : undefined, browserLanguage()),
    [setting],
  );
  useEffect(() => {
    // Only meaningful once the settings have actually loaded; before that this
    // writes the same answer `cachedLocale` would have given anyway.
    if (settings.isLoading) return;
    try {
      window.localStorage.setItem(LOCALE_CACHE_KEY, locale);
    } catch {
      // See cachedLocale.
    }
  }, [locale, settings.isLoading]);
  return locale;
}

export function useStrings(): Strings {
  return strings(useLocale());
}
