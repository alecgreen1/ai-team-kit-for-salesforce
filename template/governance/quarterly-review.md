# Quarterly review

About one hour. Kit owner runs it and records the result at the bottom.

1. **Guard still works.** Run `node .claude/hooks/self-test.mjs`. All PASS.
2. **Sample the audit log.** Pick 10 production entries from `ai/audit/`. Each one has an approval and a QA verdict that match.
3. **Compare with Salesforce.** Pull the Setup Audit Trail and deployment history for the quarter. Every production deploy by a team member appears in `ai/change-log/`. Anything missing is a finding.
4. **Registry.** Every agent and AI tool in use is listed. Salesforce registration status is current.
5. **People.** The approver list in `.claude/ai-governance.json` matches who is on the team today.
6. **Data rules.** The restricted list is still right. Ask the security owner.
7. **Risk register.** Update likelihood and status. Add anything new.
8. **Incidents.** Every incident from the quarter has a write-up and a fix.
9. **Policy.** Re-approve `GOVERNANCE.md` or change it.

| Date | Reviewer | Findings | Actions |
|---|---|---|---|
| | | | |
