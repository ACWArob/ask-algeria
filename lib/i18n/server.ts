import { cookies, headers } from "next/headers";
import { COOKIE } from "@/lib/config";
import { LANG_HEADER } from "@/lib/lang-param";
import { isLocale, pickLocale, type Locale } from "./index";

/** Language fixed by ?lang= in the address (passed on by proxy.ts). */
export async function getUrlLang(): Promise<Locale | undefined> {
  const v = (await headers()).get(LANG_HEADER);
  return isLocale(v) ? v : undefined;
}

/** Locale from ?lang=, then cookie, then Accept-Language, then default. */
export async function getLocale(): Promise<Locale> {
  const h = await headers();
  return pickLocale({ url: h.get(LANG_HEADER), cookie: (await cookies()).get(COOKIE.lang)?.value, acceptLanguage: h.get("accept-language") });
}
