import type { Locale } from "@/lib/i18n";

/**
 * /legal: legal notice (mentions légales), privacy and terms. Same keys in every language (tests/site.test.ts).
 * The publisher is IXL Consulting (www.ixlconsulting.tech); contact is support@ixlconsulting.tech or the form on the
 * About page.
 */
type Section = { title: string; body: string[] };
export interface LegalStrings {
  nav: string;
  heading: string;
  updated: string;
  notice: Section;
  privacy: Section;
  terms: Section;
  /** Shown only while a DeepSeek step is switched on (lib/primary.ts). */
  openrouter: string;
}

const HOST = "Vercel Inc., 440 N Barranca Ave #4133, Covina, CA 91723, USA (vercel.com)";

const en: LegalStrings = {
  nav: "Legal & privacy",
  heading: "Legal notice, privacy and terms",
  updated: "Last updated: 10 November 2026",
  notice: {
    title: "Legal notice",
    body: [
      "Ask Algeria (algeriagov.online) is an independent, non-commercial project. It is not affiliated with, endorsed by or run by the Algerian State, any ministry, wilaya, consulate or public body.",
      "Publisher: IXL Consulting (www.ixlconsulting.tech). Contact: support@ixlconsulting.tech or the form on the About page.",
      `Host: ${HOST}.`,
    ],
  },
  privacy: {
    title: "Privacy",
    body: [
      "What we process: the questions you ask, documents you upload for translation, ratings and comments you choose to send, and messages sent through Contact us. ID, phone, card and account numbers and emails are removed from questions before they are sent.",
      "Who processes it for us: Vercel (hosting and logs), Anthropic (writes answers and translations when you ask for them), Upstash (a 24-hour answer cache and request counters) for feedback and contact messages, a private Google spreadsheet and, for \"Is this wrong?\" reports, Upstash (stored) and Notion (a private database our reviewers use). Contact messages are also emailed to our support inbox. If you use the microphone button, your browser's own speech service (Google in Chrome, Apple in Safari) turns your voice into text; we never receive the audio.",
      "How long: written answers 24 hours; request counters 2 days, stored with a scrambled (hashed) form of your IP address; server logs as long as the host keeps them; \"Is this wrong?\" reports (your question, the answer shown, your comment and the pages cited, with emails and numbers removed) 180 days in Upstash, and the Notion copy until we have reviewed and closed it; contact messages until they have been reviewed. Uploaded documents are not stored.",
      "In your browser only: your language, where you live, and your Prepare my file details if you choose to remember them. Your current conversation is kept in that browser tab until you close it or start a new conversation, so a refresh or a language change doesn't lose it. You can clear them at any time.",
      "No ads, no tracking cookies, no selling of data. To ask what we hold about you or to have it deleted, write to us through the contact form.",
    ],
  },
  terms: {
    title: "Terms of use",
    body: [
      "Information only. Everything here is taken from official pages, which can change or disagree. It is not legal advice and it does not replace the office that handles your file.",
      "Always confirm with the official page or the office before you act. We are not responsible for decisions made from this site.",
      "Don't use the site to send personal documents of other people, to attempt abuse, or to automate requests.",
    ],
  },
  openrouter:
    "OpenRouter (openrouter.ai) routes some steps, such as understanding your question or writing an answer, to a lower-cost DeepSeek model, only through providers that keep no prompts and don't train on them. Anthropic takes over whenever that answer doesn't pass our checks. Uploaded documents always go to Anthropic.",
};

