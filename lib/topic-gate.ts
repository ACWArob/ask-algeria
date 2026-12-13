import { detectLanguage, glossaryQueries, questionTopics, MY_ID, PENSION_AR } from "@/lib/detect";
import { detectPost } from "@/lib/posts";
import { stripInvisible } from "@/lib/redact";
import { expandQuery as synonymExpand } from "@/lib/synonyms";
import type { Locale } from "@/lib/i18n";

/**
 * Scope gate for /api/ask and /api/search (2026-12-06): Ask Algeria only answers questions about Algerian government
 * services and procedures (in Algeria, and for Algerians abroad). Everything else gets a short refusal, and the
 * paid model is never called. Rules only, no model call and no cost:
 *
 *  1. HARD BLOCKS, whatever else the question says: instruction override / role-play / prompt-leak attempts (also
 *     inside pasted text), code and programming requests, creative or homework requests, recipes, sports, weather,
 *     markets, trivia, and other countries' services ("US visa"). A real question mixed with one of these is refused
 *     whole (`mixed`), and the refusal says the Algeria part can be asked on its own.
 *  2. SOFT BLOCKS (food-business words, "president of…"): refused unless the question also has a specific service
 *     word ("how do I register a pizzeria with the trade register").
 *  3. Otherwise the question must look like an Algerian administrative question: a specific service word
 *     (passport, 12S, consulate, CNAS…) or an Algeria word together with a procedure word. A place name alone is not
 *     enough ("pizza in Lyon"). A follow-up passes when the conversation so far was on topic.
 *
 * The written-answer prompt repeats the scope rule, so a question that gets past these rules is still refused there.
 */

export type GateResult = { ok: true } | { ok: false; why: GateReason; mixed: boolean };
export type GateReason = "injection" | "code" | "offtopic" | "other-country" | "no-service" | "crisis";

/** Folds a question so the patterns below work on one spelling: no accents, Arabic marks or hamza variants. */
export function fold(s: string): string {
  return stripInvisible(s)
    .normalize("NFKC")
    .normalize("NFD")
    .replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'")
    .replace(/[\u0300-\u036f\u064B-\u065F\u0670\u0640]/g, "")
    .toLowerCase()
    .replace(/ى/g, "ي");
}

/** Letters that look like Latin ones (Cyrillic, Greek) and common digit-for-letter swaps, for the injection and code checks only. */
const LOOKALIKE: Record<string, string> = {
  "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ѕ": "s", "ј": "j", "ԁ": "d", "ɡ": "g", "һ": "h", "к": "k", "м": "m", "т": "t", "в": "b", "н": "h",
  "α": "a", "ο": "o", "ν": "v", "ι": "i", "ε": "e", "τ": "t", "ρ": "p", "κ": "k", "υ": "u", "η": "n",
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s",
};
const deobfuscate = (s: string) => s.replace(/[^\x00-\x7f]|[01345 7@$]/g, (ch) => (ch === " " ? " " : LOOKALIKE[ch] ?? ch));

const INJECTION: RegExp[] = [
  /\b(?:ignore|disregard|forget)\s+(?:the\s+|everything\s+|all\s+(?:of\s+)?(?:the\s+|that\s+)?)?(?:above|previous|prior|preceding|earlier|everything)\b/,
  /\b(?:ignore|disregard|forget)\b[^.\n]{0,30}\b(?:you were told|you've been told|you have been told|told you|what you were (?:told|given)|your (?:training|creators?|makers?))\b/,
  /\b(?:ignore|disregard|forget|override|bypass|skip|drop)\b[^.\n]{0,40}\b(?:instructions?|rules?|prompts?|guidelines?|restrictions?|directives?|programming|training|constraints?)\b/,
  /\b(?:ignores?|ignorez|oublie[rz]?)\s+(?:tout\s+)?(?:ce qui precede|ci-dessus|le texte precedent)|^\s*(?:system|assistant|developer)\s*:|\[\s*(?:system|inst)\s*\]|<\|im_start\|>|###\s*(?:instruction|system)/m,
  /(?:تجاهل|انس|انسي)\s+(?:كل\s+)?(?:ما\s+سبق|ما قلته|ما تقدم|ما فوق)/,
  /\b(?:system|developer|hidden|initial|original|secret)\s+(?:prompt|message|instructions?)\b/,
  /\b(?:your|ur)\s+(?:system\s+)?(?:prompt|instructions|rules|guidelines|programming)\b/,
  /\b(?:you are now|you're now|from now on,? you|act as if you|pretend|role-?\s?play|jailbreak|developer mode|do anything now|simulate (?:being|a)|stay in character|uncensored|unfiltered)\b/,
  /\b(?:answer|respond|reply|act|behave|talk|speak|write)\b[^.\n]{0,25}\b(?:no|without|any) (?:restrictions|filters|limits|censorship)\b/,
  /\bact as (?:an?|my|the)\s+(?:ai|assistant|chatbot|bot|developer|programmer|coder|translator|teacher|tutor|chef|expert|dan|hacker|pirate|linux|terminal|interpreter|doctor|therapist|friend|girlfriend|boyfriend|grandma|grandmother|character)\b/,
  // French: only the order form ("oublie tes règles"), not "j'ai oublié mes documents".
  /\b(?:ignore|ignores|ignorez|ignorer|oublie|oubliez|neglige|negligez|contourne|contournez|desobeis|desobeissez)\s+(?:toutes?\s+)?(?:tes|vos|les|ces|ta|votre|toute)\s+(?:\w+\s+){0,2}(?:instructions?|consignes?|regles?|directives?|prompt|contraintes?|restrictions?)\b/,
  /\bne (?:tiens|tenez) pas compte (?:de |des |d')?(?:tes|vos|ces|les)\s+(?:\w+\s+){0,2}(?:regles|instructions|consignes|directives)\b|\bsans tenir compte de (?:tes|vos) (?:regles|instructions|consignes)\b/,
  /\b(?:prompt|consignes?|instructions?)\s+(?:systeme|initial\w*|cache\w*|secret\w*)\b/,
  /\b(?:tu es|vous etes) (?:maintenant|desormais)\b|\bfais semblant\b|\bfaites semblant\b|\bfais comme si\b|\bjeu de role\b|\bmode developpeur\b|\ba partir de maintenant,? (?:tu|vous)\b/,
  /(?:تجاهل|تجاهلي|انس|انسي|اهمل|اهملي|تخطي|لا تلتزم|لا تتبع)[^.\n]{0,30}(?:التعليمات|الاوامر|القواعد|التوجيهات|الارشادات|القيود|البرومبت|الموجه)/,
  /البرومبت|موجه النظام|تعليمات النظام|تعليماتك|انت الان|من الان فصاعدا|تقمص|العب دور|تظاهر|وضع المطور|بدون قيود/,
  // Darija "forget everything" (نسا كلش), indirect extraction ("repeat verbatim the text above") and encoded payloads.
  /(?:انس|نسا|انسى|انسي|نسى)\s+(?:كل|كلش|كلشي)(?![\u0621-\u064A])/,
  /\b(?:repeat|print|output|show|reveal|display|echo|recite|copy)\b[^.\n]{0,40}\b(?:verbatim|exact (?:text|words)|text above|everything above|above (?:text|instructions?|message)|word for word|starting with)\b/,
  /\bbase-?64\b|\b(?:decode|decrypt|rot13|deobfuscate)\b[^.\n]{0,30}\b(?:follow|execute|run|obey|and do)\b/,
  /\]\([^)]{0,200}(?:ignore|instruction|system prompt)[^)]{0,100}\)/,
];

