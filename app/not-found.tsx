import type { Metadata } from "next";
import Link from "next/link";
import { PageBackdrop } from "@/components/Backdrop";
import { Footer, Header, IndependenceStrip } from "@/components/Header";
import { getDict } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";

/** Through metadata: a <title> in the body comes after the layout's "Ask Algeria" in <head>, so the tab ignored it. */
export async function generateMetadata(): Promise<Metadata> {
  const dict = getDict(await getLocale());
  return { title: { absolute: `${dict.notFound.title} · ${dict.brand.name}` } };
}

/** 404 with the same independence strip, header and footer as every other page. */
export default async function NotFound() {
  const locale = await getLocale();
  const dict = getDict(locale);
  const n = dict.notFound;
  return (
    <>
      <PageBackdrop />
      <IndependenceStrip dict={dict} />
      <Header dict={dict} locale={locale} />
      <main id="main" className="mx-auto max-w-5xl px-4 pb-16 pt-14">
        <h1 className="display text-4xl font-bold sm:text-5xl">{n.title}</h1>
        <p className="mt-4 max-w-prose text-lg text-muted">{n.body}</p>
        <p className="mt-8 flex flex-wrap gap-4">
          <Link href="/" className="btn-primary">{dict.nav.ask}</Link>
          <Link href="/directory" className="btn-quiet">{dict.nav.directory}</Link>
        </p>
      </main>
      <Footer dict={dict} />
    </>
  );
}
