// Use only reviewed spelling variants here. Search stems away some words that
// change the requested procedure, office, eligibility or fee.
const SPELLINGS = new Map([
  ["pasport", "passport"], ["passprt", "passport"],
  ["passeprot", "passeport"], ["passepor", "passeport"],
  ["unemployement", "unemployment"], ["retirment", "retirement"],
  ["allocaton", "allocation"], ["retratite", "retraite"],
  ["biométrique", "biometrique"], ["biométriques", "biometriques"],
  ["nationalité", "nationalite"], ["algérie", "algerie"],
  ["algérien", "algerien"], ["algérienne", "algerienne"],
  ["identité", "identite"], ["légalisation", "legalisation"],
  ["légalisé", "legalise"], ["décès", "deces"],
  ["شهاده", "شهادة"], ["الجنسيه", "الجنسية"],
  ["الوثيقه", "الوثيقة"], ["البطاقه", "البطاقة"],
]);

/** @param {string} question */
export function normalizeQuestion(question) {
  return question.normalize("NFC").toLowerCase()
    .replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[’‘]/g, "'")
    .replace(/[،,](?=\s)/g, "")
    .trim()
    .replace(/[؟?!]+$/g, "")
    .replace(/[\p{L}\p{M}]+/gu, (word) => SPELLINGS.get(word) ?? word)
    .replace(/\s+/g, " ")
    .replace(/(?<!\p{L})الي اين(?!\p{L})/gu, "الى اين")
    .trim();
}

// Prior versions used search stems for dispute IDs. Enumerate the finite spelling
// alternatives, or conservatively skip this cache entry when the set is large.
/** @param {string} normalized */
export function legacySpellingAlternatives(normalized) {
  let alternatives = [""];
  for (const part of normalized.split(/((?<!\p{L})الى اين(?!\p{L})|[\p{L}\p{M}]+)/u)) {
    const words = part === "الى اين" ? [part, "الي اين"] : [part];
    for (const [variant, canonical] of SPELLINGS) {
      if (canonical === part) words.push(variant);
    }
    if (alternatives.length * words.length > 64) return null;
    alternatives = alternatives.flatMap((prefix) => words.map((word) => prefix + word));
  }
  return alternatives;
}
