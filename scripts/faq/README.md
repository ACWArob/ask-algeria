# Common-questions map (RAG map)

`data/faq.json` holds real, nuanced questions with the answer Claude wrote from the official pages. When
`FAQ_EXAMPLES=1`, `/api/ask` shows the answering model (DeepSeek or Claude) the three closest checked answers as worked
examples, with their pages added to the sources (lib/faq.ts, lib/prompts.ts `<checked_answers>`).

Everything below costs nothing: retrieval runs locally, and the answers and grades are written by kotrai agent threads.

1. Questions: `qa/common-questions/web.json` (scraped, with source URLs) + `variants-*.json` →
   `node scripts/faq/merge-questions.mjs` → `questions.json` (ids never move: w0001…, v0001…).
2. Prompts: `RUN_FAQ_EVAL=1 FAQ_CAPTURE_ONLY=1 ANTHROPIC_API_KEY=x ANTHROPIC_BASE_URL=http://127.0.0.1:9 FAQ_OUT=<capture.json.gz> npx vitest run tests/faq-eval.test.ts`
3. Batches for agents: `node scripts/faq/batches.mjs <capture.json.gz> <dir> <n>`; agents write one answer file per question.
4. `node scripts/faq/collect.mjs answers <capture.json.gz> <goldDir>` → `answers.jsonl`; `node scripts/faq/build-map.mjs` → `data/faq.json`.
5. Test a model with the map: capture with `FAQ_MODE=map` (questions in `eval/faq-holdout.json` are left out of the map),
   answer, then `node scripts/faq/grade-batches.mjs …` (blind, A/B), grade, `collect.mjs grades …` → `grades.jsonl`.
