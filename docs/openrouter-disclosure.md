# Before switching on AI_PRIMARY_PROVIDER=openrouter

Keep it off until the /legal "Who processes it for us" paragraph (lib/i18n-legal.ts) and the About page name
OpenRouter in all four languages. Insert after the Anthropic item:

- **en:** OpenRouter (routes some search-query rewriting, and written answers when the daily budget is nearly used,
  to a lower-cost model such as DeepSeek, only through providers that keep no prompts and don't train on them),
- **fr:** OpenRouter (transmet une partie de la reformulation des recherches, et les réponses rédigées quand le
  budget du jour est presque épuisé, à un modèle moins coûteux comme DeepSeek, uniquement via des fournisseurs qui
  ne conservent pas les demandes et ne s'en servent pas pour l'entraînement),
- **ar:** وOpenRouter (يحوّل جزءًا من إعادة صياغة عبارات البحث، والإجابات المكتوبة عندما تقترب ميزانية اليوم من
  النفاد، إلى نموذج أقل تكلفة مثل DeepSeek، وذلك فقط عبر مزوّدين لا يحتفظون بالطلبات ولا يستخدمونها للتدريب)،
- **dz:** OpenRouter (يبعث شوية من إعادة كتابة البحث، والأجوبة المكتوبة كي تقرب الميزانية تاع النهار تكمل، لموديل
  أرخص كيما DeepSeek، غير عبر مزوّدين ما يحتفظوش بالطلبات وما يستعملوهمش للتدريب)،

Only the OpenRouter preset with `data_collection: "deny"` and `zdr: true` is accepted (lib/primary.ts).
The OPENROUTER_API_KEY account needs credit: DeepSeek models on OpenRouter are paid (no free DeepSeek endpoint
was available for server use on 2026-12-05).
