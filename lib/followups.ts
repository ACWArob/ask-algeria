import { OTHER_PLACE } from "@/lib/clarify";
import { questionTopics } from "@/lib/detect";
import type { Locale } from "@/lib/i18n";
import { mentionsMission } from "@/lib/missions";
import { detectMultiPostCountry, detectPost } from "@/lib/posts";

/**
 * One-tap follow-up questions shown under an answer ("How much does it cost?", "And for a child?").
 * Fixed per topic, so they are always sensible and in the reply language. Skips anything the person
 * already asked about.
 */
type Key = "fees" | "docs" | "time" | "child" | "online" | "office" | "appointment" | "lost" | "deferment";

const TEXT: Record<Key, Record<Locale, string>> = {
  fees: { en: "How much does it cost?", fr: "Ça coûte combien ?", ar: "كم التكلفة؟", dz: "قداش تسوى؟" },
  docs: { en: "Which documents do I need?", fr: "Quels documents faut-il ?", ar: "ما هي الوثائق المطلوبة؟", dz: "واش من وراق لازم نجيب؟" },
  time: { en: "How long does it take?", fr: "Combien de temps ça prend ?", ar: "كم تستغرق المدة؟", dz: "قداش ياخذ وقت؟" },
  child: { en: "And for a child?", fr: "Et pour un enfant ?", ar: "وماذا عن طفل قاصر؟", dz: "و للطفل الصغير؟" },
  online: { en: "Can I do it online?", fr: "Peut-on le faire en ligne ?", ar: "هل يمكن القيام بذلك عبر الإنترنت؟", dz: "نقدر نديرها من الانترنت؟" },
  office: { en: "Where is the office and when is it open?", fr: "Où est le bureau et quels sont les horaires ?", ar: "أين المكتب وما هي مواعيد العمل؟", dz: "وين المكتب ووقتاش يحل؟" },
  appointment: { en: "Do I need an appointment?", fr: "Faut-il un rendez-vous ?", ar: "هل أحتاج إلى موعد؟", dz: "لازم رونديفو؟" },
  lost: { en: "What if it was lost or stolen?", fr: "Et en cas de perte ou de vol ?", ar: "وماذا لو ضاع أو سُرق؟", dz: "و إذا ضاع ولا تسرق؟" },
  deferment: { en: "How do I get a deferment or exemption?", fr: "Comment obtenir un sursis ou une dispense ?", ar: "كيف أحصل على تأجيل أو إعفاء؟", dz: "كيفاش ندير السورسي ولا الإعفاء؟" },
};

