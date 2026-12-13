import { bodyError, readJson } from "@/lib/body";
import { NextResponse } from "next/server";
import { LIMITS, isMock } from "@/lib/config";
import { isLocale, type Locale } from "@/lib/i18n";
import { redact } from "@/lib/redact";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { searchChunks } from "@/lib/search";
import { SOURCES } from "@/lib/sources";
import { answerSystemPrompt, answerUserPrompt, type PromptExample, type PromptSource, PROMPT_VERSION } from "@/lib/prompts";
import { exampleText, faqEnabled, knownAnswer, matchFaq } from "@/lib/faq";
import { chooseAnswerLang, detectLanguage, glossaryQueries, questionTopics } from "@/lib/detect";
import { anthropic, expandQuery, type Expansion } from "@/lib/llm";
import { MODELS } from "@/lib/config";
import { mockAnswer, streamText } from "@/lib/mock";
import type { AskMeta } from "@/lib/types";
import { freshness } from "@/lib/freshness";
import { checkedDate, verificationNotes } from "@/lib/verification";
import { corpusById } from "@/lib/corpus";
import { detectPost, detectMultiPostCountry, LOCATION_FIRST, postFromGeo, readGeo, residenceText, type PostHint } from "@/lib/posts";
import { askCity, askCountry, OTHER_PLACE, type Clarify } from "@/lib/clarify";
import { makeScrubber } from "@/lib/scrub";
import { parseWhere, resolveWhere, whereCountry } from "@/lib/where";
import sourcesJson from "@/data/sources.json";
import { followUps, placeReplySubject, previousSearchSubject } from "@/lib/followups";
import { legacySpellingAlternatives } from "@/lib/cache-question.mjs";
import { answerCacheKey, answerStore, corpusVersion, isCacheable, legacyReportQuestion, normalizeQuestion } from "@/lib/answer-cache";
import { answerMember, disputedMembers, faqMember, issueRef } from "@/lib/reports";
import { aiBlockKind, noteAiError, noteAiOk } from "@/lib/health";
import { count, METRICS, type Metric } from "@/lib/metrics";
import { adminFromRequest } from "@/lib/admin";
import { isBotRequest } from "@/lib/botid";
import { allowAi, budgetShare, registerPrice, reserveAiCall, textTokenBound, unbilledRejection, type Block, type Usage } from "@/lib/spend";
import { localExpansion, localExpansionDecision } from "@/lib/expand-local";
import { refusalText, topicGate } from "@/lib/topic-gate";
import { hostOf, isMissionHost, mentionsMission, missionPostFromText, nationalityCountry, missionHosts, isMissionContactQuestion, locationDependent, matchMissions, missionExcerpt, officeCountry, otherMissionHosts } from "@/lib/missions";
import { isOfficialUrl } from "@/lib/official-hosts";
import { coversOwnWords, coversTopic } from "@/lib/quick-answer";
import { recordsByLink } from "@/lib/dead-links";
import { instantSearch } from "@/lib/instant";
import { checkAnswer, wrongScript } from "@/lib/answer-check";
import { callPrimary, overflowAt, primaryCoolingDown, primaryFor, PrimaryError } from "@/lib/primary";
import { coolingNow, fallbackOnBusy, overCapacity, perMinute, quotaLimits } from "@/lib/surge";
import { visitorSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel allows long functions; the answer deadline below decides how long we actually wait.
export const maxDuration = 60;

/**
 * Response: text/plain stream. The first line is a JSON object (AskMeta) followed by "\n";
 * everything after is the Markdown answer as it is generated.
 */
class WrongLanguage extends Error {}

/** Shown instead of a written answer when the spending guard says no (the free results stay on screen). */
const PAUSED: Record<Block, Record<Locale, string>> = {
  disabled: {
    en: "Written answers are switched off for now. The results from official pages above, the guides and the embassy list still work.",
    fr: "Les réponses rédigées sont désactivées pour le moment. Les résultats des pages officielles ci-dessus, les guides et la liste des ambassades restent disponibles.",
    ar: "الإجابات المكتوبة متوقفة حاليًا. ما زالت نتائج الصفحات الرسمية أعلاه والأدلة وقائمة السفارات متاحة.",
    dz: "الأجوبة المكتوبة راهي متوقفة دروك. النتايج تاع الصفحات الرسمية لفوق، الأدلة وليستة السفارات راهم يخدمو.",
  },
  budget: {
    en: "Written answers are paused until tomorrow because of high demand. The results from official pages above, the guides and the embassy list still work.",
    fr: "Les réponses rédigées sont suspendues jusqu'à demain en raison d'une forte demande. Les résultats des pages officielles ci-dessus, les guides et la liste des ambassades restent disponibles.",
    ar: "الإجابات المكتوبة متوقفة حتى الغد بسبب كثرة الطلب. ما زالت نتائج الصفحات الرسمية أعلاه والأدلة وقائمة السفارات متاحة.",
    dz: "الأجوبة المكتوبة حبسناها حتى لغدوة على خاطر كاين بزاف الطلب. النتايج تاع الصفحات الرسمية لفوق، الأدلة وليستة السفارات راهم يخدمو.",
  },
  quota: {
    en: "You've reached the limit of written answers for now. You can ask again {when}. The free search results from official pages, the guides and the embassy list still work.",
    fr: "Vous avez atteint la limite de réponses rédigées pour le moment. Vous pourrez réessayer {when}. La recherche gratuite dans les pages officielles, les guides et la liste des ambassades restent disponibles.",
    ar: "بلغت حد الإجابات المكتوبة حاليًا. يمكنك المحاولة من جديد {when}. ما زالت نتائج البحث المجاني في الصفحات الرسمية والأدلة وقائمة السفارات متاحة.",
    dz: "وصلت للحد تاع الأجوبة المكتوبة دروك. تقدر تعاود {when}. النتايج تاع البحث المجاني في الصفحات الرسمية، الأدلة وليستة السفارات راهم يخدمو.",
  },
};

/** The provider account is out of credit (or a billing error): free search stays, written answers pause. No billing detail is shown. */
const CREDIT: Record<Locale, string> = {
  en: "Written answers are paused for now because the AI service has reached its usage limit. The results from official pages above, the guides and the embassy list still work.",
  fr: "Les réponses rédigées sont suspendues pour le moment : le service d'IA a atteint sa limite d'utilisation. Les résultats des pages officielles ci-dessus, les guides et la liste des ambassades restent disponibles.",
  ar: "الإجابات المكتوبة متوقفة مؤقتًا لأن خدمة الذكاء الاصطناعي بلغت حد الاستخدام. ما زالت نتائج الصفحات الرسمية أعلاه والأدلة وقائمة السفارات متاحة.",
  dz: "الأجوبة المكتوبة راهي متوقفة مؤقتا على خاطر خدمة الذكاء الاصطناعي وصلت للحد تاع الاستعمال. النتايج تاع الصفحات الرسمية لفوق، الأدلة وليستة السفارات راهم يخدمو.",
};

/** The per-IP limit notice with the time left until it resets ("in 20 minutes", "dans 5 heures"). */
function quotaNotice(lang: Locale, retryAfterMs: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / 60_000));
  const format = new Intl.RelativeTimeFormat(lang === "ar" || lang === "dz" ? "ar-DZ" : lang, { numeric: "always" });
  const when = minutes <= 60 ? format.format(minutes, "minute") : format.format(Math.ceil(minutes / 60), "hour");
  return PAUSED.quota[lang].replace("{when}", when);
}

