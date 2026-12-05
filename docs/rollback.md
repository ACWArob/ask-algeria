# Rollback runbook

1. **Bad deploy:** Vercel → ask-algeria → Deployments → the last deployment marked Ready that worked → ⋯ → **Instant Rollback**. Takes seconds; no rebuild.
2. **Confirm:** open `https://www.algeriagov.online/api/health` and check `version` is the old commit and `ok` is true.
3. **Fix forward:** `git revert <bad commit>` on main and push (ACWArob). Vercel deploys it and replaces the rollback.
4. **Env flips need a redeploy:** after changing `PUBLIC_SITE`, `AI_DISABLED`, `AI_PRIMARY_PROVIDER` or `AI_DAILY_BUDGET_USD` in Settings → Environment Variables, go to Deployments → latest → ⋯ → **Redeploy**. To undo, set the old value and redeploy again.
5. **Emergency AI stop without a deploy:** set `AI_DISABLED=1` and redeploy. Free search, guides and cached answers keep working.
