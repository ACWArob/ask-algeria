import type { Locale } from "@/lib/i18n";

/**
 * Cheap heuristic language detection. Used for mock mode and as a fallback when
 * the Haiku expansion call fails. Not meant to be perfect.
 */
const DARIJA_AR = /(^|\s)(واش|كيفاش|وشنو|راني|راك|راهو|راهي|بزاف|ماشي|علاش|وقتاش|شحال|تاع|نتاع|باش|نحب|حاب|نخرج|نديرو?|كاش|بلاك|درك|ضرك|مازال|برك|هادا|هادي|نتوما|حنا|خدام|الباسبور|الكناس|البوسطة)(?=\s|$|[؟?!.,،])/;
const ARABIZI = /\b(wach|wesh|kifach|kifeh|kifah|rani|rak|rahi|bzaf|bezaf|machi|3lach|wa9tach|chhal|ta3|nta3|bach|nheb|n7eb|7ab|nkhrej|nekhrej|dir|kayen|kach|derwek|drk|mazal|berk|hadi|hada|khdma|passpor|9raya|lbac)\b/i;
const FRENCH = /\b(comment|pourquoi|quand|quel(le)?s?|est-ce|je|mon|ma|mes|le|la|les|des|du|une?|pour|obtenir|demande|renouveler|carte|passeport|extrait|où)\b/gi;
const ENGLISH = /\b(how|what|where|when|which|do|does|can|i|my|the|to|get|renew|apply|need|is|are)\b/gi;

export function detectLanguage(text: string): Locale | null {
  const t = text.trim();
  if (t.length < 3) return null;
  const arabicChars = (t.match(/[؀-ۿ]/g) ?? []).length;
  const latinChars = (t.match(/[A-Za-zÀ-ÿ]/g) ?? []).length;
  if (arabicChars > latinChars) return DARIJA_AR.test(t) ? "dz" : "ar";
  if (latinChars === 0) return null;
  // Arabizi: Latin letters mixed with 3/7/9 used as letters, or common Darija words
  if (ARABIZI.test(t) || /[a-z][379][a-z]/i.test(t)) return "dz";
  const fr = (t.match(FRENCH) ?? []).length + (/[éèêàçùœ]/i.test(t) ? 2 : 0);
  const en = (t.match(ENGLISH) ?? []).length;
  if (fr === 0 && en === 0) return null;
  return fr >= en ? "fr" : "en";
}

/** Which language to answer in, given the UI language and what the question looks like. */
export function chooseAnswerLang(selected: Locale, detected: Locale | null, question: string, keepSelected = false): Locale {
  // "Ask again in <page language>" after a language switch: the page language wins over the question's.
  if (keepSelected || !detected || question.trim().length < 12) return selected;
  // Arabic and Darija share a script: respect the register the user picked in the UI.
  if ((selected === "ar" || selected === "dz") && (detected === "ar" || detected === "dz")) return selected;
  return detected;
}

/**
 * Offline query expansion used in MOCK_LLM mode and when the Haiku call fails.
 * Maps common Darija / Arabic / French / Arabizi words to the official terms used on
 * FR/EN/AR pages so lexical search still finds the right records.
 */