const FOLLOW_UP_TEXT = new Set(Object.values(TEXT).flatMap((translations) => Object.values(translations).map((text) => text.toLowerCase())));
const FOLLOW_UP_START = /^(?:(?:and|what about|what if|et|qu'en est-il|wa|wach)\s|وماذا عن|ماذا عن|ماذا لو|بالنسبة إلى|و بالنسبة)/iu;

// A short question that opens with a question word and names no service ("how many photos do I need?") is about
// the service just discussed; on its own, free search matched "photos" on a train-card page.
const QUESTION_START =
  /^(?:how (?:many|much|long)|do i|does it|is it|is there|can i|should i|where|when|which|who|what (?:documents|papers|fees|do i)|combien|faut-il|est-ce|dois-je|peut-on|où|quand|quels?|quelles?|كم|هل|أين|متى|ما هي|ماذا|شحال|قداش|واش|وين|وقتاش|lazem|chhal|9adach|wach|win)(?![\p{L}])/iu;
function isImplicitFollowUp(normalized: string): boolean {
  return normalized.split(/\s+/).length <= 10 && QUESTION_START.test(normalized);
}

/** Pull in the most recent service only when the new question clearly refers back to it. */
export function previousSearchSubject(question: string, previous: string): string {
  if (!previous || questionTopics(question).length) return "";
  const normalized = question.trim().toLowerCase();
  if (!FOLLOW_UP_TEXT.has(normalized) && !FOLLOW_UP_START.test(normalized) && !isImplicitFollowUp(normalized)) return "";
  return previous.split(" | ").reverse().find((candidate) => questionTopics(candidate).length) ?? "";
}

/** A tapped chip or a bare place ("Lyon", "Espagne", "Autre pays"): it answers "where do you live?". */
function isPlaceReply(text: string): boolean {
  return text.trim().split(/\s+/).length <= 4 && !questionTopics(text).length && !mentionsMission(text) && Boolean(detectPost(text) ?? detectMultiPostCountry(text) ?? OTHER_PLACE.exec(text));
}

/** The question a place reply belongs to ("" when this isn't one): its language and subject are the turn's. */
export function placeReplySubject(question: string, context: string): string {
  if (!context || !isPlaceReply(question)) return "";
  return context.split(" | ").reverse().find((part) => !isPlaceReply(part)) ?? "";
}

/** Already asked about this → don't offer it again. */
// Whole words only (Unicode-aware), so "person" doesn't count as "son" or "within" as "win".
const w = (alts: string) => new RegExp(`(?<![\\p{L}])(?:${alts})(?![\\p{L}])`, "iu");
const ASKED: Record<Key, RegExp> = {
  fees: w("cost|fee|price|how much|combien|tarif|frais|prix|كم|سعر|رسوم|تكلفة|قداش|سوم|شحال"),
  docs: w("document|papers?|pi[eè]ces|dossier|papiers|وثائق|الوثائق|وراق|ملف|الملف|watha2i9|wra9"),
  time: w("how long|délai|delai|combien de temps|durée|مدة|المدة|وقت|يستغرق|طول"),
  child: w("child|kid|son|daughter|baby|minor|enfant|fils|fille|bébé|mineur|طفل|ابن|ابني|بنت|بنتي|قاصر|صغير|weldi|benti"),
  online: w("online|internet|en ligne|website|site|انترنت|الانترنت|الإنترنت|اونلاين|أون لاين|موقع"),
  office: w("where|address|hours|open|où|adresse|horaire|ouvert|أين|عنوان|العنوان|مواعيد|وين|وقتاش|win"),
  appointment: w("appointment|rendez|rdv|موعد|رونديفو|rendevou"),
  lost: w("lost|stolen|perdu|vol[ée]|perte|ضاع|ضائع|سرق|فقدان|tla9|dha3"),
  deferment: w("deferment|defer|exempt|sursis|dispense|report|تأجيل|إعفاء|اعفاء|سورسي"),
};

const BY_TOPIC: Record<string, Key[]> = {
  passport: ["docs", "fees", "child", "time", "appointment", "lost"],
  cni: ["docs", "fees", "child", "time", "lost"],
  birth_certificate: ["online", "docs", "office"],
  civil_status: ["docs", "time", "office", "child"],
  criminal_record: ["online", "time", "docs"],
  nationality: ["docs", "time", "office"],
  consular_registration: ["docs", "child", "office", "fees"],
  legalization: ["fees", "office", "docs"],
  national_service: ["deferment", "docs", "office"],
  consular_visa: ["docs", "fees", "time"],
  driving_vehicle: ["docs", "fees", "office"],
  housing: ["online", "docs", "office"],
  social_security: ["online", "docs", "office"],
  tax: ["online", "docs", "fees"],
  education: ["online", "docs", "time"],
  employment: ["online", "docs", "office"],
};
const DEFAULT: Key[] = ["docs", "fees", "office"];

export function followUps(topics: string[], question: string, lang: Locale, max = 3): string[] {
  const keys = topics.map((t) => BY_TOPIC[t]).find(Boolean) ?? DEFAULT;
  return keys.filter((k) => !ASKED[k].test(question)).slice(0, max).map((k) => TEXT[k][lang]);
}