const fr: LegalStrings = {
  nav: "Mentions légales",
  heading: "Mentions légales, confidentialité et conditions",
  updated: "Dernière mise à jour : 10 novembre 2026",
  notice: {
    title: "Mentions légales",
    body: [
      "Ask Algeria (algeriagov.online) est un projet indépendant et non commercial. Il n'est ni affilié, ni approuvé, ni géré par l'État algérien, un ministère, une wilaya, un consulat ou un organisme public.",
      "Éditeur : IXL Consulting (www.ixlconsulting.tech). Contact : support@ixlconsulting.tech ou le formulaire de la page À propos.",
      `Hébergeur : ${HOST}.`,
    ],
  },
  privacy: {
    title: "Confidentialité",
    body: [
      "Ce que nous traitons : les questions posées, les documents importés pour traduction, les avis et commentaires que vous choisissez d'envoyer, et les messages envoyés via « Nous contacter ». Les numéros d'identité, de téléphone, de carte et de compte ainsi que les e-mails sont retirés des questions avant l'envoi.",
      "Sous-traitants : Vercel (hébergement et journaux), Anthropic (rédige les réponses et traductions quand vous les demandez), Upstash (cache des réponses de 24 heures et compteurs de demandes) pour les avis et messages, un tableur Google privé et, pour les signalements « Une erreur ? », Upstash (conservation) et Notion (une base privée utilisée par nos relecteurs). Les messages « Nous contacter » sont aussi envoyés par e-mail à notre adresse d'assistance. Si vous utilisez le bouton micro, le service de reconnaissance vocale de votre navigateur (Google dans Chrome, Apple dans Safari) transforme votre voix en texte ; nous ne recevons jamais l'audio.",
      "Durées : réponses rédigées 24 heures ; compteurs de demandes 2 jours, avec une forme brouillée (hachée) de votre adresse IP ; journaux du serveur selon la durée de l'hébergeur ; signalements « Une erreur ? » (votre question, la réponse affichée, votre commentaire et les pages citées, sans e-mails ni numéros) 180 jours dans Upstash, et la copie Notion jusqu'à leur examen et clôture ; messages de contact jusqu'à leur examen. Les documents importés ne sont pas conservés.",
      "Uniquement dans votre navigateur : votre langue, votre lieu de résidence et, si vous le choisissez, vos informations « Préparer mon dossier ». La conversation en cours reste dans cet onglet jusqu'à sa fermeture ou une nouvelle conversation, pour qu'un rechargement ou un changement de langue ne la perde pas. Vous pouvez les effacer à tout moment.",
      "Pas de publicité, pas de cookies de suivi, aucune revente de données. Pour savoir ce que nous détenons sur vous ou le faire supprimer, écrivez-nous via le formulaire de contact.",
    ],
  },
  terms: {
    title: "Conditions d'utilisation",
    body: [
      "Information seulement. Tout provient de pages officielles, qui peuvent changer ou se contredire. Ce n'est pas un conseil juridique et cela ne remplace pas le service qui traite votre dossier.",
      "Vérifiez toujours sur la page officielle ou auprès du service avant d'agir. Nous ne sommes pas responsables des décisions prises à partir de ce site.",
      "N'utilisez pas le site pour envoyer les documents personnels d'autres personnes, pour des abus ou pour automatiser des demandes.",
    ],
  },
  openrouter:
    "OpenRouter (openrouter.ai) transmet certaines étapes, comme la compréhension de votre question ou la rédaction d'une réponse, à un modèle DeepSeek moins coûteux, uniquement via des fournisseurs qui ne conservent pas les demandes et ne s'en servent pas pour l'entraînement. Anthropic prend le relais dès que cette réponse ne passe pas nos contrôles. Les documents importés vont toujours à Anthropic.",
};

