import { notFound } from "next/navigation";
import { adminEnabled } from "@/lib/admin";
import { getDict } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function AdminSignIn() {
  if (!adminEnabled()) notFound();
  const copy = getDict(await getLocale()).admin;
  return (
    <section className="mx-auto max-w-sm px-4 pt-16">
      <h1 className="display text-2xl font-bold">{copy.title}</h1>
      <form action="/api/admin/login" method="post" className="mt-6 space-y-4">
        <label htmlFor="token" className="block font-semibold">{copy.token}</label>
        <input id="token" name="token" type="password" required autoComplete="off" className="field" />
        <button type="submit" className="btn-primary w-full">{copy.signIn}</button>
      </form>
    </section>
  );
}