const GLOSSARY: [RegExp, string][] = [
  [/باسبور|جواز|passe?port|passpor/i, "passport passeport biometric جواز السفر"],
  [/12\s?(?:s|خ|[اأإ]س(?![\u0621-\u064A]))|s12|ميلاد|naissance|birth/i, "12S birth certificate extrait de naissance شهادة الميلاد"],
  [/كازي|السوابق|casier|criminal|judiciaire/i, "criminal record casier judiciaire bulletin صحيفة السوابق العدلية"],
  [/جنسي|nationalit/i, "nationality certificate certificat de nationalité شهادة الجنسية"],
  [/لاكارط(?!\s*(?:ال)?(?:كونس|قنصل))|بطاقة التعريف|ديدونتيتي|identit|(?<![\p{L}\p{N}])id[ -]?cards?(?![\p{L}\p{N}])|\bcni\b/iu, "national identity card CNIBE carte d'identité بطاقة التعريف"],
  [/صغار|قاصر|قُصّر|القصر|mineur|minor|enfant|child/i, "minors children parental authorization"],
  [/تجديد|نجدد|renouvel|renew/i, "renewal renouvellement"],
  [/كناس|cnas|ضمان|شفاء|chifa/i, "CNAS social security assurance sociale"],
  [/ضراي?ب|ضرائب|impôt|impot|tax|جبايت|jibayat/i, "tax impôts Jibayatic"],
  [/باك|بكالوريا|\bbac\b|bem|بيام|baccalaur/i, "baccalaureate bac preinscription orientation"],
  [/عدل|aadl|سكن|logement|housing/i, "AADL housing logement"],
  [/ذهبية|edahabia|ذهبيه|بوسطة|poste/i, "Edahabia Algérie Poste carte"],
  [/أوطو|auto.?entrepreneur|مقاول|anae/i, "auto-entrepreneur ANAE"],
  [/قنصل|كونس[وي]لار|consul|تسجيل قنصلي|immatricul/i, "consular registration immatriculation"],
  [/(?:ال)?خدم[ةه] (?:ال)?وطني[ةه]|(?:ال)?خدم[ةه] (?:ال)?عسكري[ةه]|service national|service militaire|national service|military|sarvis|سرفيس|سورسي|(?<![a-z])sursis(?![a-z])|khdma nationale/i, "national military service"],
  [/فيزا|visa|تأشيرة/i, "entry visa"],
];

export function glossaryQueries(text: string): string[] {
  const hits = GLOSSARY.filter(([re]) => re.test(text)).map(([, q]) => q);
  return hits.length ? [hits.join(" ")] : [];
}

/** "My ID" as the identity card: "my ID on Discord" or "my ID number for AADL" is something else. */
export const MY_ID = String.raw`(?:renew\w*|replace\w*|lost) my id(?: card)?(?=\s*(?:[?.!,]|$))|my id(?: card)? (?:is |has |was |got )?(?:expired|expires|lost|stolen)`;
/** معاش as a pension: on its own it is also anyone's pay ("قداش معاش رونالدو"). */
export const PENSION_AR = String.raw`معاش(?:ي|ه|ها|نا)(?![\u0621-\u064A])|(?:ال|لل)معاش(?![\u0621-\u0647\u0649])|معاش\s+(?:(?:ال)?(?:تقاعد|شيخوخة|عجز)|تاعي|ديالي)`;

/** Corpus topic slugs that the question is about (used to boost matching pages). */
export const LOCATION_FIRST = ["passport", "cni", "birth_certificate", "civil_status", "criminal_record", "nationality", "consular_registration", "legalization", "national_service", "driving_vehicle"];