const ar: LegalStrings = {
  nav: "إشعار قانوني وخصوصية",
  heading: "الإشعار القانوني والخصوصية وشروط الاستخدام",
  updated: "آخر تحديث: 10 نوفمبر 2026",
  notice: {
    title: "إشعار قانوني",
    body: [
      "‏Ask Algeria ‏(algeriagov.online) مشروع مستقل وغير تجاري، ولا علاقة له بالدولة الجزائرية أو أي وزارة أو ولاية أو قنصلية أو هيئة عمومية، ولا تعتمده ولا تديره.",
      "الناشر: ‏IXL Consulting ‏(www.ixlconsulting.tech). التواصل: ‏support@ixlconsulting.tech ‏أو عبر الاستمارة في صفحة «حول الخدمة».",
      `المستضيف: ${HOST}.`,
    ],
  },
  privacy: {
    title: "الخصوصية",
    body: [
      "ما نعالجه: الأسئلة التي تطرحها، والوثائق التي تحمّلها للترجمة، والتقييمات والتعليقات التي تختار إرسالها، والرسائل المرسلة عبر «اتصل بنا». تُحذف أرقام التعريف والهاتف والبطاقات والحسابات وعناوين البريد من الأسئلة قبل إرسالها.",
      "من يعالجها لحسابنا: Vercel (الاستضافة والسجلات)، وAnthropic (تكتب الإجابات والترجمات عند طلبها)، وUpstash (ذاكرة مؤقتة للإجابات لمدة 24 ساعة وعدّادات الطلبات)، وجدول Google خاص للتقييمات والرسائل، وبالنسبة إلى بلاغات «هل في هذا خطأ؟» Upstash (للحفظ) وNotion (قاعدة بيانات خاصة يستخدمها مراجعونا). وتُرسَل رسائل «اتصل بنا» أيضًا إلى بريد الدعم الخاص بنا. إذا استخدمت زر الميكروفون، تحوّل خدمة التعرّف على الكلام في متصفحك (Google في Chrome، وApple في Safari) صوتك إلى نص؛ ولا نتلقى التسجيل الصوتي أبدًا.",
      "المدة: الإجابات المكتوبة 24 ساعة؛ عدّادات الطلبات يومان بصيغة مشفّرة (hash) من عنوان IP؛ سجلات الخادم حسب مدة المستضيف؛ بلاغات «هل في هذا خطأ؟» (سؤالك والإجابة المعروضة وتعليقك والصفحات المذكورة، بعد حذف البريد والأرقام) 180 يومًا في Upstash، ونسخة Notion إلى حين مراجعتها وإغلاقها؛ ورسائل «اتصل بنا» إلى حين مراجعتها. لا تُحفظ الوثائق المحمّلة.",
      "في متصفحك فقط: لغتك ومكان إقامتك، ومعلومات «تحضير ملفي» إن اخترت حفظها. وتبقى المحادثة الجارية في علامة التبويب هذه حتى تغلقها أو تبدأ محادثة جديدة، حتى لا تضيع عند إعادة التحميل أو تغيير اللغة. ويمكنك مسحها متى شئت.",
      "لا إعلانات ولا ملفات تعريف للتتبع ولا بيع للبيانات. لمعرفة ما نحتفظ به عنك أو لحذفه، راسلنا عبر استمارة الاتصال.",
    ],
  },
  terms: {
    title: "شروط الاستخدام",
    body: [
      "للإعلام فقط. كل ما هنا مأخوذ من صفحات رسمية قد تتغيّر أو تختلف فيما بينها. ليس استشارة قانونية ولا يغني عن الإدارة التي تعالج ملفك.",
      "تحقّق دائمًا من الصفحة الرسمية أو من الإدارة قبل أي خطوة. لسنا مسؤولين عن القرارات المتخذة اعتمادًا على هذا الموقع.",
      "لا تستعمل الموقع لإرسال وثائق شخصية لغيرك، أو لإساءة الاستخدام، أو لأتمتة الطلبات.",
    ],
  },
  openrouter:
    "تحوّل خدمة OpenRouter (openrouter.ai) بعض الخطوات، مثل فهم سؤالك أو كتابة الإجابة، إلى نموذج DeepSeek أقل تكلفة، وذلك فقط عبر مزوّدين لا يحتفظون بالطلبات ولا يستخدمونها للتدريب. وتتولى Anthropic الإجابة كلما لم تجتز تلك الإجابة فحوصنا. أما الوثائق المحمَّلة فتُرسَل دائمًا إلى Anthropic.",
};