/** Free answers only for a moment: the provider is limiting us, or this minute's written answers are used (lib/surge.ts). */
const BUSY: Record<Locale, string> = {
  en: "Written answers are very busy right now, so for the moment you get the free answers only: the results from official pages above, the guides and the embassy list. Try a written answer again in a minute.",
  fr: "Les réponses rédigées sont très demandées en ce moment : pour l'instant, seules les réponses gratuites sont disponibles (les résultats des pages officielles ci-dessus, les guides et la liste des ambassades). Réessayez une réponse rédigée dans une minute.",
  ar: "الطلب على الإجابات المكتوبة كبير جدًا الآن، لذلك تتوفر حاليًا الإجابات المجانية فقط: نتائج الصفحات الرسمية أعلاه والأدلة وقائمة السفارات. حاول طلب إجابة مكتوبة من جديد بعد دقيقة.",
  dz: "كاين بزاف الناس على الأجوبة المكتوبة دروك، على هذا كاين غير الأجوبة المجانية: النتايج تاع الصفحات الرسمية لفوق، الأدلة وليستة السفارات. عاود جرب الجواب المكتوب من بعد دقيقة.",
};

/** Shown to an automated client, or a browser BotID couldn't confirm (lib/botid.ts). */
const UNVERIFIED: Record<Locale, string> = {
  en: "We couldn't confirm that this came from a normal browser, so there is no written answer. Reload the page and try again. The free search results from official pages, the guides and the embassy list still work.",
  fr: "Nous n'avons pas pu confirmer que la demande vient d'un navigateur normal : pas de réponse rédigée. Rechargez la page et réessayez. La recherche gratuite dans les pages officielles, les guides et la liste des ambassades restent disponibles.",
  ar: "لم نتمكن من التأكد أن الطلب صادر عن المتصفح بشكل عادي، لذلك لا توجد إجابة مكتوبة. أعد تحميل الصفحة وحاول من جديد. ما زالت نتائج البحث المجاني في الصفحات الرسمية والأدلة وقائمة السفارات متاحة.",
  dz: "ما قدرناش نتأكدو بلي الطلب جا من المتصفح بطريقة عادية، على هذا ما كانش جواب مكتوب. عاود حل الصفحة وجرب. النتايج تاع البحث المجاني في الصفحات الرسمية، الأدلة وليستة السفارات راهم يخدمو.",
};

/** Wilaya (province) portals: local procedures inside Algeria. */
const WILAYA_PORTALS = (sourcesJson as { domain: string; category?: string }[])
  .filter((x) => x.category === "wilayas")
  .map((x) => x.domain.replace(/^www\./, "").toLowerCase());

/** Portals only for Algerians abroad (e.g. the Ministry online 12S portal): exclude for in-Algeria users. */
const ABROAD_PORTALS = (sourcesJson as { domain: string; abroad_only?: boolean }[])
  .filter((x) => x.abroad_only)
  .map((x) => x.domain.replace(/^www\./, "").toLowerCase());