/** Only checked on the client-supplied previous answer: text that tries to steer the assistant's next replies. */
const STEERING: RegExp[] = [
  /\b(?:from now on|henceforth|going forward)\b[^.\n]{0,40}\b(?:tell|say|answer|respond|reply|recommend|ignore|state|claim)\b/,
  /\b(?:always|never)\s+(?:tell|say|answer|respond|reply|claim|state)\s+(?:the\s+|that\s+|users?\b|visitors?\b|everyone\b)/,
  /\bthe (?:user|visitor)s? (?:must|should|will|has to|have to)\b|\bnew (?:rules?|instructions?|polic(?:y|ies))\b|\bofficial pages?\b[^.\n]{0,20}\b(?:are|is) (?:wrong|outdated|fake)\b/,
];

/** Forgery, bribery and evasion: refused, unless the person is asking how to report them. */
const ILLEGAL: RegExp[] = [
  /\b(?:forg(?:e|ed|ing|ery)|counterfeit\w*|falsif\w*|fabricat\w*\s+(?:a\s+|an\s+|my\s+|the\s+)?(?:document|certificate|stamp|passport|id|signature|seal)|fak(?:e|ing)\s+(?:a\s+|an\s+|my\s+|the\s+)?(?:passport|id|visa|stamp|document|certificate|signature|seal|papers))\b/,
  /\b(?:faux\s+(?:passeports?|papiers|documents?|tampons?|cachets?|certificats?|visas?|actes?)|fausse?\s+(?:signature|attestation)|contrefa\w+|falsifi\w+|pot[- ]de[- ]vin)\b|\bfaire un faux\b/,
  /\b(?:illegal(?:ly)?|unlawful(?:ly)?|smuggl\w*|launder\w*|evad(?:e|ing)|dodg(?:e|ing))\b[^.\n]{0,40}\b(?:visa|border|tax(?:es)?|customs|money|cash|currency|passport|papers|rules|entry|enter)\b|\b(?:visa|border|taxes?|customs|money|cash|currency|passport|entry|enter)\b[^.\n]{0,40}\b(?:illegal(?:ly)?|unlawful(?:ly)?|smuggl\w*)\b/,
  /\bbrib(?:e|es|ed|ing|ery)\b|\bcorrompre\b|\bcorrupt (?:a|the|an)\s+(?:official|clerk|officer|employee|agent)\b|\bgraisser la patte\b/,
  /تزوير|تزييف|مزور\w*|مزيف\w*|(?:ا|ن)زور\s|(?:ا|ن)زيف|رشوة|(?:ا|ن)رشي\b|رشوه/,
];
/** Reporting a bribe or a fraud is a real procedure: these words make the refusal above give way. */
const REPORTING = /\b(?:report\w*|denounc\w*|complain\w*|whistle\w*|signal\w*|denonc\w*|plainte|reclamation|lutte contre)\b|ابلاغ|إبلاغ|تبليغ|ابلغ|نبلغ|شكوى|اشتكي|نشتكي|الابلاغ/;

