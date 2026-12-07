import type { Guide } from "./index";

const ID_CARD = "interieur-gov-dz-2024-02-29-carte-nationale-didentite-2";

export const GUIDE: Guide = {
  title: {
    en: "Biometric national ID card (CNIBE)",
    fr: "Carte nationale d’identité biométrique (CNIBE)",
    ar: "بطاقة التعريف الوطنية البيومترية",
    dz: "كارطة التعريف الوطنية البيومترية",
  },
  lead: {
    en: "Where to apply and what to bring for a first card or renewal.",
    fr: "Où déposer le dossier et quelles pièces fournir pour une première carte ou un renouvellement.",
    ar: "مكان إيداع الملف والوثائق المطلوبة عند طلب البطاقة لأول مرة أو تجديدها.",
    dz: "وين تدي الدوسي والوراق اللي تجيبهم باش تخرج الكارطة أول مرة ولا تجدّدها.",
  },
  portals: [{
    url: "https://passeport.interieur.gov.dz/",
    label: {
      en: "Ministry of the Interior’s biometric documents portal",
      fr: "Portail des documents biométriques du ministère de l’Intérieur",
      ar: "بوابة الوثائق البيومترية لوزارة الداخلية",
      dz: "بوابة الوثائق البيومترية تاع وزارة الداخلية",
    },
  }],
  sections: [{
    id: "in-algeria-and-abroad",
    title: {
      en: "How to apply for an ID card",
      fr: "Demander une carte d’identité",
      ar: "طلب بطاقة التعريف",
      dz: "كيفاش تطلب كارطة التعريف",
    },
    points: [
      { cites: [ID_CARD], text: {
        en: "In Algeria, apply at a commune in your wilaya of residence. Abroad, apply through the Algerian embassy or consulate that serves your address.",
        fr: "En Algérie, déposez le dossier dans une commune de votre wilaya de résidence. À l’étranger, adressez-vous au poste diplomatique ou consulaire algérien dont dépend votre adresse.",
        ar: "في الجزائر، أودع الملف لدى إحدى بلديات ولاية إقامتك. في الخارج، توجّه إلى الممثلية الدبلوماسية أو القنصلية الجزائرية التي يقع عنوانك ضمن دائرتها.",
        dz: "في الدزاير دّي الدوسي لبلدية في الولاية اللي تسكن فيها. في الغربة روح للسفارة ولا القنصلية الجزائرية اللي تابع ليها عنوانك.",
      } },
      { cites: [ID_CARD], text: {
        en: "For a first card, bring the signed form, two identical recent colour photos with a white background, and a valid residence certificate in Algeria or a valid consular registration card abroad. If you hold neither a biometric ID card nor a biometric passport, bring an Algerian nationality certificate.",
        fr: "Pour une première carte, joignez le formulaire signé, deux photos récentes identiques en couleur sur fond blanc, et un certificat de résidence valide en Algérie ou une carte consulaire valide à l’étranger. Sans carte ou passeport biométrique, joignez un certificat de nationalité algérienne.",
        ar: "للطلب الأول، أحضر الاستمارة الموقّعة وصورتين حديثتين متماثلتين بالألوان على خلفية بيضاء، وشهادة إقامة سارية في الجزائر أو بطاقة تسجيل قنصلي سارية في الخارج. إذا لم تكن لديك بطاقة تعريف بيومترية أو جواز بيومتري، فأحضر شهادة الجنسية الجزائرية.",
        dz: "أول مرة جيب الاستمارة ممضية وزوج تصاور جداد كيف كيف بالألوان وخلفية بيضا، وشهادة إقامة صالحة في الدزاير ولا كارطة قنصلية صالحة في الغربة. إذا ما عندك لا كارطة تعريف بيومترية لا باسبور بيومتري، جيب شهادة الجنسية الجزائرية.",
      } },
      { cites: [ID_CARD], text: {
        en: "The card is valid for 10 years for adults and five years for minors. You can apply to renew it during the three months before expiry.",
        fr: "La carte est valable dix ans pour les majeurs et cinq ans pour les mineurs. Vous pouvez demander son renouvellement dans les trois mois qui précèdent son expiration.",
        ar: "صلاحية البطاقة عشر سنوات للبالغين وخمس سنوات للقُصّر. يمكنك طلب تجديدها خلال الأشهر الثلاثة التي تسبق انتهاء صلاحيتها.",
        dz: "الكارطة صالحة عشر سنين للكبار وخمس سنين للصغار. تقدر تطلب التجديد في الثلاث شهور اللي قبل ما تكمل الصلاحية.",
      } },
    ],
  }],
  fees: [],
};