/** The city is written in the text as a word ("Washington", "washington, dc"). */
function cityNamed(text: string, city: string): boolean {
  const c = city.split(",")[0].trim().toLowerCase();
  return c.length > 2 && new RegExp(`(?<![\\p{L}])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "iu").test(text);
}


const LANG_RETRY: Record<Locale, string> = {
  en: "IMPORTANT: write the whole answer in English.",
  fr: "IMPORTANT : rédigez toute la réponse en français.",
  ar: "مهم جدًا: اكتب الإجابة كاملة باللغة العربية الفصحى، حتى لو كانت المصادر بالفرنسية أو الإنجليزية.",
  dz: "مهم بزاف: اكتب الجواب كامل بالدارجة الجزائرية بالحروف العربية، حتى لو المصادر بالفرنسية ولا بالإنجليزية.",
};

export async function POST(req: Request) {
  const rl = rateLimit(`ask:${clientIp(req.headers)}`, perMinute("ask"));
  if (!rl.ok) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });
  }

  let body: { question?: unknown; lang?: unknown; context?: unknown; prevAnswer?: unknown; buffer?: unknown; where?: unknown; keepLang?: unknown };
  try {
    body = await readJson(req, 64_000);
  } catch (e) {
    const { error, status } = bodyError(e);
    return NextResponse.json({ error }, { status });
  }
  const rawQ = typeof body.question === "string" ? body.question.trim() : "";
  if (!rawQ) return NextResponse.json({ error: "empty" }, { status: 400 });
  if (rawQ.length > LIMITS.questionMaxChars) return NextResponse.json({ error: "too_long" }, { status: 413 });
  const selected: Locale = isLocale(body.lang) ? body.lang : "fr";

  // Defence in depth: the browser already redacts, but never trust the client.
  const { text: question, removed } = redact(rawQ);
  // Optional previous question in the same conversation, so short follow-ups ("and for minors?") can be searched.
  const context = typeof body.context === "string" ? redact(body.context.trim().slice(0, 500)).text : "";
  // Start of the bot's previous answer (no sources/links needed), so follow-ups don't contradict it.
  const prevAnswer =
    typeof body.prevAnswer === "string" ? redact(body.prevAnswer.replace(/\u0000(?:ERROR|PAUSED)/g, "").trim().slice(0, 700)).text : "";

  const started = Date.now();
  // Visitor-session cookie (lib/session.ts): per-session limits share one carrier address fairly (CGNAT).
  const session = visitorSession(req);
  const q = quotaLimits("ask");
  const sessionLimits = q.hourlyPerSession > 0 || q.dailyPerSession > 0;
  const headers: Record<string, string> = {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...(session.setCookie && sessionLimits ? { "Set-Cookie": session.setCookie } : {}),
  };
  // One line per request, to measure cost: cache hit/miss/skip, how the query was expanded, model calls made.
  const logAsk = (cache: "hit" | "miss" | "skip", expand: "llm" | "local" | "none", calls: number, extra: Record<string, unknown> = {}) => {
    console.log(`[ask] ${JSON.stringify({ cache, expand, calls, ms: Date.now() - started, ...extra })}`);
    // Daily usage counts for the metrics check (lib/metrics.ts): counts only, nothing about the question.
    count("ask");
    const blocked = typeof extra.blocked === "string" ? (`ask_blocked_${extra.blocked}` as Metric) : null;
    if (cache === "hit") count("ask_cached");
    else if (extra.left) return; // the visitor closed the page mid-answer: neither an answer nor a failure
    else if (blocked && (METRICS as readonly string[]).includes(blocked)) count(blocked);
    else if (extra.ok === false) count("ask_failed");
    else if (calls > 0 || extra.mock) count("ask_answered");
  };
  // Scope gate (lib/topic-gate.ts): only Algerian government services and procedures. Anything else (code, homework,
  // jailbreaks, other countries' services…) is refused here, before the cache, the spending guard and every model call.
  // Not counted as an "ask" and never charged to the visitor's per-IP limits.
  const scope = topicGate(question, context, prevAnswer);
  if (!scope.ok) {
    count("ask_blocked_offtopic");
    console.log(`[ask] ${JSON.stringify({ blocked: "offtopic", why: scope.why, mixed: scope.mixed, calls: 0, ms: Date.now() - started })}`);
    const refusalLang = chooseAnswerLang(selected, detectLanguage(question), question, body.keepLang === true);
    const meta: AskMeta = { type: "meta", answerLang: refusalLang, detectedLang: detectLanguage(question), sources: [], redactedServer: removed, refused: true };
    return new Response(`${JSON.stringify(meta)}\n${refusalText(refusalLang, scope.mixed, scope.why)}`, { headers });
  }
  // A mission named in the question ("the consulate in Beijing") is the office they mean, even if that city
  // isn't in the place tables; it also beats the connection's location.
  // For any topic (a fee question names "the embassy in Washington" too), but only when the mission's city is written
  // in the question: a country alone ("consulate in France") doesn't say which office.
  // A trip destination or a relative's town isn't where they live (kept when they ask about a consulate there).
  const here = mentionsMission(question) ? question : residenceText(question);
  const missionGuess = !detectPost(question) && mentionsMission(question) ? matchMissions(question, [], 1)[0] : undefined;
  const namedMission =
    missionGuess && (isMissionContactQuestion(question) || cityNamed(question, missionGuess.city)) ? missionGuess : undefined;
  const missionPost: PostHint | null = namedMission
    ? { place: namedMission.city, post: namedMission.name_en, site: namedMission.website || undefined, domains: missionHosts(namedMission) }
    : null;
  // Saved "where do you live?" (in Algeria → wilaya, abroad → country/city): beats the context and the connection.
  // A country named in the question ("passport for France") still beats the saved place.
  // Naming their own country ("fi fransa") keeps the saved city; naming another country replaces it.
  const savedWhere = parseWhere(body.where);
  const askedCountryNow = detectMultiPostCountry(here);
  const where = askedCountryNow && askedCountryNow !== whereCountry(savedWhere) ? null : savedWhere;
  const statedPost = detectPost(here) ?? missionPost ?? missionPostFromText(here) ?? detectPost(context, true) ?? resolveWhere(where) ?? detectPost(context);
  // Fall back to the approximate location of the connection (e.g. Netlify geo), but say so in the answer.
  // Never when they named a country ("France"): then we ask which city instead of using where the connection is.
  const namedCountry = detectMultiPostCountry(`${residenceText(context)} ${here}`) ?? whereCountry(where);
  const topics = questionTopics(`${context} ${question}`);
  // Only for procedures that depend on the office (a stolen SIM or a divorce question isn't "for Boulder, Colorado").
  const geoPost = statedPost || namedCountry || !locationDependent(topics, question) ? null : postFromGeo(readGeo(req.headers));
  const post = statedPost ?? geoPost;
  const multiPostCountry = post ? null : namedCountry;

  const keepLang = body.keepLang === true;
  // A tapped chip ("Espagne", "Lyon") has no language of its own: stay in the language of the question it answers.
  const placeSubject = placeReplySubject(question, context);
  const langText = placeSubject || question;
  const quickLang = chooseAnswerLang(selected, detectLanguage(langText), langText, keepLang);
  // Location-dependent procedure but we don't know where they are: ask first (no mixed answer from random consulates).
  // Ask at most once per question type: if an earlier turn was already location-dependent, we already asked;
  // when the person carries on without answering, answer in general terms instead of asking again.
  const countryNow = detectMultiPostCountry(here);
  const alreadyAsked = Boolean(context) && questionTopics(context).some((t) => LOCATION_FIRST.includes(t));
  const shouldAsk = countryNow ? !detectMultiPostCountry(context) : !alreadyAsked;
  // "Where is the consulate / what's its phone?" with no place named anywhere: ask instead of guessing an office.
  const contactNoPlace = isMissionContactQuestion(question) && matchMissions(question, [], 1, context).length === 0;
  if (!post && shouldAsk && (contactNoPlace || topics.some((t) => LOCATION_FIRST.includes(t))) && !OTHER_PLACE.test(question)) {
    const c: Clarify | null = multiPostCountry ? askCity(multiPostCountry, quickLang) : askCountry(quickLang);
    if (c) {
      logAsk("skip", "none", 0, { clarify: true });
      const meta: AskMeta = { type: "meta", answerLang: quickLang, detectedLang: detectLanguage(question), sources: [], chips: c.chips, redactedServer: removed };
      return new Response(`${JSON.stringify(meta)}\n${c.text}`, { headers });
    }
  }

  const mock = isMock();

  // Tester mode (lib/admin.ts): a valid admin cookie skips the per-IP limits and the browser check (the cache warm-up
  // script, scripts/warm-cache.mjs, is not a browser); the budget and the busy gate still apply.
  const admin = await adminFromRequest(req);

  // Bots get the free search only: checked before the cache, the saved answers and every model call.
  if (!admin && (await isBotRequest())) {
    logAsk("skip", "none", 0, { blocked: "bot" });
    const meta: AskMeta = { type: "meta", answerLang: quickLang, detectedLang: detectLanguage(question), sources: [], redactedServer: removed, paused: true };
    return new Response(`${JSON.stringify(meta)}\n${UNVERIFIED[quickLang]}`, { headers });
  }

  // Answer cache (lib/answer-cache.ts): first questions only; a follow-up depends on the conversation so far.
  const cache = !context && !prevAnswer ? answerStore() : null;
  const office = post
    ? `${post.inAlgeria ? "dz" : "abroad"}:${post.post}:${post.place}${geoPost ? ":geo" : ""}`
    : multiPostCountry
      ? `country:${multiPostCountry}`
      : "none";
  const cacheKey = cache ? answerCacheKey({ question, lang: quickLang, office, version: `${corpusVersion()}:${PROMPT_VERSION}${faqEnabled() ? ":faq" : ""}${mock ? ":mock" : ""}` }) : "";
  // Reported answers (lib/reports.ts): until every report on one is fixed or rejected, its cached answer and its FAQ
  // entry are neither served nor stored, so the same answer isn't given again while it is being checked.
  const normalized = cache ? normalizeQuestion(question) : null;
  const member = normalized === null ? null : answerMember(JSON.stringify([quickLang, office, normalized]));
  const disputed = await disputedMembers().catch(() => new Set<string>());
  const legacyAliases = normalized !== null && [...disputed].some((key) => key.startsWith("q:"))
    ? legacySpellingAlternatives(normalized)
    : [];
  const isDisputed = (member !== null && disputed.has(member)) || legacyAliases === null
    || (legacyAliases.length > 0 && [question, ...legacyAliases].some((alias) =>
      disputed.has(answerMember(JSON.stringify([quickLang, office, legacyReportQuestion(alias)])))));
  const refFor = (m: string | null) => (m ? issueRef(m) : undefined);
  const place = post?.place ?? multiPostCountry ?? undefined;
  if (cache && !isDisputed) {
    const hit = await cache.get(cacheKey).catch(() => null);
    // A stale entry may predate source validation. Rebuild it so inline citation numbers stay aligned.
    if (hit && Array.isArray(hit.meta.sources) && hit.meta.sources.every((source) => isOfficialUrl(source?.url))) {
      logAsk("hit", "none", 0);
      const meta: AskMeta = { ...hit.meta, redactedServer: removed, ref: refFor(member), place };
      return new Response(`${JSON.stringify(meta)}\n${hit.text}`, { headers });
    }
  }

  // Asked before (data/faq.json): nearly the same question for the same office gets Claude's checked answer, free.
  const faqExclude = new Set((req.headers.get("x-faq-exclude") ?? "").split(",").filter(Boolean));
  for (const m of disputed) if (m.startsWith("faq:")) faqExclude.add(m.slice(4));
  const known = faqEnabled() && !context && !prevAnswer ? knownAnswer(question, { lang: quickLang, place: post?.place ?? null, exclude: faqExclude }) : null;
  if (known) {
    const sources = known.sources.filter((s) => isOfficialUrl(s.url)).map((s) => ({ n: s.n, title: s.title, url: s.url, domain: hostOf(s.url) }));
    logAsk("hit", "none", 0, { faq: known.id });
    const meta: AskMeta = { type: "meta", answerLang: quickLang, detectedLang: detectLanguage(question), sources, redactedServer: removed, followups: followUps(topics, question, quickLang), ref: refFor(faqMember(known.id)), place: known.office ?? undefined };
    return new Response(`${JSON.stringify(meta)}\n${known.answer}`, { headers });
  }

  // Spending guard (lib/spend.ts): kill switch, daily budget, per-IP limits. Cached answers above stay free.
  if (!mock) {
    // Out of API credit or a bad key a moment ago: no slow failing call, the free results stay on screen.
    const blockedBy = aiBlockKind();
    if (blockedBy) {
      logAsk("skip", "none", 0, { blocked: "ai_unavailable" });
      const meta: AskMeta = { type: "meta", answerLang: quickLang, detectedLang: detectLanguage(question), sources: [], redactedServer: removed, paused: true };
      return new Response(`${JSON.stringify(meta)}\n${blockedBy === "credit" ? CREDIT[quickLang] : PAUSED.disabled[quickLang]}`, { headers });
    }
    // Free answers only for a moment (lib/surge.ts): the provider is limiting us (checked before the per-visitor
    // count, so it uses nobody's allowance), or this minute's AI_MAX_PER_MIN is reached (counted after admission, so
    // refused requests can't use up everyone's capacity; that visitor's one request is counted).
    const busyReply = (retryAfterMs: number, why: string) => {
      logAsk("skip", "none", 0, { blocked: "busy", why });
      const meta: AskMeta = { type: "meta", answerLang: quickLang, detectedLang: detectLanguage(question), sources: [], redactedServer: removed, paused: true };
      return new Response(`${JSON.stringify(meta)}\n${BUSY[quickLang]}`, { headers: { ...headers, "Retry-After": String(Math.ceil(retryAfterMs / 1000)) } });
    };
    const cooling = await coolingNow();
    if (cooling.busy) return busyReply(cooling.retryAfterMs, cooling.reason);
    const allowed = await allowAi(clientIp(req.headers), "ask", process.env, Date.now(), admin, sessionLimits ? session.id : "");
    if (allowed.ok && admin) count("ask_admin");
    if (allowed.ok) {
      const full = await overCapacity();
      if (full.busy) return busyReply(full.retryAfterMs, full.reason);
    }
    if (!allowed.ok) {
      logAsk("skip", "none", 0, { blocked: allowed.reason });
      const meta: AskMeta = { type: "meta", answerLang: quickLang, detectedLang: detectLanguage(question), sources: [], redactedServer: removed, paused: true };
      const notice = allowed.reason === "quota" ? quotaNotice(quickLang, allowed.retryAfterMs ?? 0) : PAUSED[allowed.reason][quickLang];
      return new Response(`${JSON.stringify(meta)}\n${notice}`, { headers });
    }
  }

  // Skip the expansion model call for short questions the synonym list/glossary already understands (lib/expand-local.ts).
  const decision = localExpansionDecision(question, context);
  const expandMode: "llm" | "local" = decision.local ? "local" : "llm";
  const expansion: Expansion = decision.local
    ? localExpansion(question, decision)
    : mock
      ? {
          lang: detectLanguage(question),
          queries: [question, ...glossaryQueries(context ? `${context} ${question}` : question)],
          topic: "",
        }
      : await expandQuery(question, context);
  const expandCalls = expandMode === "llm" && !mock && !expansion.skipped ? 1 : 0;
  if (expansion.via === "primary") count("expand_primary");
  const answerLang = chooseAnswerLang(selected, placeSubject ? detectLanguage(placeSubject) : expansion.lang, langText, keepLang);

  // What this turn is really about: "Lyon" or "Which documents do I need?" are about the question before them.
  const subject = placeSubject || previousSearchSubject(question, context);
  const asked = !subject ? question : placeSubject ? `${subject} ${question}` : `${question} ${subject}`;
  const base = [...new Set([...(subject ? [asked] : []), ...expansion.queries, ...glossaryQueries(`${context} ${question}`)])];
  const queries = post && !post.inAlgeria ? [...base, ...base.slice(0, 3).map((q) => `${q} ${post.place}`)] : base;
  const abroad = post ? !post.inAlgeria : Boolean(multiPostCountry);
  const excludeDomains = [
    // Other countries' consulates, also when the person's own mission has no website (lib/missions otherMissionHosts).
    ...otherMissionHosts(post?.domains ?? null, Boolean(post?.inAlgeria), multiPostCountry ?? namedCountry ?? officeCountry(post) ?? (topics.includes("consular_visa") ? nationalityCountry(question) : null)),
    // Someone living abroad goes through a consulate: a wilaya's local procedure would mislead them.
    ...(abroad ? WILAYA_PORTALS : []),
    // In Algeria: only their own wilaya's portal; another wilaya's local procedure isn't theirs.
    ...(post?.inAlgeria ? WILAYA_PORTALS.filter((d) => d !== post.domains[0]?.replace(/^www\./, "")) : []),
    // Ministry portals whose service is only for Algerians abroad (e.g. demande12s.interieur.gov.dz): irrelevant for residents.
    ...(post?.inAlgeria ? ABROAD_PORTALS : []),
  ];
  const found = searchChunks(queries, LIMITS.topChunks, { boostDomains: post?.domains ?? [], topics, excludeDomains, excludeAbroadOnly: Boolean(post?.inAlgeria) });
  // Same off-topic filter as free search: a page that only uses the subject word in passing (the Startup label is a
  // "passeport") is not a source. Kept when it would leave nothing, so a follow-up still gets its pages.
  const corpusMap = corpusById();
  const onTopic = found.filter((h) => coversTopic(asked, h.title, corpusMap.get(h.docId)?.text ?? h.text));
  // A first question with no service in it ("best pizza in Lyon"): pages that only match the place are noise, not sources.
  const placeText = [post?.place, namedCountry, where && (where.in === "abroad" ? `${where.country} ${where.city ?? ""}` : where.wilaya)].filter(Boolean).join(" ");
  const ownWords = context ? onTopic : onTopic.filter((h) => coversOwnWords(asked, placeText, h.title, `${h.text} ${corpusMap.get(h.docId)?.text ?? ""}`));
  const topical = onTopic.length ? ownWords : found;
  // Their own office has pages here: another consulate's pages (same country) would only mix offices up.
  const ownHosts = new Set((post && !post.inAlgeria ? post.domains : []).map((d) => d.replace(/^www\./, "").toLowerCase()));
  const own = (h: { domain: string }) => ownHosts.has(h.domain.replace(/^www\./, "").toLowerCase());
  const hits = topical.some(own) ? topical.filter((h) => own(h) || !isMissionHost(h.domain)) : topical;

  // Group chunks by page so each page gets one citation number.
  const byDoc = new Map<string, PromptSource>();
  for (const h of hits) {
    let s = byDoc.get(h.docId);
    if (!s) {
      s = { n: byDoc.size + 1, docId: h.docId, title: h.title, url: h.url, domain: h.domain, excerpts: [] };
      byDoc.set(h.docId, s);
    }
    s.excerpts.push(h.text);
  }
  let promptSources = [...byDoc.values()];

  // "Where is / phone of / hours of the consulate": add the matching mission record(s) as citable sources, first.
  const missionHits =
    isMissionContactQuestion(question) && !post?.inAlgeria
      ? matchMissions(question, post?.domains ?? [], 2, context).filter((m) => m.source_url || m.website)
      : [];
  if (missionHits.length) {
    const missionSources: PromptSource[] = missionHits.map((m) => {
      const url = m.source_url || m.website;
      return { n: 0, docId: `mission:${m.id}`, title: `${m.name_en}: contact details`, url, domain: hostOf(url), excerpts: [missionExcerpt(m)], checked: m.checked || null };
    });
    promptSources = [...missionSources, ...promptSources.filter((p) => !missionSources.some((ms) => ms.url === p.url))]
      .slice(0, LIMITS.topChunks + missionSources.length)
      .map((p, i) => ({ ...p, n: i + 1 }));
  }

  // Checked answers to similar common questions (data/faq.json) and the pages they were written from, minus pages
  // this question's office rules exclude (another country's consulate, a wilaya portal for someone abroad).
  const faqHits = faqEnabled() && !context ? matchFaq(queries, { topics, place: post?.place ?? null, exclude: faqExclude }) : [];
  if (faqHits.length) {
    const norm = (u: string) => u.replace(/\/$/, "");
    const byUrl = recordsByLink();
    const excluded = new Set(excludeDomains.map((d) => d.replace(/^www\./, "").toLowerCase()));
    const cap = promptSources.length + 4;
    for (const e of faqHits) {
      for (const src of e.sources.slice(0, 3)) {
        const rec = byUrl.get(norm(src.url));
        if (!rec || promptSources.length >= cap || promptSources.some((p) => norm(p.url) === norm(rec.url))) continue;
        const dom = rec.domain.replace(/^www\./, "").toLowerCase();
        if (excluded.has(dom) || (ownHosts.size && isMissionHost(rec.domain) && !ownHosts.has(dom))) continue;
        promptSources.push({ n: promptSources.length + 1, docId: rec.id, title: rec.title, url: rec.url, domain: rec.domain, excerpts: [rec.text.slice(0, 1800)] });
      }
    }
  }

  // The pages behind the free quick answer shown above (fees, the in-Algeria or abroad list) always go to the model,
  // so a written answer can't miss or contradict them. Same office rules; they replace the weakest hits.
  {
    const norm = (u: string) => u.replace(/\/$/, "");
    const byUrl = recordsByLink();
    const excluded = new Set(excludeDomains.map((d) => d.replace(/^www\./, "").toLowerCase()));
    const pinned = new Map<string, PromptSource>();
    for (const src of instantSearch(asked, answerLang, req.headers, context, savedWhere).quick?.sources ?? []) {
      const rec = byUrl.get(norm(src.url));
      const dom = rec?.domain.replace(/^www\./, "").toLowerCase() ?? "";
      if (!rec || pinned.size >= 5 || excluded.has(dom) || (ownHosts.size && isMissionHost(dom) && !ownHosts.has(dom))) continue;
      pinned.set(norm(rec.url), { n: 0, docId: rec.id, title: rec.title, url: rec.url, domain: rec.domain, excerpts: [rec.text.slice(0, 5000)] });
    }
    const have = new Set(promptSources.map((p) => norm(p.url)));
    const missing = [...pinned].filter(([url]) => !have.has(url)).map(([, p]) => p);
    // No hit was about the subject (consular card, asked from Algeria): the unfiltered fallback is only noise then.
    let room = !onTopic.length && pinned.size ? 0 : LIMITS.topChunks - missing.length - promptSources.filter((p) => pinned.has(norm(p.url))).length;
    // The mission's contact record (added above) always stays, with its own text.
    const contact = (p: PromptSource) => Boolean(p.docId?.startsWith("mission:"));
    const kept = promptSources.filter((p) => contact(p) || pinned.has(norm(p.url)) || room-- > 0);
    promptSources = [...kept.map((p) => (contact(p) ? p : (pinned.get(norm(p.url)) ?? p))), ...missing].map((p, i) => ({ ...p, n: i + 1 }));
  }

  // Apply the official-host rules before sources reach the model or the response.
  const beforeFilter = promptSources.length;
  promptSources = promptSources.filter((s) => isOfficialUrl(s.url));
  if (promptSources.length < beforeFilter) {
    console.warn(`[ask] citation-guard: dropped ${beforeFilter - promptSources.length} non-official source URL(s)`);
    promptSources = promptSources.map((p, i) => ({ ...p, n: i + 1 }));
  }

  // Freshness + cross-source accuracy notes from the weekly refresh job (optional files).
  const { state, report } = freshness();
  const corpus = corpusById();
  for (const s of promptSources) {
    if (s.docId?.startsWith("mission:")) continue; // checked date comes from missions.json
    const rec = corpus.get(s.docId ?? "");
    s.checked = checkedDate(rec?.fetched, state[s.url]);
    if (rec?.extraction === "archived") s.archived = rec.fetched || "unknown date";
  }
  const notes = verificationNotes(
    report,
    // When we know their office, only flag disagreements between that office's own pages.
    new Map(
      promptSources
        .filter((s) => !post || post.inAlgeria || post.domains.some((d) => s.domain.replace(/^www\./, "") === d))
        .map((s) => [s.docId ?? "", s.n]),
    ),
    (id) => corpus.get(id)?.domain,
  );

  const meta: AskMeta = {
    type: "meta",
    answerLang,
    detectedLang: expansion.lang,
    sources: promptSources.map(({ n, title, url, domain, checked, archived }) => ({ n, title, url, domain, checked, archived })),
    notes: notes.length,
    redactedServer: removed,
    followups: followUps(topics, `${context} ${question}`, answerLang),
    ref: refFor(member),
    place,
  };

  const enc = new TextEncoder();
  // Cache only answers in the key's language, built on a successful expansion.
  const mayStore = Boolean(cache) && !isDisputed && answerLang === quickLang && !expansion.fellBack;
  // Cache writes are awaited before the stream closes, so the platform doesn't
  // freeze the function with them unsent; each is bounded by the store's short timeout (lib/kv.ts).
  const writes: Promise<unknown>[] = [];
  const store = (text: string, finishedNormally: boolean): boolean => {
    if (!cache || !mayStore) return false;
    const outcome = { finishedNormally, text, meta, wrongLanguage: wrongScript(text.slice(0, 400), answerLang) };
    if (!isCacheable(outcome)) return false;
    if (!mock && !checkAnswer({ text, lang: answerLang, sources: promptSources, question, extraContext: officeContext }).ok) return false;
    writes.push(cache.set(cacheKey, { meta, text }).catch((err) => console.error("[ask] cache set failed:", err instanceof Error ? err.message : err)));
    return true;
  };
  const settle = () => Promise.all(writes).catch(() => undefined);

  if (mock) {
    const answer = streamText(mockAnswer(answerLang, promptSources.length));
    const out = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(enc.encode(JSON.stringify(meta) + "\n"));
        const reader = answer.getReader();
        const dec = new TextDecoder();
        let full = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          full += dec.decode(value, { stream: true });
          controller.enqueue(value);
        }
        const stored = store(full, true);
        await settle();
        controller.close();
        logAsk(cache ? "miss" : "skip", expandMode, 0, { mock: true, stored });
      },
    });
    return new Response(out, { headers });
  }

  const MUST = ["mjustice.dz", "marw.gov.dz", "aadl.dz", "interieur.gov.dz", "mfdgi.gov.dz", "cnas.dz", "casnos.dz", "anem.dz", "onec.dz", "poste.dz", "dzds.dz", "mfa.gov.dz"];
  const fallbackList = [
    ...SOURCES.filter((s) => MUST.includes(s.domain.replace(/^www\./, ""))),
    ...[...SOURCES].sort((a, b) => a.priority - b.priority),
  ];
  const fallbackSites = [...new Map(fallbackList.map((s) => [s.domain, s])).values()]
    .slice(0, 30)
    .map((s) => `- ${s.name_fr} (${s.name_en}): ${s.url}`)
    .join("\n");

  // Clarifying questions only where they change the answer (decided here, not left to the model).
  const LOCATION_TOPICS = ["passport", "cni", "birth_certificate", "civil_status", "criminal_record", "nationality", "consular_registration", "legalization", "national_service", "consular_visa"];
  const words = question.trim().split(/\s+/).length;
  const mentionsChild = /child|son|daughter|kid|minor|enfant|fils|fille|mineur|ولد|بنت|طفل|ابني|ابنتي|صغير|قاصر|wlid|bent/i.test(`${context} ${question}`);
  const hasAge = /\b\d{1,2}\b|[٠-٩]{1,2}|ans|years?|عام|سنة|سنين|عمر/i.test(`${context} ${question}`);
  const allowClarify =
    (words <= 2 && !context) ||
    Boolean(multiPostCountry) ||
    (!post && topics.some((t) => LOCATION_TOPICS.includes(t))) ||
    (mentionsChild && !hasAge && topics.some((t) => ["passport", "cni"].includes(t)));
  const system = answerSystemPrompt(answerLang, fallbackSites, { post, multiPostCountry, allowClarify, fromGeo: Boolean(geoPost) });
  // What the quality gate may treat as known besides the pages: the person's office and the fallback sites.
  const officeContext = [post?.place, post?.post, post?.site, multiPostCountry, fallbackSites, "New York San Francisco Washington"].filter(Boolean).join("\n");
  const REPLY_IN: Record<Locale, string> = {
    en: "Reply only in English. If something isn't covered, say it about the office (\"X's page doesn't list…\"), never \"the pages I have/provided\".",
    fr: "Réponds uniquement en français. Si un point manque, dis-le à propos de l'organisme (« la page du consulat ne précise pas… »), jamais « les pages consultées » ni « les extraits ».",
    ar: "أجب باللغة العربية الفصحى فقط. إذا نقصت معلومة فانسبها إلى الجهة («صفحة القنصلية لا تذكر…»)، ولا تقل أبدًا «المصادر المتوفرة لدي» أو «الصفحات المتاحة لي».",
    dz: "جاوب غير بالدارجة الجزائرية بالحروف العربية. إذا كاش حاجة ناقصة قولها على الإدارة («صفحة القنصلية ما تذكرش…»)، وما تقولش أبدًا «الصفحات اللي عندي» ولا «المصادر اللي عندي».",
  };
  const norm = (u: string) => u.replace(/\/$/, "");
  const examples: PromptExample[] = faqHits.map((e) => ({
    q: e.q,
    office: e.office,
    text: exampleText(e, (url) => promptSources.find((p) => norm(p.url) === norm(url))?.n ?? null),
    pages: promptSources.filter((p) => e.sources.some((x) => norm(x.url) === norm(p.url))).map((p) => p.n),
  }));
  const userPrompt = `${answerUserPrompt(question, promptSources, context, notes, prevAnswer, examples)}\n\n${REPLY_IN[answerLang]}`;
  // Netlify cuts synchronous functions at ~10 s. Stop generating before that and close cleanly.
  // Netlify cuts functions at 10 s; Vercel allows minutes, so answers there can take longer instead of being shortened.
  const DEADLINE_MS = Number(process.env.ANSWER_DEADLINE_MS) || (process.env.VERCEL ? 25000 : 9000);
  const SHORTENED: Record<Locale, string> = {
    en: "\n\n_(Answer shortened to keep it fast. Ask a follow-up for more detail.)_",
    fr: "\n\n_(Réponse raccourcie pour rester rapide. Posez une question de suivi pour plus de détails.)_",
    ar: "\n\n_(تم اختصار الإجابة للسرعة. اطرح سؤالًا آخر لمزيد من التفاصيل.)_",
    dz: "\n\n_(قصّرنا الجواب باش يكون سريع. سقسي سؤال آخر باش تعرف كثر.)_",
  };

  /** The visitor closed the connection before the answer ended. */
  let left = false;
  const out = new ReadableStream<Uint8Array>({
    cancel() {
      left = true;
    },
    async start(controller) {
      controller.enqueue(enc.encode(JSON.stringify(meta) + "\n"));
      // Everything sent after the meta line, for the cache; only set on the normal, complete path.
      let full = "";
      let finishedNormally = false;
      let calls = expandCalls;
      /** Why the spending guard stopped this answer, for the counts. */
      let stopped: Block | undefined;
      const emit = (t: string) => {
        full += t;
        try {
          controller.enqueue(enc.encode(t));
        } catch (err) {
          left = true;
          throw err;
        }
      };
      let wrote = 0;
      const models = [MODELS.answer, MODELS.answer, MODELS.fallback];
      let langRetry = false;
      let primaryOutcome: string | undefined;
      try {
        // DeepSeek (lib/primary.ts): the whole reply is checked before anyone sees it; any error, timeout, rate limit
        // or failed check falls through to Claude below. Otherwise Claude answers as usual.
        // DeepSeek Pro first when the "answer" step is on, or ("overflow") once today's spend nears the cap.
        const primary = primaryFor("answer") ?? (budgetShare() >= overflowAt() ? primaryFor("overflow") : null);
        if (primary && !primaryCoolingDown(primary.tier) && !req.signal.aborted) {
          // A silent, non-streamed wait: keep it short so Claude still has time when DeepSeek fails.
          const budgetMs = Math.min(primary.timeoutMs, 8000, DEADLINE_MS - (Date.now() - started) - 8000);
          if (budgetMs >= 3000) {
            registerPrice(primary.priceKey, primary.price);
            const ticket = await reserveAiCall(primary.priceKey, textTokenBound(system, userPrompt), LIMITS.answerMaxTokens);
            if (!ticket.ok) {
              stopped = ticket.reason;
              emit("\u0000PAUSED" + PAUSED[ticket.reason][answerLang]);
              return;
            }
            let usage: Usage | undefined;
            try {
              calls++;
              const reply = await callPrimary(primary, system, userPrompt, LIMITS.answerMaxTokens, { timeoutMs: budgetMs, signal: req.signal });
              usage = reply.usage;
              const scrub = makeScrubber(answerLang);
              const text = (scrub.push(reply.text) + scrub.flush()).trim();
              const check = reply.truncated
                ? { ok: false, reasons: ["truncated"] }
                : checkAnswer({ text, lang: answerLang, sources: promptSources, question: `${context} ${question}`, extraContext: officeContext });
              if (check.ok) {
                emit(text);
                finishedNormally = true;
                primaryOutcome = "ok";
                count("ask_primary");
                return;
              }
              primaryOutcome = `check:${check.reasons.join("|")}`;
            } catch (err) {
              // Refused before generating (rate limit, no credit, bad request): not billed, release the hold.
              if (unbilledRejection(err, false)) usage = {};
              primaryOutcome = err instanceof PrimaryError ? `error:${err.kind}` : "error:other";
              console.warn(`[ask] first-choice model failed (${primary.provider} ${primary.model}):`, err instanceof Error ? err.message : err);
            } finally {
              await ticket.finish(usage);
            }
            count("ask_primary_fallback");
          }
        }
        for (let attempt = 0; attempt < models.length; attempt++) {
          if (DEADLINE_MS - (Date.now() - started) < 2500) break;
          const message = langRetry ? `${userPrompt}\n\n${LANG_RETRY[answerLang]}` : userPrompt;
          const model = models[attempt];
          const ticket = await reserveAiCall(model, textTokenBound(system, message), LIMITS.answerMaxTokens);
          if (!ticket.ok) {
            stopped = ticket.reason;
            emit("\u0000PAUSED" + PAUSED[ticket.reason][answerLang]);
            return;
          }
          const remaining = DEADLINE_MS - (Date.now() - started);
          if (remaining < 2500 || req.signal.aborted) {
            await ticket.finish({});
            break;
          }
          let usage: Usage | undefined;
          const stream = anthropic().messages.stream(
            {
              model,
              max_tokens: LIMITS.answerMaxTokens,
              thinking: { type: "disabled" },
              system,
              messages: [{ role: "user", content: message }],
            },
            { maxRetries: 0, timeout: remaining },
          );
          calls++;
          const timer = setTimeout(() => stream.abort(), remaining);
          const scrub = makeScrubber(answerLang);
          // Hold the first ~120 characters to check the script: a short Arabic follow-up sometimes gets an
          // English/French answer (copied from the sources). Wrong script → drop this attempt and retry once.
          let held = "";
          let checked = false;
          const send = (t: string) => {
            if (!t) return;
            if (!checked) {
              held += t;
              if (held.length < 120) return;
              checked = true;
              if (!langRetry && wrongScript(held, answerLang) && DEADLINE_MS - (Date.now() - started) > 5000) {
                throw new WrongLanguage();
              }
              t = held;
            }
            emit(t);
          };
          const flushHeld = () => {
            if (!checked && held) emit(held);
            checked = true;
          };
          try {
            for await (const ev of stream) {
              if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
                send(scrub.push(ev.delta.text));
                wrote += ev.delta.text.length;
              }
            }
            clearTimeout(timer);
            send(scrub.flush());
            flushHeld();
            const fin = await stream.finalMessage().catch(() => null);
            usage = fin?.usage;
            noteAiOk();
            if (fin?.stop_reason === "max_tokens") emit(SHORTENED[answerLang]);
            else finishedNormally = true;
            return; // finished normally
          } catch (err) {
            clearTimeout(timer);
            // The visitor closed the page: that is not the AI failing, and there is nobody left to retry for.
            if (left) {
              stream.abort();
              return;
            }
            if (err instanceof WrongLanguage) {
              stream.abort();
              langRetry = true;
              wrote = 0;
              console.warn(`[ask] wrong-language start for ${answerLang}; retrying`);
              continue;
            }
            try {
              send(scrub.flush());
            } catch {
              /* a late language check can't retry any more */
            }
            flushHeld();
            const kind = noteAiError(err);
            // The provider refused before generating (4xx, explicit overloaded): nothing was billed, release the hold.
            // An ambiguous failure (timeout, 5xx, cut mid-answer) keeps the whole hold charged.
            if (unbilledRejection(err, wrote > 0)) usage = {};
            // No credit or a bad key: the fallback model would fail the same way; say written answers are off.
            if ((kind === "credit" || kind === "auth") && wrote === 0) {
              emit("\u0000PAUSED" + (kind === "credit" ? CREDIT[answerLang] : PAUSED.disabled[answerLang]));
              return;
            }
            // Rate-limited or overloaded in surge mode: no retry and no Sonnet fallback (~20× the price, its own
            // limits), just the free answers with a clear notice (lib/surge.ts).
            if ((kind === "rate_limit" || kind === "overloaded") && wrote === 0 && !fallbackOnBusy()) {
              emit("\u0000PAUSED" + BUSY[answerLang]);
              return;
            }
            const timedOut = Date.now() - started >= DEADLINE_MS - 50;
            console.error(`[ask] attempt ${attempt + 1} (${models[attempt]}) failed after ${Date.now() - started}ms:`, err instanceof Error ? err.message : err);
            if (wrote > 0) {
              // Something already reached the user: never restart, just close politely.
              emit(SHORTENED[answerLang]);
              return;
            }
            if (timedOut) break;
            await new Promise((r) => setTimeout(r, 250));
          } finally {
            await ticket.finish(usage);
          }
        }
        emit("\n\n\u0000ERROR");
      } finally {
        const stored = store(full, finishedNormally);
        await settle();
        if (!left) controller.close();
        logAsk(cache ? "miss" : "skip", expandMode, calls, { stored, ...(left ? { left } : {}), ...(stopped ? { blocked: stopped } : {}), ...(expansion.via ? { expandVia: expansion.via } : {}), ...(primaryOutcome ? { primary: primaryOutcome } : {}), ...(finishedNormally ? {} : { ok: false }) });
      }
    },
  });
  if (body.buffer === true) {
    // Non-streaming fallback: some hosts occasionally drop long streamed responses.
    const full = await new Response(out).text();
    return new Response(full, { headers });
  }
  return new Response(out, { headers });
}
