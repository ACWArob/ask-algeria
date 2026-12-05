# Search: how it works and Search Console

Nothing here is indexed while the site is private. Public launch is `PUBLIC_SITE=1` set **before** the build.

## Language addresses
- The bare address (`/about`) follows the visitor's saved language or browser (French for crawlers). hreflang `x-default`.
- `/about?lang=en|fr|ar` are fixed versions, each its own canonical. `?lang=dz` works but points search at the bare page.
- Titles and descriptions: `seo` in `lib/i18n/*.json`; guides use their own title and lead. Code: `lib/seo.ts`.
- Structured data: `WebSite` on the home page, breadcrumbs on guides and consulate pages. Never mark the site as a government body.

## Search Console, at launch
1. Set `PUBLIC_SITE=1` and redeploy.
2. In Search Console add a **Domain** property for `algeriagov.online` (DNS TXT record), or a URL-prefix property
   for `https://www.algeriagov.online/` with the HTML tag method: put the token in `GOOGLE_SITE_VERIFICATION`.
3. Submit `https://www.algeriagov.online/sitemap.xml`.
4. Check Vercel's firewall: the security checkpoint (HTTP 429 `x-vercel-mitigated: challenge`) must let search
   engines and link-preview bots through. Then use URL Inspection → Test live URL on `/` and one guide.
5. If the Netlify fallback is ever used publicly, remove the `X-Robots-Tag` header in `netlify.toml` first.
