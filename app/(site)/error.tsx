"use client";

import { useSyncExternalStore } from "react";
import { CHAT_KEY } from "@/lib/ask-session";

// Written here, not taken from the dictionaries: this has to show even when loading something else is what failed.
const TEXT = {
  en: { title: "Something went wrong", body: "This page ran into a problem. Start again, or try in a moment.", again: "Start again" },
  fr: { title: "Un problème est survenu", body: "Cette page a rencontré un problème. Recommencez, ou réessayez dans un instant.", again: "Recommencer" },
  ar: { title: "حدث خطأ ما", body: "واجهت هذه الصفحة مشكلة. ابدأ من جديد، أو حاول بعد قليل.", again: "ابدأ من جديد" },
  dz: { title: "صرات مشكلة", body: "صرات مشكلة في هاد الصفحة. عاود من الأول، ولا جرّب من بعد شوية.", again: "عاود من الأول" },
};

const noSubscribe = () => () => {};
const pageLang = () => {
  const lang = document.documentElement.lang;
  return lang === "arq" ? "dz" : lang === "en" || lang === "ar" ? lang : "fr";
};

/** Shown instead of a page that crashed (bad saved chat, a script from before a new deploy): never a blank screen. */
export default function SiteError() {
  const t = TEXT[useSyncExternalStore(noSubscribe, pageLang, () => "fr" as const)];
  return (
    <div className="pb-16 pt-14">
      <h1 className="display text-4xl font-bold sm:text-5xl">{t.title}</h1>
      <p className="mt-4 max-w-prose text-lg text-muted">{t.body}</p>
      <button
        type="button"
        className="btn-primary mt-8"
        onClick={() => {
          // A saved conversation that can't be drawn would crash the page again: drop it.
          try {
            sessionStorage.removeItem(CHAT_KEY);
          } catch {
            /* storage blocked */
          }
          window.location.reload();
        }}
      >
        {t.again}
      </button>
    </div>
  );
}