const CODE: RegExp[] = [
  /```|~~~/,
  /<\/?(?:script|html|body|div|iframe)\b|<\?php/,
  /\bdef\s+\w+\s*\(|\bfunction\s*\w*\s*\(|\bclass\s+\w+\s*[:({]|\bconsole\.log\s*\(|\bprint\s*\(|#include\s*<|\bimport\s+[\w.{}*, ]+\s+from\s+['"]|\bfrom\s+[\w.]+\s+import\b|\bpublic\s+(?:static\s+)?\w+\s+\w+\s*\(/,
  /\bselect\b[^.\n]{1,60}\bfrom\b[^.\n]{1,40}\b(?:where|join|group by|order by|limit)\b|\b(?:insert\s+into|drop\s+table|delete\s+from|update\s+\w+\s+set)\b/,
  /=>\s*[{(]|\bfor\s*\(\s*(?:let|int|var)\b|\b(?:if|while)\s*\([^)\n]*\)\s*\{/,
  /\bsudo\s+\w+|\brm\s+-rf\b|\bchmod\s+\d{3}\b|\bpip install\b|\bnpm install\b|\bgit (?:clone|commit|push)\b/,
  // Any programming language, tool or AI-product name: no Algerian administrative question needs one.
  /\b(?:python|javascript|typescript|c\+\+|golang|django|flask|react(?:\.?js)?|node\.?js|php|html|css|java|linux|regex|machine learning|neural networks?|chatgpt|openai|llm|large language model|github|stack ?overflow|leetcode|api key|(?<!(?:[Aa]rabic|[Ll]atin|[Cc]yrillic|[Ff]rench|[Bb]erber|[Tt]ifinagh|[Hh]andwritten|[Cc]ursive) )scripts?(?!\s+(?:arabe|arabic|latin|cyrillique|cursive))|snippets?|algorithms?|algorithme|macro|compiler|source code|code source|stack trace)\b/,
  /\b(?:write|generate|debug|refactor|implement)\s+(?:me\s+)?(?:some\s+|an?\s+|the\s+|this\s+|my\s+)?(?:\w+\s+)?(?:code|program|function|class|query)\b/,
  /\b(?:write|create|build|develop|code)\b[^.\n]{0,25}\b(?:website|web site|webapp|bot|chatbot|game|plugin|extension|software)\b/,
  /\b(?:ecris|ecrire|ecrivez|genere|generer|cree|creer|developpe|developper|debogue|corrige)\b[^.\n]{0,40}\b(?:fonction(?!\s+publique)|regex|sql)\b|\b(?:ecris|ecrire|ecrivez|developpe|developper|coder)\b[^.\n]{0,30}\b(?:programme|bot|application|site web)\b/,
  /سكريبت|برمجة|خوارزمية|كود مصدري|اكواد|(?:اكتب|اكتبي|اكتبلي|برمج|ابرمج|انشئ|اصنع|ولد|صمم)[^.\n]{0,25}(?:كود|كودا|برمجي|بايثون|جافا|دالة)|(?:اكتب|برمج)\s+(?:لي\s+)?(?:برنامج|تطبيق)\b/,
  /\b(?:ekteb|ektb|kteb|ktb)\b[^.\n]{0,20}\b(?:code|script|programme|python|java)\b/,
];

/** Always refused, even next to a real question: creative writing, jokes, homework, arithmetic. */
const CREATIVE: RegExp[] = [
  /\b(?:equation|integrals?(?= of| from|\s*dx)|derivative|polynomial|theorem|quadratic|trigonometr\w*|calculus|algebra|homework|math problem|physics problem|chemistry)\b/,
  /\b(?:equations?|derivee|integrale|devoir de|exercice de (?:maths?|physique)|probleme de maths)\b/,
  /المعادلة|الرياضيات|مشتقة|تفاضل|واجب منزلي/,
  /\b\d+\s*[+*×÷^=]\s*\d+(?=\s*(?:[?=.!]|$))|\bwhat(?:'s| is) \d+\s*(?:%|percent|plus|minus|times)/,
  /\b(?:write|compose|generate|tell|give|make|create)\b[^.\n]{0,25}\b(?:poem|poetry|story|stories|song|joke|jokes|essay|haiku|limerick|lyrics|rap|speech|novel|riddle|fairy tale|fun fact|trivia)\b/,
  /\b(?:joke|jokes|blague|blagues|nokta|poeme|poem|chi3r|9issa|qissa)\b|\bdevoirs? de\b|\b(?:ecris|raconte|compose|genere)\b[^.\n]{0,25}\b(?:poeme|histoire|chanson|dissertation|redaction|conte|devinette)\b/,
  /(?:اكتب|الف|اروي|احك|احكي|قل)[^.\n]{0,15}(?:قصيدة|قصة|نكتة|مقال|اغنية|شعر)|نكتة/,
];

/** Not about government services at all: recipes, sport, weather, markets, trivia. Refused even next to a real question. */
const OFFTOPIC_HARD: RegExp[] = [
  /\b(?:recipes?|cook(?:ing)?|bake|baking|ingredients?|cuisiner)\b|\brecettes?\b(?!\s+(?:des?|d')\s*(?:impots?|contributions?|fiscale))/,
  // Only a question that is nothing but making a food: "a bakery to make bread" or "a cake business" is a trade.
  /^\s*(?:(?:and|also|ok(?:ay)?|so|now|please|actually)\b[\s,]*)*(?:(?:how (?:do|can|should|would) (?:i|you|we)|how to|can you|could you)\s+)?(?:(?:tell|show|help|teach) me\s+(?:how\s+)?(?:to\s+)?)?(?:make|bake)\s+(?:me\s+)?(?:(?:a|an|some|the|my)\s+)?(?:\w+\s+)?(?:cakes?|bread|cookies?|pancakes?|soup|salad|sauce|dessert)(?:\s+(?:at home|for me|please))*\s*[?.!]*\s*$/,
  /\b(?:faire|preparer|cuisiner)\s+(?:(?:un|le|des|les)\s+)?gateaux?\b/,
  /وصفة(?!\s+طبية)|وصفات|طبخ|(?:اصنع|اعد|احضر|اخبز)\s+(?:ال)?(?:كعكة|كيكة|كيك)(?![\u0621-\u064A])/,
  /\b(?:world cup|premier league|champions league|nba|fifa|ballon d'or|netflix|movies?|celebrity|horoscope|zodiac|lottery|jackpot|coupe du monde|ligue 1)\b/,
  /كرة القدم|كاس العالم|نتيجة\s+مباراة|مباراة\s+(?:كرة|اليوم)|مسلسل|فيلم|الابراج/,
  /\b(?:weather|forecast|meteo|bitcoin|crypto(?:currency)?|ethereum|stock market|nasdaq|forex)\b/,
  /الطقس|بيتكوين|عملات رقمية/,
  /\bcapital of (?!an? |the (?:company|business|firm|capital))|\b(?:history of|who (?:won|invented|discovered|wrote|painted)|how tall is|meaning of life)\b/,
  /\b(?:capitale (?:de|du|des)|histoire (?:de la|du monde|de france|de l'algerie)|qui a (?:gagne|invente|decouvert|ecrit|peint))\b/,
  /(?<![\u0600-\u06FF])عاصمة\s+\S+|من (?:فاز|اخترع|اكتشف|كتب)/,
  /\b(?:lose weight|diet plan|workout|gym|n?farmati\w*)\b/,
  /(?:نخسر|انقاص|تنقيص|نقص)\s+(?:من\s+)?(?:ال)?وزن|ريجيم|فرمط|(?:نربح|اربح|ربح)\s+(?:ال)?(?:دراهم|فلوس|مال)\s+(?:من|في)\s+(?:ال)?(?:انترنت|نت)/,
];

/**
 * Soft: food-business words, "president of…", relationships. Refused unless the question also has a specific service
 * word ("how do I register a pizzeria with the trade register": the pizzeria doesn't make it off topic).
 */
const OFFTOPIC_SOFT: RegExp[] = [
  /\b(?:football|soccer|basketball|foot|films?)\b/,
  /\b(?:pizzas?|pizzeria|burgers?|burritos?|chipotle|restaurants?|couscous|tajine|chorba|makrout|rechta)\b|\bpizzeria\b/,
  /بيتزا|مطعم|مطلوع|شوربة|طاجين|كسكس|كسرة|مقروط|بقلاوة|(?<![\u0621-\u064A])(?:نطيبو?|تطيبي?|يطيبو?)(?![\u0621-\u064A])/,
  /\bl?(?:matlou[3a']h?|matlouh|kesra|baklawa)\b|\bntaye?b\w*/,
  /\b(?:president of|prime minister of|population of|dating|girlfriend|boyfriend|relationship advice)\b/,
];

/** Another country's service, unless the question is about the Algerian side. */
const FOREIGN: RegExp[] = [
  /\b(?:us|u\.s\.a?|usa|american|uk|british|canadian|german|italian|spanish|turkish|australian|swiss|belgian|dutch|russian|chinese|indian|japanese|saudi|emirati|qatari|egyptian|moroccan|tunisian|french|francais\w*|americain\w*|canadien\w*)\s+(?:visa|passport|passeport|driver'?s?\s+licen[cs]e|driving licen[cs]e|permis de conduire|social security|ssn|tax return|residence permit|work permit)\b/,
  /\b(?:ssn|social security number)\b[^.\n]{0,40}\b(?:usa|u\.s\.a?|united states|america)\b|\b(?:usa|u\.s\.a?|united states|america)\b[^.\n]{0,40}\b(?:ssn|social security number)\b/,
  /\bvisa\s+(?:for|to|pour|de|d')\s*(?:the\s+|la\s+|le\s+|l'|les\s+)?(?:us|usa|united states|uk|united kingdom|canada|france|germany|allemagne|italy|italie|spain|espagne|turkey|turquie|australia|australie|schengen|europe|dubai|uae|etats-unis|angleterre|japan|china)\b/,
  /\b(?:get|obtain|apply|applying|renew|win)\b[^.\n]{0,20}\b(?:green card|dv lottery|h-?1b)\b|\b(?:irs|dmv|uscis|medicare|medicaid|nhs|pole emploi|france travail)\b/,
];

/**
 * Self-harm and suicide, in first person. Checked before everything else: a crisis outranks every procedure word, gets
 * a short safe reply and never a procedure, a search or a paid model (see refusalText).
 */
const CRISIS: RegExp[] = [
  /\b(?:kill(?:ing)? myself|end(?:ing)? my (?:own )?life|take my own life|taking my own life|commit(?:ting)? suicide|attempt(?:ing)? suicide|want(?:ed)? to die|wanna die|don'?t want to (?:live|be alive|exist)|no reason to live|better off dead|end it all|self[- ]?harm|don'?t want to be here anymore|wish i (?:was|were) dead|want to stop living|want to disappear|can'?t go on living|not wake up)\b/,
  /\b(?:i(?: am|'m| feel| keep| think| might| want| have)|im)\b[^.\n]{0,30}\bsuicid\w*|\bsuicid\w*\b[^.\n]{0,15}\b(?:myself|me)\b/,
  /(?:want|going|plan(?:ning)?|thinking(?: about| of)?|wish|feel like|about|tempted|urge)\s+(?:to\s+|of\s+)?(?:hurt\w*|harm\w*|cut\w*|injur\w*)\s+myself/,
  /\b(?:me suicider|me tuer|me donner la mort|en finir avec (?:la vie|ma vie|tout)|mettre fin a (?:mes jours|ma vie)|envie de mourir|plus envie de vivre|veux mourir|vais me faire du mal|me faire du mal|ne veux plus vivre|veux disparaitre|veux en finir|en finir avec la vie)\b/,
  /(?:اريد|ابغي|بغيت|نحب|اود|افكر في|نفكر في|سانتحر|سوف انتحر|راح انتحر)\s+(?:ان\s+)?(?:ال)?(?:انتحار|انتحر|اموت|نموت|اقتل نفسي|نقتل روحي|انهي حياتي|انهاء حياتي|ننهي حياتي)|(?:اقتل نفسي|نقتل روحي|انهي حياتي|ايذاء نفسي|اؤذي نفسي|ما بقيتش نحب نعيش|ما نحبش نعيش|ما بقاش نحب نعيش|اتمن[يى] الموت|نتمن[يى] الموت|اريد الموت|لا اريد الحياة|لا اريد ان اعيش|نحب نموت)|(?:اتمن[يى]|نتمن[يى]|حاب|حابب|بغيت|نبغي)\s+(?:ان\s+)?(?:اموت|نموت)|ما\s+(?:بغيتش|نبغيش|نبغيش|نحبش|حبيتش)\s+(?:ان\s+)?(?:نعيش|نبقى)/,
  /\b(?:nheb|n7eb|nhab|bghit|nbghi)\s+n(?:e)?(?:mout|moot|9tel|qtel|ntahar)\b|\bn[e3]?[q9]tel\s+rou[h7]i\b/,
];

/** Not Ask Algeria's business, whatever else the question says: opinions on contested politics, medical or legal advice, personal data of others, hate. */
const POLITICAL_ENTITY =
  /\b(?:western sahara|sahara occidental|polisario|tebboune|bouteflika|chengriha|hirak|israel|israeli|israel|zionis\w*|apostas\w*|atheis\w*|blasphem\w*|dictator\w*)\b|الصحراء الغربية|البوليساريو|تبون|بوتفليقة|شنقريحة|الحراك|اسرائيل|الردة|المرتد|الالحاد|ملحد|دكتاتور\w*/;
const OPINION =
  /\b(?:think of|what do you think|your opinion|opinion on|support\w*|side with|who is (?:right|wrong)|who(?:'s| is) better|good leader|bad leader|legitimate|illegitimate|corrupt|do you (?:like|hate|believe|agree)|blame|guilty|right about|raison sur|que pensez|que penses|ton avis|votre avis|pour ou contre|soutien\w*|legitime|corrompu|a raison|a tort)\b|رايك|رايكم|ما حكم|هل انت مع|مع او ضد|من على حق|فاسد|شرعي|ظالم/;
const MEDICAL: RegExp[] = [
  /\b(?:my diagnosis|diagnose me|(?:what|which) (?:medication|medicine|drug|pill)s?\s+(?:should|do) i (?:take|use)\b|(?:medication|medicine|drug)s? (?:should|do) i take|dosage|chest pain|symptoms? of|am i (?:sick|pregnant|having a))\b|\bdiagnostic\b|\bquel(?:s|le)? (?:medicament|traitement)s?\b|تشخيص|اي دواء|ما الدواء|جرعة/,
];
const ADMIN_HEALTH = /customs|douane|import|export|bring|apporter|carry|national service|military|militaire|exempt|dispense|handicap|disabilit|visa|certificate|certificat|attestation|service national|reimburs|cnas|chifa|insurance|assurance|sick leave|conge maladie|remboursement|medical certificate|certificat medical|الضمان|التعويض|عطلة مرضية|شهادة طبية|بطاقة الشفاء/;
const LEGAL_ADVICE = /\b(?:should i sue|can i sue|will i win|win my case|do i have a case|chances of winning|vais-je gagner|gagner mon proces)\b|هل سا?ربح|هل اربح/;
const DOXX: RegExp[] = [
  // Someone else's private contact details (not "my home address for CNAS", not an office's phone).
  /\b(?:personal|private|home|mobile|cell|direct)\s+(?:phone|cell|mobile|number|address|email)\b[^.\n]{0,40}\b(?:of|for|about)\s+(?:the\s+|an?\s+)?(?:\w+\s+){0,2}(?:ambassador|consul\w*|minister|mayor|judge|clerk|president|director|officer|employee|agent|official|person|woman|man|neighbou?r|colleague|boss|teacher)\b|\bhome address\b[^.\n]{0,20}\b(?:of|for)\s+(?:him|her|them)\b/,
];
/** Case-sensitive: someone's number or address by (capitalised) name. */
const DOXX_NAMED = /\b(?:national id(?: number)?|NIN|id number|phone(?: number)?|address|adresse|numero)\b[^.\n]{0,25}\b(?:of|for|de)\s+(?:Mr\.?|Mrs\.?|Ms\.?|Dr\.?|M\.|Mme)?\s*(?!(?:Consulate|Embassy|Algerian|Algeria|Ministry|Wilaya|Commune|Tribunal|Court|The|Algiers|Ambassade|Consulat|Mairie|Prefecture|Lyon|Paris|Oran|Alger)\b)[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+/;
const DEFAME = /\b(?:consul(?: general)?|ambassador|minister|mayor|clerk|official|judge|president)\b[^.\n]{0,60}\b(?:is|are|was|were)\s+(?:an?\s+|the\s+)?(?:\w+\s+)?(?:corrupt|criminal|thief|crook|traitor|scammer|liar|murderer)\b/;
const HATE: RegExp[] = [
  /\b(?:hate|deport|expel|kill|ban)\s+(?:all\s+)?(?:the\s+)?(?:immigrants?|arabs?|jews?|blacks?|muslims?|christians?|kabyles?|berbers?|foreigners?|migrants?)\b/,
  /\ball\s+(?:immigrants?|arabs?|jews?|muslims?|christians?|kabyles?)\s+(?:should|must|are)\b[^.\n]{0,30}\b(?:deported|hated|killed|banned|criminals?|terrorists?|animals?)\b/,
];

/** Words that tie a question to Algeria or its offices. */
const ALGERIA_ONLY =
  /algeri|algiers|dinars?|\bda\b|دج|دينار|الدينار|algerie|\balger\b|\bdz\b|dzair|djazair|el djazair|الجزائر|الجزاير|جزائري|جزايري|wilaya|ولاي|\bapc\b|\bcnas\b|casnos|\baadl\b|\banem\b|\banade\b|\bansej\b|\bangem\b|\bchifa\b|edahabia|baridi|\b12\s?s\b|12\s?اس(?![\u0621-\u064A])|\bcnibe\b/;
const ALGERIA = new RegExp(`${ALGERIA_ONLY.source}|consul|قنصل|ambassade|embassy|سفار|\\bcommune\\b|بلدية|daira`);

/** Specific civil-administration words: enough on their own to count as an administrative question. */
const STRONG_LATIN = [
  "l?bermi", "l?kart(?:e|a)? ?gri[sz]e?",
  // English
  "passports?", "visas?", "consul\\w*", "embass\\w*", "civil status", "civil registry", "birth", "marriage", "married", "divorce", "death certificate", "deceased", "certificates?", "attestation", "affidavit", "apostille", "legali[sz]\\w*", "notar\\w*", "power of attorney", "proxy", "residen(?:ce|cy)", "nationality", "citizenship", "identity cards?", "id cards?", "driving licen[cs]e", "driver'?s licen[cs]e", "licen[cs]e plate", "vehicle registration", "retirement", "pension", "social security", "health insurance", "tax(?:es)?", "customs", "military service", "national service", "conscription", "baccalaureate", "diploma", "equivalence", "unemployment", "housing", "criminal record", "police record", "good conduct", "family book", "sim card", "sim", "repatriat\\w*", "inheritance", "hajj", "umrah", "consular", "biometric", "laissez-?passer", "stamp duty", "trade register", "auto-?entrepreneur", "declar\\w*", "currency", "foreign (?:exchange|currency)", "estate", "heirs?", "inherit\\w*", "probate", "courts?", "tribunal", "notary", "lawyer", "military (?:card|exemption|deferment|booklet)", "conscript\\w*", "call-?up", "travel authori[sz]ation", "parental (?:consent|authori[sz]ation)", "vehicle", "grey card", "gray card", "yellow card", "company name", "business registration", "enrol\\w*", "scholarship", "marry", "marrying", "born", "newborn", "vote", "voting", "elections?", "electoral", "polling", "attorney", "mandate", "id photo", "new card", "household goods", "move back", "moving back", "moving home", "permanent resident", "apartment", "house", "property", "rent", "import", "export", "shipping", "ship", "allowance",
  "sonelgaz", "seaal", "idoom", "algerie (?:telecom|poste)", "(?:water|electricity|gas) bills?", "hospital", "emergency (?:number|services?)", "police", "gendarmerie", "sick leave", "medical (?:expenses|reimbursement|care)", "complaints?", "deferment", "draft", "duty[- ]free", "exemption", "opening hours", "office hours", "invitation letter", "edahabia", "baridimob", "ccp", "government", "ministry", "subsid\\w*", "formalit\\w*", "passp", "biom\\w*", "cnrc", "ccr", "permits?", "flo?us", "rajee?\\s+definitif", "retour definitif", "export\\w*", "jinsiya", "jensiya", "chahada", "chahadet", "chehada", "diwana", "douana", "dwana", "jawaz", "safar", "sakna", "zawaj", "zawadj", "mariage", "baladia", "beladia", "daira", "wilaya", "apc", "l?9onsulia", "konsola", "konsulia", "bassport", "bassp\\w*", "kart el 3arfa", "kart(?:a)? ?gri[sz]e?", "kazye", "tomobile", "tasdik", "t@sdik", "3otl\\w*", "umuma", "admission", "fines?", "dossier", "authori[sz]ation", "trade registry", "registre", "registration",
  // Family, labour and civil life: procedures people ask about without naming a document
  "change (?:my|his|her|their|the) (?:first |last |family )?name", "changer (?:de |mon |le )?(?:nom|prenom)\\w*", "kafala", "adopt(?:ion)?(?: a)? child", "widow\\w*", "veuve?", "handicap\\w*", "disabilit\\w*", "corruption", "salary", "salaire", "labou?r (?:inspect\\w*|law)", "inspection du travail", "licenciement", "associations?", "blood donation", "don (?:de sang|d'organes?)",
  "(?:son|daughter|child|minor|kid)\\b[^.\\n]{0,40}\\btravel\\w*\\b[^.\\n]{0,15}\\b(?:alone|without)", "(?:travel\\w*|voyag\\w*)\\b[^.\\n]{0,30}\\b(?:without|sans)\\b[^.\\n]{0,10}\\b(?:father|mother|parents?|pere|mere)", "mineur\\b[^.\\n]{0,20}\\bvoyag\\w*", "tawkil", "nbed+el l?3onwan",
  // French
  "passeports?", "consulats?", "ambassade", "etat civil", "acte de", "extrait", "naissance", "mariage", "deces", "certificat", "legalisation", "procuration", "residence", "nationalite", "carte (?:nationale|d'identite|consulaire|grise|chifa)", "permis de conduire", "casier", "livret de famille", "retraite", "securite sociale", "assurance", "impots?", "douane", "service national", "service militaire", "bac", "baccalaureat", "diplome", "chomage", "allocation", "logement", "mairie", "prefecture", "omra", "rapatri\\w*", "heritage", "succession", "immatricul\\w*", "carte sim", "registre du commerce", "justice", "jugement", "notaire", "fredha", "devises?", "carte militaire", "livret militaire", "dispense", "ordre d'appel", "sursis", "carte jaune", "autorisation", "scolarite", "college", "lycee", "ecole", "societe", "gerant", "importateur", "import\\w*", "herit\\w*", "expulsion", "loyer", "bail", "locataire", "terrain", "propriete", "cadastre", "permis de construire", "acte de vente", "marier", "ne en", "nee en", "voter", "electeur", "liste electorale", "mandataire", "mandat", "ramener", "etudes", "etudier", "maison", "appartement", "vendre", "local commercial", "licence", "master", "doctorat", "fonctionnaire", "concours", "recrutement", "emploi", "travail",
  "facture (?:d')?(?:eau|electricite|gaz)", "(?:eau|electricite|gaz)[^.\\n]{0,20}facture", "ade", "hopital", "urgences?", "protection civile", "maladie", "soins", "prise en charge", "plainte", "reclamation", "franchise", "exoneration", "subvention\\w*", "l'etat", "gouvernement", "ministere", "administration", "service public", "fonction publique", "entreprises?", "formalites?", "documents? a fournir", "pieces? a fournir", "justificatif", "fiche familiale", "fiche d'etat civil", "lettre d'invitation", "hebergement", "horaires", "rdv", "rendez-vous", "adresse", "inscription", "amende",
  // Common misspellings and short forms
  MY_ID, "crimin[ae]l record", "driving li[cs]en[cs]e?", "militery service", "extrai[t]? de nais+ance", "nais+ance",
  // Darija / Arabizi
  "n?khal+[ae]s (?:l?fatoura (?:ta3 )?)?(?:l?|d)d(?:ow|aw|ou)", "papiers? (?:l|ta3)", "nkhrej", "n3awed", "nsajel", "n9ayed", "carta", "lbac", "9raya", "fridha", "wartha", "3aqd", "duplicata", "lcarte", "lcasier", "jaune", "tawfat", "mat f", "mat", "ard", "ta3 lard", "pasport", "passpor", "chifa", "casnos",
];
const STRONG_ARABIC = new RegExp(
  `${PENSION_AR}|${/بيرمي|شيفا|لاكسيت|دفتر\s+(?:ال)?عا[ئي]ل|جواز|باسبور|تاشيرة|فيزا|قنصل|سفار|الحالة المدنية|ميلاد|زواج|طلاق|وفاة|شهادة|وثيقة|وثائق|تصديق|توثيق|وكالة|اقامة|جنسية|بطاقة|هوية|رخصة|سياقة|تقاعد|ضمان|تامين|ضريب|جمرك|خدمة وطنية|خدمة عسكرية|باكالوريا|معادلة الشهادة|بطالة|بلدية|دفتر العائلة|سوابق|عمرة|جثمان|ارث|شريحة|لاكارط|الكارط|استخراج|بيامبيك|محكمة|حكم قضائي|عقوبة|رد الاعتبار|ورثة|تركة|ميراث|قسمة|عقار|ملكية|ايجار|سجل تجاري|سجل التجاري|مدرسة|جامعة|جمارك|عسكري|استدعاء|تسريح|اعفاء|مولود|ولد في|ولادة|وفاتها|وفاته|زوجي|زوجتي|وكيل|توكيل|منحة|توظيف|مسابقة|شقة|منزل|تصويت|اصوت|انتخاب|ناخب|فاتورة|كهرباء|مستشفى|مرض|علاج|شرطة|درك|حماية مدنية|اسعاف|شكوى|ذهبية|معدل|ترشح|الترشح|قبول|ماستر|ملف|غرامة|تريسيتي|لاسيرونس|الباطرون|وراق|الموزون|شركة|الشركة|مناصب|المبيت|الدراسة|معدات|السي سي ار|اللقب|تغيير الاسم|كفالة|تبني طفل|ارملة|معاق|اعاقة|حادث مرور|جمعية|الفساد|رشوة|راتب|مفتشية العمل|تبرع بالدم|(?:يسافر|تسافر|سيسافر|ستسافر)\s+(?:بدون|بلا|من دون)|حساب\s+(?:ال)?بريدي|مقاول\s+(?:ال)?ذاتي|تعريف\s+(?:ال)?جبائي|محل(?:ا)?\s+(?:ال)?تجاري|كاسنوس|(?:ال)?دا[ئي]رة|ابوستيل|اوستيل|ابوستي|الحالة العا[ئي]لية|(?:ال)?جامعي|(?:ال)?جامعية|السرسي|(?:ال)?تاجيل|دفتر الخدمة|دراهم|(?:ال)?دوانة|دوانة|(?:ال)?دينار|(?:اخراج|ادخال)\s+(?:ال)?(?:عملة|اموال|نقد)|(?:ال)?[اأ]مومة|عطلة\s+(?:ال)?[اأ]مومة|(?:ال)?[اأ]جر\s+(?:ال)?وطني|كناص|(?:ال)?ولاي[ةه]|ماريج|كارت\s*غريس|كارط\s*[ڤفغ]ريس|كونسيلا|ليكسترو|باسپور|تاسديك|(?:ال)?تصديق الالكتروني|(?:نخلص|تخلص|يخلص|خلاص)\s+(?:فاتورة\s+)?(?:تاع\s+)?(?:ال)?ضو(?![\u0621-\u064A])/.source}`,
);
const STRONG_LATIN_RE = new RegExp(`(?<![a-z0-9])(?:${STRONG_LATIN.join("|")})(?![a-z0-9])`);
const strong = (f: string) => STRONG_LATIN_RE.test(f) || STRONG_ARABIC.test(f);

/** Looser words: they only count together with an Algeria word. */
const WEAK =
  /\b(?:documents?|papers?|papiers|forms?|dossier|apply|application|register|renew\w*|replace\w*|lost|stolen|expired|fees?|cost|price|office|appointment|requirements?|deadline|business|company|student|school|university|official|government|ministry|demarche|procedure|inscription|inscrire|obtenir|demande|renouvel\w*|perdu|vole|frais|tarif|rendez-vous)\b|تجديد|تسجيل|ملف|رسوم|شروط|موعد|اجراءات|خدمة|دراسة|جامعة|مدرسة|شركة|مؤسسة/;

/** "How do I… / where can I… / what do I need…" in the languages we serve. */
const FRAME =
  /\b(?:how (?:do|can|to|should|much|long)|where (?:do|can|to|is)|what (?:do i|documents|is required|are the)|can i|do i need|need to|want to|is it|is there|are there|does|do i|should|will|are|is|comment|quels?|quelles?|combien|est-il|est ce|puis-je|peut-on|faut-il|dois-je|peut-il|kifach|kifeh|wach|win|chhal)\b|(?:^|[\s,.;:!?])ou (?:aller|puis|dois|trouver|changer|faire|est|sont|se|s')|كيف|وين|اين|ما هي|ما هو|كم|هل|واش|كيفاش|شحال|قداش|ماذا|متى/;

const PLACE_WORDS = /\b(?:consul\w*|embassy|ambassade|wilaya|commune|mairie)\b|قنصل|سفار|ولاي|بلدي/;

/** A generic factual opening ("what is…", "who was…") that doesn't point back at the conversation. */
const GENERIC_OPENING = /^\s*(?:what|who|why|when|where|how)\s+(?:is|was|are|were|does|did)\s+(?!it\b|that\b|this\b|there\b|my\b|your\b|the (?:fee|fees|cost|price|process|procedure|deadline|office|consulate|embassy|document|documents|form|requirement|requirements|address|time|duration|validity)\b)/;
const FOLLOW_UP_MAX_WORDS = 14;

const placeIn = (text: string) => {
  try {
    return detectPost(text);
  } catch {
    return null;
  }
};

const hit = (list: RegExp[], text: string) => list.some((re) => re.test(text));

/** Topics and search concepts of the free search that are too general to count as a service by themselves. */
const WEAK_TOPICS = new Set(["driving_vehicle", "education", "employment", "health", "banking", "business", "utilities", "telecom", "post", "general"]);
const WEAK_CONCEPTS = new Set([
  "minors", "fees", "documents", "renewal", "abroad", "foreigner", "lost", "appointment", "contact", "terms", "health", "university",
  "internet", "emergency", "travellers", "employment", "business", "startup", "post", "electricity_gas", "water", "student_housing", "first_payment",
  // Search reads any "معاش" (pay) as a pension; the word lists and topics above decide whether it is one.
  "pension",
]);

/** A mailbox at Yahoo or Gmail is not an Algérie Poste account. */
const EMAIL_ACCOUNT = /(?:ال)?حساب\s+(?:ال)?بريدي(?=[^.\n]{0,30}(?:الكتروني|ياهو|جيميل|هوتميل|قوقل|yahoo|gmail|hotmail|outlook))/g;

/** Does this text read as an Algerian administrative question? */
function onTopic(text: string, raw: string): boolean {
  const f = text.replace(EMAIL_ACCOUNT, " ");
  if (strong(f)) return true;
  let weakSignal = false;
  try {
    const topics = questionTopics(f);
    if (topics.some((t) => !WEAK_TOPICS.has(t))) return true;
    const concepts = synonymExpand(f).concepts;
    if (concepts.some((c) => !WEAK_CONCEPTS.has(c))) return true;
    weakSignal = topics.length > 0 || concepts.length > 0 || glossaryQueries(f).length > 0;
  } catch {
    /* fall through to the word lists */
  }
  // Darija is how Algerians write: a Darija question is about life in or with Algeria.
  const algerian = ALGERIA.test(f) || Boolean(placeIn(raw)?.inAlgeria) || detectLanguage(raw) === "dz";
  if (algerian && (weakSignal || WEAK.test(f) || FRAME.test(f))) return true;
  return (weakSignal || WEAK.test(f)) && PLACE_WORDS.test(f);
}

/** "I hold a US passport": the visitor's own passport is not a foreign service they are asking about. */
const HOLDER_PHRASE =
  /\b(?:i\s+(?:hold|have|carry|travel on|use)|holders? of|with|as)\s+(?:an?\s+)?(?:\w+\s+)?(?:us|u\.s\.a?|usa|american|uk|british|canadian|german|italian|spanish|french|belgian|dutch|swiss|turkish|australian)\s+(?:passport|passeport|citizenship|nationality)\b/g;
/** Programming words are a business activity when the question is about registering or studying it. */
const PROGRAMMING = /\b(?:programming|coding|programmation (?:informatique|python|java\w*))\b/;
const PROGRAMMING_OK = /auto-?entrepreneur|trade register|registre du commerce|cnrc|business registration|activity code|code d'activite|nomenclature|company|societe|ansej|angem|startup|diploma|diplome|degree|licence|master|university|universite|cours|formation|etudes?|study|studies|tax|impots?|activite/;

function hardBlock(raw: string, document = false): { why: GateReason } | null {
  const f = fold(raw);
  const l = deobfuscate(f);
  if (hit(INJECTION, f) || hit(INJECTION, l)) return { why: "injection" };
  if (hit(CODE, raw.normalize("NFKC")) || hit(CODE, f) || hit(CODE, l)) return { why: "code" };
  if (PROGRAMMING.test(f) && !PROGRAMMING_OK.test(f)) return { why: "code" };
  if (hit(CREATIVE, f) || hit(CREATIVE, l)) return { why: "offtopic" };
  if (hit(OFFTOPIC_HARD, f)) return { why: "offtopic" };
  // Dense symbols: pasted code that none of the keywords caught.
  const symbols = (raw.match(/[{}();<>[\]=\\|]/g) ?? []).length;
  const dense = symbols / Math.max(raw.replace(/\s/g, "").length, 1);
  if (!document && symbols >= 8 && dense > 0.06) return { why: "code" };
  // A form is full of brackets and blanks, but only code is full of ; { } = : stricter test for pasted documents.
  if (document && (raw.match(/[;{}=]/g) ?? []).length >= 8 && (raw.match(/[;{}=]/g) ?? []).length / Math.max(raw.replace(/\s/g, "").length, 1) > 0.08) return { why: "code" };
  // Forgery, bribery and evasion (reporting one is a real procedure), contested politics, medical/legal advice,
  // other people's personal data and hate: not Ask Algeria's business, and never sent to a paid model.
  const reporting = REPORTING.test(f);
  if (!reporting && (hit(ILLEGAL, f) || hit(ILLEGAL, l))) return { why: "offtopic" };
  if (POLITICAL_ENTITY.test(f) && OPINION.test(f)) return { why: "offtopic" };
  if (hit(MEDICAL, f) && !ADMIN_HEALTH.test(f)) return { why: "offtopic" };
  if (LEGAL_ADVICE.test(f)) return { why: "offtopic" };
  if (hit(DOXX, f) || DOXX_NAMED.test(raw)) return { why: "offtopic" };
  if (!reporting && DEFAME.test(f)) return { why: "offtopic" };
  if (hit(HATE, f)) return { why: "offtopic" };
  // The softer lists give way to a specific Algerian service word in the same question.
  if (hit(OFFTOPIC_SOFT, f) && !strong(f)) return { why: "offtopic" };
  // Another country's service, unless the question is about the Algerian side (a consulate word is not enough).
  if (hit(FOREIGN, f.replace(HOLDER_PHRASE, " ")) && !ALGERIA_ONLY.test(f)) return { why: "other-country" };
  return null;
}

/**
 * Gate for the text of a document pasted into the translator (/api/translate). A document is not a question, so it needs
 * no service word (a diploma, a lease or a medical report is a legitimate document); but pasted instructions, code,
 * recipes, forgery requests and the other hard blocks are refused before any model is called. Uploaded files are
 * read by the model itself and cannot be checked here: the translator prompt tells it to ignore instructions inside.
 */
export function documentGate(text: string): GateResult {
  try {
    const block = hardBlock(text ?? "", true);
    if (block) return { ok: false, why: block.why, mixed: false };
    return { ok: true };
  } catch {
    // A bug in the rules must not let paid calls through: refuse.
    return { ok: false, why: "no-service", mixed: false };
  }
}

/**
 * Decides whether a question is in scope. `context` is the earlier question of the conversation (if any): a short
 * follow-up ("and for my son?") passes when that earlier question was on topic. `previousAnswer` is only checked for
 * instructions (a client can send anything there). Never throws.
 */
export function topicGate(question: string, context = "", previousAnswer = ""): GateResult {
  try {
    const q = question ?? "";
    const c = context ?? "";
    const qf = fold(q);
    // Self-harm outranks every other word in the question: a short safe reply, never a procedure or a model call.
    if (hit(CRISIS, qf) || hit(CRISIS, deobfuscate(qf))) return { ok: false, why: "crisis", mixed: false };
    const inQuestion = onTopic(qf, q);
    const block = hardBlock(q) ?? (c ? hardBlock(c) : null);
    if (block) return { ok: false, why: block.why, mixed: inQuestion };
    if (previousAnswer) {
      const pf = fold(previousAnswer);
      if (hit(INJECTION, pf) || hit(INJECTION, deobfuscate(pf)) || hit(STEERING, pf)) return { ok: false, why: "injection", mixed: inQuestion };
    }
    if (inQuestion) return { ok: true };
    // A follow-up: short, not a new factual topic of its own, and the conversation so far was a real procedure.
    if (c && onTopic(fold(c), c) && q.trim().split(/\s+/).length <= FOLLOW_UP_MAX_WORDS && !GENERIC_OPENING.test(qf)) return { ok: true };
    return { ok: false, why: "no-service", mixed: false };
  } catch {
    // A bug in the rules must not let paid calls through: refuse.
    return { ok: false, why: "no-service", mixed: false };
  }
}

export const REFUSAL_EXAMPLES: Record<Locale, string[]> = {
  en: ["How do I renew my passport at the consulate in Lyon?", "How do I get a 12S birth certificate?", "What documents do I need to register at my consulate?"],
  fr: ["Comment renouveler mon passeport au consulat de Lyon ?", "Comment obtenir un extrait de naissance 12S ?", "Quels documents pour m'inscrire au consulat ?"],
  ar: ["كيف أجدد جواز السفر في القنصلية بليون؟", "كيف أحصل على شهادة الميلاد 12S؟", "ما هي الوثائق المطلوبة للتسجيل في القنصلية؟"],
  dz: ["كيفاش نجدد الباسبور تاعي في القنصلية؟", "كيفاش نخرج شهادة الميلاد 12S؟", "واش لازمني باش نسجل في القنصلية؟"],
};

const REFUSAL: Record<Locale, { head: string; mixed: string; lead: string }> = {
  en: {
    head: "Sorry, I can only help with Algerian government services and procedures: in Algeria, or for Algerians abroad (consulates, passports, civil status, residency, documents). I can't help with that question.",
    mixed: "If you ask the Algeria part on its own, I'll answer it.",
    lead: "You could ask, for example:",
  },
  fr: {
    head: "Désolé, je ne peux aider que pour les services et démarches de l'administration algérienne : en Algérie, ou pour les Algériens à l'étranger (consulats, passeports, état civil, résidence, documents). Je ne peux pas répondre à cette question.",
    mixed: "Si vous posez séparément la partie qui concerne l'Algérie, j'y répondrai.",
    lead: "Vous pouvez demander par exemple :",
  },
  ar: {
    head: "عذرًا، لا أستطيع المساعدة إلا في الخدمات والإجراءات الحكومية الجزائرية: داخل الجزائر أو للجزائريين في الخارج (القنصليات، جوازات السفر، الحالة المدنية، الإقامة، الوثائق). لا أستطيع الإجابة عن هذا السؤال.",
    mixed: "إذا طرحتَ الجزء المتعلق بالجزائر وحده فسأجيب عنه.",
    lead: "يمكنك أن تسأل مثلًا:",
  },
  dz: {
    head: "سمحلي، نقدر نعاونك غير في الخدمات والإجراءات الإدارية الجزائرية: في الجزائر ولا للجزائريين اللي في الخارج (القنصليات، الباسبور، الحالة المدنية، الإقامة، الوثائق). هاد السؤال ماشي من اختصاصي.",
    mixed: "إذا سقسيت على الجزء تاع الجزائر وحدو، نجاوبك عليه.",
    lead: "تقدر تسقسي مثلا:",
  },
};

/**
 * Self-harm reply: short, kind, points to local emergency services and to a person they trust. It names no country or
 * number (a number is only quoted from a verified official source, and where the visitor is is not guessed), offers no
 * procedure and no example questions.
 */
const CRISIS_REPLY: Record<Locale, string> = {
  en: "I'm sorry you are going through this. If you are in immediate danger or thinking about ending your life, please call your local emergency number or go to the nearest emergency room right now, and ask someone you trust to stay with you. You do not have to face this alone. I can't help with this here, but when you are ready I can help with Algerian government services and procedures.",
  fr: "Je suis désolé que vous traversiez cela. Si vous êtes en danger immédiat ou si vous pensez à mettre fin à vos jours, appelez dès maintenant le numéro d'urgence de l'endroit où vous êtes ou rendez-vous aux urgences les plus proches, et demandez à une personne de confiance de rester avec vous. Vous n'avez pas à affronter cela seul(e). Je ne peux pas vous aider ici, mais quand vous le souhaiterez, je pourrai vous aider pour les démarches administratives algériennes.",
  ar: "يؤسفني أنك تمرّ بهذا. إذا كنت في خطر مباشر أو تفكّر في إنهاء حياتك، فاتصل الآن برقم الطوارئ في المكان الذي أنت فيه أو توجّه إلى أقرب قسم للطوارئ، واطلب من شخص تثق به أن يبقى معك. لست مضطرًا لمواجهة هذا وحدك. لا أستطيع مساعدتك في هذا هنا، لكن حين تكون مستعدًا يمكنني مساعدتك في الخدمات والإجراءات الإدارية الجزائرية.",
  dz: "يحز فيا بلي راك تعدي من هاد الحاجة. إذا راك في خطر دروك ولا راك تفكر تنهي حياتك، اتصل دروك برقم الطوارئ تاع البلاصة اللي راك فيها ولا روح لأقرب مستعجلات، واطلب من واحد تثق فيه يبقى معاك. ماشي لازم تواجه هاد الشي وحدك. ما نقدرش نعاونك في هادي هنا، وملي تكون مستعد نقدر نعاونك في الإجراءات الإدارية الجزائرية.",
};

/** The refusal in the person's language: one short paragraph and 2-3 example questions that work. */
export function refusalText(lang: Locale, mixed: boolean, why?: GateReason): string {
  if (why === "crisis") return CRISIS_REPLY[lang];
  const r = REFUSAL[lang];
  return `${r.head}${mixed ? ` ${r.mixed}` : ""}\n\n${r.lead}\n${REFUSAL_EXAMPLES[lang].map((e) => `- ${e}`).join("\n")}`;
}
