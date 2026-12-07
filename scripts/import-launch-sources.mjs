#!/usr/bin/env node
// Import the official sources reviewed on December 6, 2026. Reruns preserve the review date.
import { readFileSync, writeFileSync } from "node:fs";

const corpusPath = new URL("../data/corpus.json", import.meta.url);
const sourcesPath = new URL("../data/sources.json", import.meta.url);
const finance = "https://douane.gov.dz/IMG/pdf/loi_de_finance_2026.pdf";
const records = [
  {
    id: "douane-finance-2026-ccr-vehicle",
    title: "Douanes : véhicule et certificat de changement de résidence (CCR), loi de finances 2026",
    url: "https://www.joradp.dz/FTP/JO-FRANCAIS/2025/F2025088.pdf#page=66", lang: "fr", topic: "driving_vehicle",
    text: "L’article 127 de la loi de finances pour 2026 modifie l’article 202 du code des douanes sur le retour définitif en Algérie. Un véhicule éligible au certificat de changement de résidence (CCR) peut être neuf ou avoir moins de cinq ans à son entrée dans le territoire douanier. Le texte vise un véhicule de tourisme électrique, essence ou hybride essence-électrique, jusqu’à 1 800 cm³, un utilitaire de même motorisation jusqu’à 5,950 tonnes en charge, ou un deux-roues soumis à immatriculation.",
  },
  {
    id: "cleiss-france-algerie-pension",
    title: "Convention France–Algérie de sécurité sociale : pension de retraite et survivants",
    url: "https://www.cleiss.fr/docs/textes/conv_algerie.html", lang: "fr", topic: "social_security",
    text: "Selon la présentation par le Cleiss des articles 26 à 34 de la convention franco-algérienne de sécurité sociale, chaque État paie les périodes d’assurance relevant de sa législation. Des périodes d’assurance accomplies dans l’autre État peuvent être retenues si nécessaire à la liquidation. La convention prévoit aussi l’exportation des pensions et applique les règles de liquidation des pensions personnelles aux pensions de survivants.",
  },
  {
    id: "consulat-toulouse-life-certificate",
    title: "Certificat de vie-protection — Consulat d’Algérie à Toulouse",
    url: "https://consulat-toulouse-algerie.fr/etat-civil/certificat-vie-protection/", lang: "fr", topic: "civil_status",
    text: "Le consulat d’Algérie à Toulouse exige la présence de l’intéressé pour le certificat de vie-protection. Le demandeur apporte sa carte d’immatriculation consulaire, ainsi que son livret de famille ou une copie intégrale de son acte de naissance.",
  },
  {
    id: "cgmontreal-birth-transcription",
    title: "Transcription de naissance — Consulat général d’Algérie à Montréal",
    url: "https://cgmontreal.mfa.gov.dz/fr/consular-services/civil-status-1/ranscription-of-civil-records", lang: "fr", topic: "civil_status",
    text: "Le service d’état civil du consulat de Montréal transcrit les actes de naissance établis dans sa circonscription. Pour une naissance, le consulat demande le formulaire, les actes 12S ou passeports biométriques des parents, le livret de famille s’il y a lieu, ainsi que l’original et une copie de l’acte de naissance intégral délivré par l’autorité locale. Un simple certificat de naissance ne remplace pas la copie intégrale.",
  },
  {
    id: "cgdubai-power-of-attorney",
    title: "Power of attorney (procuration) — Consulate General of Algeria in Dubai",
    url: "https://cgdubai.mfa.gov.dz/consular-services/others-services", lang: "en", topic: "legalization",
    text: "The Algerian consulate’s services page explains how Algerian citizens in its district can grant power of attorney to a person in Algeria. The applicant attends in person with the completed form and signs it before the consular officer.",
  },
  {
    id: "consulat-paris-rapatriement-deces",
    title: "Décès et rapatriement : autorisation de transfert de corps du consulat d’Algérie à Paris",
    url: "https://consulat-paris-algerie.fr/autorisation-transfert-corps/", lang: "fr", topic: "civil_status",
    text: "Le consulat général à Paris délivre une autorisation pour transférer en Algérie la dépouille d’un ressortissant décédé dans sa circonscription en vue de son inhumation. Le consulat doit pouvoir confirmer l’identité et la nationalité algérienne du défunt. En l’absence de famille en France, le consulat indique qu’il peut prendre en charge les démarches si le défunt dispose d’un compte bancaire suffisamment approvisionné.",
  },
  {
    id: "consulat-paris-transcription-naissance",
    title: "Transcription de naissance à l’étranger et acte 12S — Consulat général d’Algérie à Paris",
    url: "https://consulat-paris-algerie.fr/etat-civil/acte-naissance-12s/", lang: "fr", topic: "civil_status",
    text: "Le consulat de Paris distingue les personnes nées en Algérie de celles nées dans sa circonscription. Pour une naissance non encore inscrite sur les registres algériens, le service de l’état civil doit d’abord transcrire l’acte de naissance avant d’établir le 12S. L’acte 12S est nécessaire à l’établissement du passeport biométrique.",
  },
  {
    id: "onpo-inscription-hajj",
    title: "التسجيل في قرعة الحج ومسار الحاج — الديوان الوطني للحج والعمرة",
    url: "https://onpo.dz/?page_id=3063", lang: "ar", topic: "general",
    text: "يعرض الديوان الوطني للحج والعمرة مراحل الحج، بداية من التسجيل في القرعة. ويستخدم الحاج البوابة الجزائرية للحج أو تطبيقها لحجز رحلة السفر عبر اختيار التاريخ والمطار المتاحين. وتتيح البوابة أيضاً حجز الإقامة بمكة وطباعة وثائق الحج.",
  },
  {
    id: "interieur-hadj-1448-2027",
    title: "Inscription au tirage au sort du Hadj 1448 H / 2027 — ministère de l’Intérieur",
    url: "https://interieur.gov.dz/2026/07/07/communique-2/", lang: "fr", topic: "general",
    text: "Le communiqué du ministère de l’Intérieur annonçait les inscriptions au tirage au sort du Hadj 1448 H / 2027 du 8 juillet au 2 août 2026. Ces dates correspondent à cette campagne et sont passées. Le communiqué présente les conditions applicables à cette campagne.",
  },
  {
    id: "joradp-aadl3-versements",
    title: "AADL 3 : paiement de la première tranche et échéancier location-vente (décret 24-203)",
    url: "https://www.joradp.dz/FTP/JO-FRANCAIS/2024/F2024043.pdf#page=16", lang: "fr", topic: "housing",
    text: "Le décret exécutif n° 24-203 fixe un apport initial de 38 % du prix du logement en location-vente. La première tranche de 10 % suit l’acceptation provisoire du dossier. Quatre tranches de 7 % suivent aux étapes des fondations, du gros œuvre, de la fin des travaux secondaires et de viabilisation, puis de la signature du contrat avec remise des clés.",
  },
  {
    id: "joradp-allocation-chomage-2026",
    title: "Allocation chômage ANEM : montant et renouvellement — Journal officiel 2026",
    url: "https://www.joradp.dz/FTP/JO-FRANCAIS/2026/F2026006.pdf#page=25", lang: "fr", topic: "employment",
    text: "Le décret publié au Journal officiel n° 6 de 2026 fixe l’allocation chômage à 18 000 DA par mois. Le versement dure une année et ne peut être renouvelé qu’une fois, sous réserve de respecter les obligations prévues par l’article 4 du décret. Une personne orientée vers une formation continue à percevoir l’allocation pendant cette formation dans les conditions du décret.",
  },
  {
    id: "mtess-wassit-demandeur-emploi",
    title: "Wassit Online ANEM : inscription du demandeur d’emploi — ministère du Travail",
    url: "https://www.mtess.gov.dz/fr/services-en-ligne-covid-19/", lang: "fr", topic: "employment",
    text: "Le ministère du Travail oriente les demandeurs d’emploi vers la plateforme Wassit Online de l’Agence nationale de l’emploi. La plateforme donne accès à l’inscription des demandeurs d’emploi et à la consultation des offres. Le portail de l’ANEM est https://wassitonline.anem.dz/.",
  },
  {
    id: "douane-finance-2026-currency",
    title: "Douanes : déclaration de devises des voyageurs à l’entrée et à la sortie (loi de finances 2026)",
    url: finance + "#page=67", lang: "fr", topic: "tax",
    text: "L’article 129 de la loi de finances pour 2026 impose la déclaration aux douanes des montants supérieurs à 1 000 euros ou leur équivalent en devises, à l’entrée et à la sortie d’Algérie. La règle s’étend notamment aux espèces, à certains titres au porteur et aux métaux ou pierres précieux. À la sortie, un non-résident doit présenter les justificatifs des opérations de change effectuées en Algérie sur les sommes déclarées à l’entrée.",
  },
  {
    id: "douane-voyageurs-bagages",
    title: "Douanes : bagages et effets personnels des voyageurs",
    url: "https://www.douane.gov.dz/IMG/pdf/depliant_se_2024_infos_fr.pdf#page=2", lang: "fr", topic: "tax",
    text: "La brochure 2024 des douanes distingue les effets à usage personnel ou familial des marchandises commerciales. Elle décrit les franchises à l’entrée pour plusieurs catégories de bagages et l’admission temporaire d’effets personnels pour les visiteurs non résidents, sur demande et avec engagement de réexportation.",
  },
  {
    id: "mdn-national-service-overview-ar",
    title: "مدة الخدمة الوطنية والسن القانوني — وزارة الدفاع الوطني",
    url: "https://www.mdn.dz/site_principal/sommaire/service/presentation_ar.php", lang: "ar", topic: "national_service",
    text: "توضح وزارة الدفاع الوطني أن أداء الخدمة الوطنية واجب على المواطنين الجزائريين عند بلوغ 19 سنة كاملة، وأن مدة أداء الخدمة الوطنية 12 شهراً.",
  },
  {
    id: "mdn-gendarmerie-urgence-1055",
    title: "Numéro d’urgence et de secours 1055 — Gendarmerie nationale",
    url: "https://www.mdn.dz/site_cgn/sommaire/services/1055/1055_fr.php", lang: "fr", topic: "general",
    text: "La Gendarmerie nationale met à disposition le numéro vert 1055 pour les appels d’aide et de secours. Le numéro est joignable 24 heures sur 24 et 7 jours sur 7 depuis les réseaux nationaux fixes et mobiles.",
  },
  {
    id: "mesrs-mobilite-courte-2026",
    title: "Programme de mobilité de courte durée à l’étranger 2026 — MESRS",
    url: "https://services.mesrs.dz/DCEU/course/index.php?categoryid=1", lang: "fr", topic: "education",
    text: "La direction de la coopération et des échanges universitaires du MESRS répertorie la fiche technique de la plateforme de candidature pour le programme de mobilité de courte durée à l’étranger de 2026. Le catalogue présente cette fiche sous le titre : البطاقة الفنية للمنصة الرقمية للترشح لبرنامج الحركية قصيرة المدى في الخارج بعنوان سنة 2026.",
  },
  {
    id: "mesrs-formation-residentielle-bourse",
    title: "Bourse et formation résidentielle à l’étranger — MESRS, décret présidentiel 14-196",
    url: "https://www.mesrs.dz/wp-content/uploads/2023/07/decret_presidentiel_nd_14-196_5b2639b9e3a75.pdf#page=3", lang: "fr", topic: "education",
    text: "Le chapitre 4 du décret présidentiel n° 14-196 traite de la formation résidentielle à l’étranger dans des disciplines indisponibles en Algérie ou dans des spécialisations complémentaires. Pour les étudiants, l’article 27 prévoit notamment le diplôme requis, un classement de major de promotion et le respect des critères publiés par la commission nationale et l’établissement. Ce décret de 2014 ne fixe pas le calendrier d’un appel à candidatures en cours.",
  },
  // Consular procedure pages and the domestic tariff in Article 136 of the stamp code.
  {
    id: "cglyon-criminal-record",
    title: "Casier judiciaire : extrait n° 3 — Consulat général d’Algérie à Lyon",
    url: "https://cglyon.mfa.gov.dz/fr/social-legal-affairs/criminal-record", lang: "fr", topic: "criminal_record",
    text: "Le consulat d’Algérie à Lyon reçoit les demandes de bulletin n° 3 des ressortissants immatriculés et nés en Algérie, ainsi que des étrangers qui ont résidé en Algérie. Pour demander le casier judiciaire, le demandeur se présente lui-même au bureau du rez-de-chaussée, en face de l’ascenseur, et paie un timbre de 5 euros. Le formulaire est disponible sur la page du consulat. Pièces du casier judiciaire : pièce d’identité algérienne ; acte de naissance pour un Algérien de naissance ; justificatifs d’identité et de résidence en Algérie pour un étranger. Le bulletin est établi en arabe, avec une version française sur demande.",
  },
  {
    id: "cgmontreal-consular-registration",
    title: "Première immatriculation consulaire : pièces à fournir — Consulat général d’Algérie à Montréal",
    url: "https://cgmontreal.mfa.gov.dz/fr/consular-services/consular-registration-1", lang: "fr", topic: "consular_registration",
    text: "Première immatriculation consulaire à Montréal, documents (originaux et copies) : formulaire daté et signé ; trois photos récentes identiques (3,5 × 4,5 cm) ; copie de la première page du passeport et de la page du visa d’entrée canadien ; copie de la carte nationale d’identité algérienne ; copie du statut canadien valide (permis de travail ou d’études, carte ou confirmation de résidence permanente, carte ou certificat de citoyenneté) ; acte de naissance en arabe et en français ; justificatif de domicile de moins de trois mois (bail, reçu de loyer, facture Hydro Québec ou Bell).\nDocuments complémentaires pour l’immatriculation consulaire à Montréal selon la situation : déclaration sur l’honneur du logeur légalisée par la mairie si hébergé ; acte de mariage ou copie du livret de famille ; copie du jugement de divorce pour une femme divorcée avec exequatur si le jugement est étranger ; justificatif d’emploi (fiche de paie ou carte de retraité) ; certificat de scolarité ou lettre d’admission.\nLe dépôt se fait en personne, avec une exception postale pour les résidents de villes éloignées. La carte est gratuite et se retire au consulat sur présentation du passeport algérien. La page officielle donne aussi les listes pour les mineurs de moins de 19 ans et pour le renouvellement.",
  },
  {
    id: "joradp-domestic-passport-fees",
    title: "Prix du passeport biométrique délivré en Algérie : tarif normal et urgent — Code du timbre, article 136",
    url: "https://www.joradp.dz/FTP/JO-FRANCAIS/2023/F2023086.pdf#page=16", lang: "fr", topic: "passport",
    text: "Pour un passeport biométrique délivré en Algérie, le droit de timbre ordinaire pour un adulte est de 6 000 DA (28 pages) ou 9 000 DA (48 pages). Le passeport biométrique délivré en Algérie en procédure accélérée (tarif urgent), avec un délai maximal de cinq jours après le dépôt, coûte 25 000 DA (28 pages) ou 45 000 DA (48 pages). Pour un mineur, le tarif ordinaire est de 3 000 DA (28 pages) ou 4 500 DA (48 pages), et le tarif accéléré de 12 000 DA (28 pages) ou 22 500 DA (48 pages). Les montants de 28 pages et le délai figurent à l’article 34 de la loi de finances pour 2021 (Journal officiel n° 83, page 16). L’article 32 de la loi de finances pour 2024 fixe les montants de 48 pages. L’article 44 de la loi de finances pour 2026 permet le paiement auprès du receveur des impôts contre quittance ou par voie électronique.",
  },
  {
    id: "joradp-domestic-passport-28-page-fees",
    title: "Passeport délivré en Algérie, livret de 28 pages — Loi de finances pour 2021",
    url: "https://www.joradp.dz/FTP/jo-francais/2020/F2020083.pdf#page=16", lang: "fr", topic: "passport",
    text: "L’article 34 de la loi de finances pour 2021 fixe le droit de timbre du passeport de 28 pages délivré en Algérie à 6 000 DA pour un adulte et 3 000 DA pour un mineur. En procédure accélérée, le tarif du livret de 28 pages est de 25 000 DA pour un adulte ou 12 000 DA pour un mineur, avec un délai maximal de cinq jours après le dépôt. Les tarifs de 48 pages ont été modifiés par la loi de finances pour 2024.",
  },
  {
    id: "joradp-domestic-passport-payment",
    title: "Paiement du droit de timbre du passeport en Algérie — Loi de finances pour 2026",
    url: "https://dgb.mf.gov.dz/wp-content/uploads/2026/01/LF-2026.pdf#page=37", lang: "fr", topic: "passport",
    text: "L’article 44 de la loi de finances pour 2026 modifie l’article 136 du code du timbre pour le passeport délivré en Algérie. Le droit de timbre peut être acquitté par voie électronique ou auprès du receveur des impôts, qui remet une quittance.",
  },
  {
    id: "cglyon-passport-loss",
    title: "Passeport algérien perdu ou volé : déclaration de perte — Consulat général d’Algérie à Lyon",
    url: "https://cglyon.mfa.gov.dz/fr/consular-services/declaration-of-loss", lang: "fr", topic: "passport",
    text: "En cas de perte ou de vol d’un passeport algérien, faire une déclaration auprès de la police française, puis se présenter en personne au consulat général d’Algérie à Lyon. Apporter la déclaration de perte ou de vol faite à la police française et une pièce d’identité qui prouve la nationalité algérienne. Le consulat publie les formalités de renouvellement dans sa rubrique Passeport et carte nationale d’identité.",
  },
];

const corpus = JSON.parse(readFileSync(corpusPath, "utf8"));
const sources = JSON.parse(readFileSync(sourcesPath, "utf8"));
const bare = (host) => host.replace(/^www\./, "");
const allowed = new Set(sources.map((source) => bare(source.domain)));
const validate = (record) => {
  const url = new URL(record.url);
  if (url.protocol !== "https:" || url.username || url.password || !allowed.has(bare(url.hostname))) {
    throw new Error(`Unlisted official source: ${record.url}`);
  }
  return url.hostname;
};
const reviewed = new Map(records.map((record) => [record.id, {
  ...record,
  domain: validate(record),
  fetched: "2026-12-06",
  extraction: "summary",
}]));
const merged = corpus.map((record) => {
  const replacement = reviewed.get(record.id);
  reviewed.delete(record.id);
  return replacement ?? record;
});
writeFileSync(corpusPath, JSON.stringify([...merged, ...reviewed.values()], null, 1));
console.log(`Added ${reviewed.size} official source summaries, ${records.length} reviewed.`);
