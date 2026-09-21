// Resolves the desktop's language once per render tree.
//
// The `language` plugin setting wins; `auto` (the default) follows the
// browser. Settings load asynchronously, so `useSettings().values` is
// undefined on the first pass — that reads as `auto`, which is the same
// answer for everyone who has not changed the setting.
import { useMemo } from "react";
import { useSettings } from "@get-bb/plugin-sdk/app";
import { resolveLocale, strings, type Locale, type Strings } from "@/lib/desktop/i18n";

export const LANGUAGE_SETTING = "language";

/** The browser's language, or undefined where there is no browser. */
export function browserLanguage(): string | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.language;
}

export function useLocale(): Locale {
  const settings = useSettings();
  const setting = settings.values?.[LANGUAGE_SETTING];
  return useMemo(
    () => resolveLocale(typeof setting === "string" ? setting : undefined, browserLanguage()),
    [setting],
  );
}

export function useStrings(): Strings {
  return strings(useLocale());
}