const dz: LegalStrings = {
  nav: "القانوني والخصوصية",
  heading: "الإشعار القانوني، الخصوصية وشروط الاستعمال",
  updated: "آخر تحديث: 10 نوفمبر 2026",
  notice: {
    title: "الإشعار القانوني",
    body: [
      "‏Ask Algeria ‏(algeriagov.online) مشروع مستقل وماشي تجاري. ما عندو حتى علاقة بالدولة الجزائرية، ولا وزارة، ولا ولاية، ولا قنصلية، ولا هيئة عمومية.",
      "الناشر: ‏IXL Consulting ‏(www.ixlconsulting.tech). التواصل: ‏support@ixlconsulting.tech ‏ولا من الاستمارة في صفحة «شكون حنا».",
      `المستضيف: ${HOST}.`,
    ],
  },
  privacy: {
    title: "الخصوصية",
    body: [
      "واش نعالجو: الأسئلة لي تسقسيها، الوثائق لي تحمّلها للترجمة، الرأي والتعليقات لي تختار تبعثهم، والرسائل لي تبعثها من «تواصل معانا». نمرو البطاقة، التيليفون، الكارطة، الحساب والإيمايل يتنحّاو من الأسئلة قبل ما يتبعثو.",
      "شكون يعالجها معانا: Vercel (الاستضافة والسجلات)، Anthropic (تكتب الأجوبة والترجمات كي تطلبهم)، Upstash (ذاكرة للأجوبة 24 ساعة وعدّادات الطلبات)، وجدول Google خاص للرأي والرسائل، وبالنسبة لبلاغات «واش هذا غالط؟» Upstash (للحفظ) وNotion (قاعدة بيانات خاصة يستعملوها المراجعين تاعنا). والرسائل تاع «تواصل معانا» تتبعث تاني للإيمايل تاع الدعم تاعنا. إذا استعملت زر الميكرو، الخدمة تاع المتصفح (Google في Chrome، وApple في Safari) تحوّل صوتك لكتابة؛ وحنا ما يوصلناش الصوت.",
      "قداش: الأجوبة المكتوبة 24 ساعة؛ عدّادات الطلبات يومين بنسخة مشفّرة (hash) من الـIP تاعك؛ سجلات السيرفور حسب المستضيف؛ بلاغات «واش هذا غالط؟» (سؤالك والجواب لي ظهر وتعليقك والصفحات لي ذكرناهم، بعد ما نحذفو الإيمايل والأرقام) 180 يوم في Upstash، ونسخة Notion حتى نراجعوها ونسدوها؛ والرسائل حتى نقراوها. الوثائق لي تحمّلها ما تتحفظش.",
      "في البراوزر تاعك برك: اللغة، وين ساكن، والمعلومات تاع «وجّد الدوسي تاعي» إذا حبيت تحفظها. والمحادثة لي راك فيها تبقى في هاد الأونغليه حتى تسكّرو ولا تبدا محادثة جديدة، باش ما تضيعش كي تعاود تحمّل الصفحة ولا تبدّل اللغة. تقدر تمسحهم وقتما حبيت.",
      "لا إشهار، لا كوكيز تاع التتبع، وما نبيعوش البيانات. باش تعرف واش عندنا عليك ولا باش نمسحوه، اكتبلنا من استمارة التواصل.",
    ],
  },
  terms: {
    title: "شروط الاستعمال",
    body: [
      "للمعلومة برك. كلش هنا جاي من صفحات رسمية تقدر تتبدّل ولا تختلف بيناتها. ماشي نصيحة قانونية وما تعوضش الإدارة لي تعالج الدوسي تاعك.",
      "ديما تأكد من الصفحة الرسمية ولا من الإدارة قبل ما تدير أي حاجة. حنا ماشي مسؤولين على القرارات لي تتدار من هاد السيت.",
      "ما تستعملش السيت باش تبعث وراق شخصية تاع ناس آخرين، ولا باش تتلاعب، ولا باش تأتمت الطلبات.",
    ],
  },
  openrouter:
    "OpenRouter (openrouter.ai) يبعث شوية خطوات، كيما فهم السؤال تاعك ولا كتابة الجواب، لموديل DeepSeek أرخص، غير عبر مزوّدين ما يحتفظوش بالطلبات وما يستعملوهمش للتدريب. وكي ما يفوتش الجواب الفحص تاعنا، Anthropic هي لي تجاوب. والوثائق لي تحمّلها ديما تروح لـAnthropic.",
};

export const LEGAL_STRINGS: Record<Locale, LegalStrings> = { en, fr, ar, dz };