const TOPIC_RULES: [RegExp, string[]][] = [
  [/باسبور|جواز|pass?e?port|pass?por|passprt|laissez/i, ["passport"]],
  [/لاكارط(?!\s*(?:ال)?(?:كونس|قنصل))|بطاقة التعريف|ديدونتيتي|identit|carte nationale|(?<![\p{L}\p{N}])id[ -]?cards?(?![\p{L}\p{N}])|\bcni/iu, ["cni"]],
  [new RegExp(`(?<![\\p{L}\\p{N}])(?:${MY_ID})`, "iu"), ["cni"]],
  [/12\s?(?:s|خ|[اأإ]س(?![\u0621-\u064A]))|s12|ميلاد|(?<![a-z])milad(?![a-z])|naiss?[ae]nce|birth/i, ["birth_certificate", "civil_status"]],
  [/زواج|mariage|marriage|get(?:ting)? married|to marry|(?:se|me|nous) marier|طلاق|divorce|وفاة|توفي|توفى|جثمان|décès|deces|décéd|deced|rapatri|repatriat|death|died|passed away|livret|دفتر العائلة|الدفتر العا[ئي]لي|دفتر الحالة العا[ئي]لية|دفتر عا[ئي]لي|family (?:record )?book|état civil|etat civil|حالة مدنية/i, ["civil_status"]],
  [/كازي|السوابق|casier|crimin[ae]l|judiciaire/i, ["criminal_record", "justice"]],
  [/جنسي|nationalit|citizenship|citoyennet|مواطنة/i, ["nationality"]],
  [/تسجيل قنصلي|التسجيل القنصلي|بطاقة قنصلية|البطاقة القنصلية|(?:لا)?كارط\s*(?:ال)?(?:كونس[وي]لار|قنصلي)|(?:أسجل|اسجل|نسجل|نتسجل|تسجيل)\s*(?:نفسي|روحي)?\s*(?:في|ف|فى)\s*(?:ال)?قنصلي|immatricul|consular (?:card|registration)|carte consulaire|regist\w* (?:\w+ ){0,3}(?:at|with) (?:the )?(?:\w+ )?(?:consulate|embassy)|inscri\w* (?:\w+ ){0,2}(?:au |à l'|a l')(?:consulat|ambassade)|ns[ae]jj?el (?:rouhi |rohi )?(?:f |fel )?(?:l)?consulat|karta? consulaire|l?carte consulaire|(?:deregist|unregist)\w* (?:from|at) (?:the )?(?:\w+ )?(?:consulate|embassy)|désinscri\w* (?:\w+ ){0,2}(?:du|de la|de l'|au) ?(?:consulat|ambassade)|radiation consulaire|الشطب من (?:ال)?(?:قنصلية|سجل القنصلي)|(?=[^.\n]*(?:consul|قنصل))(?:transfer|transf[ée]r\w*|تحويل|[أانت]حوّ?ل)[^.\n]{0,25}(?:\bfile\b|dossier|ملف)|ملفي? (?:ال)?قنصلي|chang\w+ (?:de )?consulat|change (?:of )?consulate|(?:different|another|new) consular (?:district|jurisdiction)|(?:nbeddel|nbadel|nbaddel|n7awel|nhawel|nnaqel)[^.\n]{0,25}(?:dossier|file)|(?:نقل|انقل|أنقل|ننقل|نبدل|أبدل|تبديل)[^.\n]{0,12}ملف[^.\n]{0,12}قنصل|\bccr\b|certificat de changement de r[ée]sidence|change of residence certificate|certificate of change of residence|retour d[ée]finitif|(?:rentre|rentrer|rentrons) d[ée]finitivement|definitive return|(?:return|returning|moving|move) (?:to algeria )?(?:back )?for good|moving back to algeria|move back to algeria|العودة النهائية|الرجوع النهائي|شهادة تغيير الإقامة|rajee?\w* d[ée]finitif|raj[ae]3? d[ée]finitif/i, ["consular_registration"]],
  [/توكيل|وكالة|procuration|power of attorney|légalis|legalis|apostil|تصديق|مصادقة|أصادق|اصادق|نصادق|authenticat|certif\w* conforme/i, ["legalization"]],
  [/(?:ال)?خدم[ةه] (?:ال)?وطني[ةه]|(?:ال)?خدم[ةه] (?:ال)?عسكري[ةه]|service national|service militaire|national service|milit[ae]ry|sarvis|سرفيس|سورسي|(?<![a-z])sursis(?![a-z])|khdma nationale|carte (?:de )?dispense|carte jaune (?:de )?(?:dispense|service|militaire)|dispense[^.\n]{0,20}carte jaune|livret militaire|situation militaire|دفتر الخدمة|بطاقة الإعفاء|(?<![a-z])recensement(?! (?:de la |de |général|general|électoral|electoral|des ))|(?<![a-z])lkharaj.{0,20}recens|military (?:exemption|census|booklet)/i, ["national_service"]],
  [/فيزا|visa|تأشيرة/i, ["consular_visa"]],
  [/permis|رخصة|بيرمي|(?<![a-z])l?bermi(?![a-z])|kart gri[sz]|driving|carte grise|كارط غريز|immatriculation (de|du) v|véhicule|vehicle|car\b|طوموبيل/i, ["driving_vehicle"]],
  [/ضراي?ب|ضرائب|impôt|impot|tax|جبايت|jibayat|nif\b/i, ["tax"]],
  // Retirement is the CNR's (pension) and a life certificate is a consulate paper: neither is the CNAS card guide.
  [/كناس|cnas|casnos|كازنوس|ضمان|شفاء|chifa|allocation(?!s? touristique)|منحة عائلية/i, ["social_security"]],
  [/retraite|retire|pension|تقاعد|cnr\b|certificat de vie|life certificate|شهادة الحياة|شهادة حياة/i, ["pension"]],
  [new RegExp(PENSION_AR), ["pension"]],
  [/allocation touristique|droit de change|change (?:pour|de) voyage|devises?|منحة السفر|المنحة السياحية|حق الصرف|euros? (?:pour|de) voyage/i, ["banking"]],
  [/chômage|chomage|unemploy|بطالة|anem|minha|منحة البطالة|emploi|job|خدمة/i, ["employment"]],
  [/(?<!\p{L})[وبل]?عدل(?!\p{L})|aadl|سكن|logement|housing|lpp|lpl/iu, ["housing"]],
  [/باك|بكالوريا|\bbac\b|bem|بيام|baccalaur|universit|جامع|étudiant|student|progr[eè]s|bourse|scholar|منحة دراسية/i, ["education"]],
  [/startup|label|auto.?entrepreneur|مقاول|anae|registre de commerce|سجل تجاري|entreprise|business|nesda|angem/i, ["business"]],
  [/sonelgaz|سونلغاز|électricit|electricit|كهرباء|gaz|غاز|eau\b|water|ماء|facture|bill|فاتورة|poste|بوسطة|edahabia|ذهبية|ccp|baridi|internet|idoom|sim|arpce/i, ["utilities", "telecom", "post", "banking"]],
  [/santé|sante|health|صحة|vaccin|لقاح|médicament|medicine|دواء/i, ["health"]],
  [/hajj|حج|omra|عمرة/i, ["hajj", "general"]],
];
/** Registering a birth that happened abroad is a civil-status transcription, not a request for a 12S copy. */
const ASKS_TO_REGISTER =
  /regist\w* (?:the |a |my |our )?(?:baby'?s? |child'?s? )?birth|d[ée]clar\w* (?:la )?naissance|transcri\w* (?:l'acte de )?naissance|register\w* (?:a |my |the )?(?:newborn|new-born|new born|baby)|enregistr\w* (?:un |le |mon |notre )?(?:nouveau-n[ée]|nouveau n[ée]|b[ée]b[ée])|newborn (?:born )?(?:in|abroad)|n[ée]e? (?:à|en) .{0,40}(?:d[ée]clar|transcri|inscri)|تسجيل (?:ال)?(?:مولود|ولادة|المولود)|تسجيل مولود|(?:أسجل|اسجل|نسجل|نسجلو|نسجله|أصرح|اصرح|نصرح|نصرحو|التصريح ب)\s*(?:ب)?(?:ال)?(?:مولود\w*|ولد\w*|ابن\w*|بنت\w*|طفل\w*)|ns[ae]jj?el(?:o|ou)? (?:wlidi|weldi|bnti|ouldi|el ?mouloud|lmouloud)|ns[ae]jj?el (?:l)?(?:mouloud|bebe)|(?:مولودي|ولدي|ابني|بنتي|ابنتي|طفلي)[^.\n]{0,30}(?:تزاد|زاد|ولد)[^.\n]{0,40}(?:نسجل|أسجل|اسجل|نصرح|أصرح|تسجيل)/i;
const SAYS_BORN_ABROAD = /(?:baby|child|son|daughter) (?:was )?born (?:in|abroad)|(?:مولودي|ولدي|ابني|بنتي|ابنتي|طفلي)[^.\n]{0,25}(?:تزاد|زاد|ولد|مولود)[^.\n]{0,6}(?:في|ف|ب)|(?:مولودي|ولدي)[^.\n]{0,10}المولود[^.\n]{0,6}(?:في|ف|ب)|(?:wlidi|weldi|bnti)[^.\n]{0,15}(?:zad|ouled|wled)[^.\n]{0,8}(?:f|fi|en)\b/i;
const OTHER_SERVICES = new Set(["passport", "cni", "nationality", "consular_registration", "consular_visa", "national_service", "social_security"]);
const namesOtherService = (text: string) => TOPIC_RULES.some(([re, topics]) => topics.some((t) => OTHER_SERVICES.has(t)) && re.test(text));
/** "My son was born in France" asks for the birth to be recorded, unless it goes on to ask for something else. */
export const BIRTH_REGISTRATION = {
  test: (text: string) => ASKS_TO_REGISTER.test(text) || (SAYS_BORN_ABROAD.test(text) && !namesOtherService(text)),
};

export function questionTopics(text: string): string[] {
  const out = new Set<string>();
  for (const [re, topics] of TOPIC_RULES) if (re.test(text)) topics.forEach((t) => out.add(t));
  // A birth to record names no document ("my son was born in France").
  if (BIRTH_REGISTRATION.test(text)) out.add("civil_status");
  return [...out];
}
