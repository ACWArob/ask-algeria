import type { Locale } from "@/lib/i18n";

/**
 * "Changed in 2026" notices shown at the top of a guide. Every statement here was read on a primary page on
 * 2026-12-13 (checked against the Hague Conference's status table and competent-authority page for Algeria, the
 * Ministry of Foreign Affairs' T@SDIK and legalisation pages and its apostille notice, and each consulate's own
 * passport page or notice). Where official pages disagree, the notice says so instead of choosing a figure.
 * Dates and amounts that only the press reported are left out on purpose.
 */
type L = Record<Locale, string>;
export interface GuideNotice {
  id: string;
  title: L;
  text: L;
  links: { label: L; url: string }[];
}

const APOSTILLE: GuideNotice = {
  id: "apostille-2026",
  title: { en: "Changed in 2026: apostille and legalisation", fr: "Nouveau en 2026 : apostille et légalisation", ar: "تغيير في 2026: الأبوستيل والتصديق", dz: "جديد في 2026: الأبوستيل والتصديق" },
  text: {
    en: "Since 9 July 2026 Algeria is party to the Hague Apostille Convention. For a document going to another member country, the Algerian authority that issued it can add an apostille instead of consular legalisation. Who issues it depends on the document: civil-status documents at the daïra (all daïras in the wilaya of Algiers, the main daïra of the other wilayas); court, criminal-record and nationality documents at the Procureur Général's office of the Court of Appeal; university diplomas at the university or the Ministry of Higher Education; school and baccalauréat documents at the wilaya Education Directorate. It does not work everywhere: Germany, Austria and Greece objected to Algeria's accession, and non-member countries are not covered, so classic legalisation (T@SDIK through Algérie Poste, or the Ministry of Foreign Affairs) still applies for them. The Ministry of Foreign Affairs says documents for France are exempt from legalisation under the 1962 Algerian-French judicial protocol. Ask the office that will receive your document which procedure it expects, and read the official pages before paying for anything.",
    fr: "Depuis le 9 juillet 2026, l'Algérie est partie à la Convention de La Haye sur l'apostille. Pour un document destiné à un autre pays membre, l'autorité algérienne qui l'a délivré peut apposer une apostille au lieu de la légalisation consulaire. L'autorité dépend du document : actes d'état civil à la daïra (toutes les daïras de la wilaya d'Alger, la daïra chef-lieu des autres wilayas) ; documents judiciaires, casier judiciaire et certificat de nationalité au parquet général de la cour d'appel ; diplômes universitaires à l'université ou au ministère de l'Enseignement supérieur ; documents scolaires et du baccalauréat à la direction de l'éducation de la wilaya. Cela ne vaut pas partout : l'Allemagne, l'Autriche et la Grèce se sont opposées à l'adhésion de l'Algérie, et les pays non membres ne sont pas couverts ; la légalisation classique (T@SDIK via Algérie Poste, ou le ministère des Affaires étrangères) s'applique donc encore pour eux. Le ministère des Affaires étrangères indique que les documents destinés à la France sont dispensés de légalisation en vertu du protocole judiciaire algéro-français de 1962. Demandez à l'organisme qui recevra votre document quelle procédure il attend, et lisez les pages officielles avant de payer quoi que ce soit.",
    ar: "منذ 9 يوليو 2026 أصبحت الجزائر طرفًا في اتفاقية لاهاي الخاصة بالأبوستيل. وبالنسبة إلى وثيقة موجهة إلى بلد عضو آخر، يمكن للسلطة الجزائرية التي أصدرتها أن تضع عليها الأبوستيل بدل التصديق القنصلي. وتختلف الجهة المختصة بحسب الوثيقة: وثائق الحالة المدنية لدى الدائرة (كل دوائر ولاية الجزائر والدائرة مقر الولاية في بقية الولايات)؛ والوثائق القضائية وصحيفة السوابق القضائية وشهادة الجنسية لدى النيابة العامة بمجلس القضاء؛ والشهادات الجامعية لدى الجامعة أو وزارة التعليم العالي؛ والوثائق المدرسية ووثائق البكالوريا لدى مديرية التربية بالولاية. وهذا لا ينطبق في كل مكان: اعترضت ألمانيا والنمسا واليونان على انضمام الجزائر، والدول غير الأعضاء غير مشمولة، لذلك يبقى التصديق التقليدي (تصديق عبر بريد الجزائر أو وزارة الشؤون الخارجية) ساريًا بالنسبة إليها. وتذكر وزارة الشؤون الخارجية أن الوثائق الموجهة إلى فرنسا معفاة من التصديق بموجب البروتوكول القضائي الجزائري الفرنسي لسنة 1962. اسأل الجهة التي ستتلقى وثيقتك عن الإجراء الذي تطلبه، واقرأ الصفحات الرسمية قبل دفع أي مبلغ.",
    dz: "من 9 جويلية 2026 الجزائر ولات طرف في اتفاقية لاهاي تاع الأبوستيل. للوثيقة اللي رايحة لبلاد عضو، السلطة الجزائرية اللي خرجتها تقدر تحط عليها الأبوستيل بدل التصديق القنصلي. الجهة تختلف على حسب الوثيقة: وراق الحالة المدنية في الدائرة (كل دوايير ولاية الجزائر والدائرة تاع مقر الولاية في الولايات لخرين)؛ الوثائق القضائية والسوابق وشهادة الجنسية عند النيابة العامة تاع مجلس القضاء؛ الشهادات الجامعية في الجامعة ولا وزارة التعليم العالي؛ وراق المدرسة والباك في مديرية التربية تاع الولاية. ماشي يمشي في كل بلاد: ألمانيا والنمسا واليونان عارضو دخول الجزائر، والبلدان اللي ماشي أعضاء ما يدخلوش، يعني التصديق القديم (T@SDIK عبر بريد الجزائر ولا وزارة الخارجية) مازال خاصو يتدار فيهم. وزارة الخارجية تقول الوثائق اللي رايحة لفرنسا معفية من التصديق بمقتضى البروتوكول القضائي الجزائري الفرنسي تاع 1962. سقسي الجهة اللي تستقبل وثيقتك واش من إجراء تحب، واقرا الصفحات الرسمية قبل ما تخلص أي حاجة.",
  },
  links: [
    { label: { en: "Apostille platform (apostille.gov.dz)", fr: "Plateforme apostille (apostille.gov.dz)", ar: "منصة الأبوستيل (apostille.gov.dz)", dz: "منصة الأبوستيل (apostille.gov.dz)" }, url: "https://apostille.gov.dz/" },
    { label: { en: "Algeria's competent authorities (Hague Conference)", fr: "Autorités compétentes de l'Algérie (Conférence de La Haye)", ar: "السلطات المختصة في الجزائر (مؤتمر لاهاي)", dz: "السلطات المختصة في الجزائر (مؤتمر لاهاي)" }, url: "https://www.hcch.net/en/states/authorities/details3/?aid=1238" },
    { label: { en: "Objections to Algeria's accession (Hague Conference)", fr: "Objections à l'adhésion de l'Algérie (Conférence de La Haye)", ar: "الاعتراضات على انضمام الجزائر (مؤتمر لاهاي)", dz: "الاعتراضات على دخول الجزائر (مؤتمر لاهاي)" }, url: "https://www.hcch.net/en/instruments/conventions/status-table/notifications/?csid=1555&disp=type" },
    { label: { en: "T@SDIK service (Ministry of Foreign Affairs)", fr: "Service T@SDIK (ministère des Affaires étrangères)", ar: "خدمة T@SDIK (وزارة الشؤون الخارجية)", dz: "خدمة T@SDIK (وزارة الشؤون الخارجية)" }, url: "https://www.mfa.gov.dz/services-for-algerians/service-tsdik" },
  ],
};

