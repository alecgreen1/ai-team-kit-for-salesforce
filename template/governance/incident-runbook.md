# Incident runbook

An incident is any of:

- A production change that had no approval on file.
- An agent action outside its class (for example a build agent writing to production).
- Restricted data reaching an AI prompt.
- A guard or audit script found disabled or bypassed.

## First hour

1. **Stop.** No agent work on the affected org until step 6. Tell the team in the team channel.
2. **Tell** the team lead and the security owner. Same day, no exceptions.
3. **Preserve.** Do not edit or delete `ai/audit/`, `ai/approvals/` or the session transcript. Copy the transcript out of the user's machine.
4. **Scope.** From the audit log and Salesforce's Setup Audit Trail and deployment history: what changed, in which org, when, as whom.
5. **Contain.** Roll back the change if it is harmful (redeploy the previous version, or restore data from backup). For exposed credentials, revoke them now.

## Same week

6. **Fix the gap** before agent work resumes: the missing guard rule, the wrong permission, the unclear class.
7. **Write it up** in `ai/change-log/` as an incident entry: what happened, impact, cause, fix. No blame.
8. **Add a landmine** to `ai/landmines.md` so every agent run knows about it.
9. **Notify** anyone your organization's policies require (privacy office, affected teams).
10. **Re-run** `node .claude/hooks/self-test.mjs` and record the result.