const PASSPORT: GuideNotice = {
  id: "passport-2026",
  title: { en: "Changed in 2026: consulate fees and remote renewal", fr: "Nouveau en 2026 : tarifs consulaires et renouvellement à distance", ar: "تغيير في 2026: رسوم القنصليات والتجديد عن بُعد", dz: "جديد في 2026: سومات القنصليات والتجديد عن بُعد" },
  text: {
    en: "Passport stamp duty at consulates was reduced in November 2026 and the new rate card is not yet on every consulate's page: some pages still show the old amounts. The fee table below gives an amount only where the consulate's own page states it (checked 13 December 2026), and says so where pages disagree. Remote renewal: the Ministry of the Interior has announced an online passport-renewal service for Algerians abroad, first at the Paris consulate; whether it is open at your consulate is not confirmed here, so check your consulate's page and the Ministry's biometric-documents portal. Dual nationals: the Paris consulate's visa page announces exceptional entry and exit facilitations for dual nationals until 31 December 2026; read its conditions there and check whether they were extended.",
    fr: "Les droits de timbre des passeports dans les consulats ont été réduits en novembre 2026 et le nouveau barème n'est pas encore sur toutes les pages des consulats : certaines affichent toujours les anciens montants. Le tableau des tarifs ci-dessous n'indique un montant que si la page du consulat lui-même le donne (vérifié le 13 décembre 2026), et le signale quand les pages se contredisent. Renouvellement à distance : le ministère de l'Intérieur a annoncé un service en ligne de renouvellement du passeport pour les Algériens à l'étranger, d'abord au consulat de Paris ; son ouverture dans votre consulat n'est pas confirmée ici : consultez la page de votre consulat et le portail des documents biométriques du ministère. Binationaux : la page visas du consulat de Paris annonce des facilitations exceptionnelles d'entrée et de sortie pour les binationaux jusqu'au 31 décembre 2026 ; lisez-y les conditions et vérifiez si elles ont été prolongées.",
    ar: "خُفّضت رسوم الطابع الخاصة بجوازات السفر في القنصليات في نوفمبر 2026، ولم يظهر الجدول الجديد بعد في صفحة كل قنصلية، فبعض الصفحات ما زالت تعرض المبالغ القديمة. ولا يذكر جدول الرسوم أدناه مبلغًا إلا حيث تذكره صفحة القنصلية نفسها (تحققنا في 13 ديسمبر 2026)، وينبّه حيث تتعارض الصفحات. التجديد عن بُعد: أعلنت وزارة الداخلية عن خدمة إلكترونية لتجديد جواز السفر للجزائريين في الخارج، بدأت بالقنصلية العامة في باريس؛ ولم نتأكد هنا من توفرها في قنصليتك، فراجع صفحة قنصليتك وبوابة الوثائق البيومترية التابعة للوزارة. مزدوجو الجنسية: تعلن صفحة التأشيرات بقنصلية باريس تسهيلات استثنائية للدخول والخروج لمزدوجي الجنسية إلى غاية 31 ديسمبر 2026؛ اقرأ شروطها هناك وتحقق مما إذا مُدّدت.",
    dz: "الطابع تاع الباسبورات في القنصليات نقص في نوفمبر 2026 والجدول الجديد مازال ماشي في صفحة كل قنصلية: بعض الصفحات مازال فيها المبالغ القديمة. جدول السومات لتحت يكتب المبلغ غير كي تكتبو صفحة القنصلية نفسها (تأكدنا في 13 ديسمبر 2026)، ويقول كي الصفحات ما تتفقش. التجديد عن بُعد: وزارة الداخلية أعلنت على خدمة أونلاين لتجديد الباسبور للدزيريين في الغربة، بدات في قنصلية باريس؛ ما تأكدناش هنا إذا هي حاضرة في قنصليتك، شوف صفحة قنصليتك وبوابة الوثائق البيومترية تاع الوزارة. مزدوجي الجنسية: صفحة الفيزا تاع قنصلية باريس تعلن تسهيلات استثنائية للدخول والخروج لمزدوجي الجنسية حتى 31 ديسمبر 2026؛ اقرا الشروط تاعها هناك وشوف إذا مددوها.",
  },
  links: [
    { label: { en: "Biometric documents portal (Ministry of the Interior)", fr: "Portail des documents biométriques (ministère de l'Intérieur)", ar: "بوابة الوثائق البيومترية (وزارة الداخلية)", dz: "بوابة الوثائق البيومترية (وزارة الداخلية)" }, url: "https://biometric-documents.interieur.gov.dz/home" },
    { label: { en: "Paris consulate: passport page", fr: "Consulat de Paris : page passeport", ar: "قنصلية باريس: صفحة جواز السفر", dz: "قنصلية باريس: صفحة الباسبور" }, url: "https://consulat-paris-algerie.fr/les-principales-missions-dun-consulat/passeport/" },
    { label: { en: "Paris consulate: visas and dual nationals", fr: "Consulat de Paris : visas et binationaux", ar: "قنصلية باريس: التأشيرات ومزدوجو الجنسية", dz: "قنصلية باريس: الفيزا ومزدوجي الجنسية" }, url: "https://consulat-paris-algerie.fr/?s=binationaux" },
    { label: { en: "New York consulate: new stamp duty rates (21 Nov 2026)", fr: "Consulat de New York : nouveaux droits de timbre (21 nov. 2026)", ar: "قنصلية نيويورك: رسوم الطابع الجديدة (21 نوفمبر 2026)", dz: "قنصلية نيويورك: الطابع الجديد (21 نوفمبر 2026)" }, url: "https://algeria-cgny.org/notice-%d8%a5%d8%b9%d9%84%d8%a7%d9%86/" },
  ],
};

/** Notices by guide slug (/services/<slug>). */
export const NOTICES: Record<string, GuideNotice[]> = {
  passport: [PASSPORT],
  "birth-12s": [APOSTILLE],
  "civil-status": [APOSTILLE],
  "criminal-record": [APOSTILLE],
  nationality: [APOSTILLE],
};
