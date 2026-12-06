# ai/ : the team's shared AI memory and records

Everything here is in git, so every teammate and every agent run sees the same thing.

| Path | What | Written by |
|---|---|---|
| `landmines.md` | Things that have bitten the team, and what to do instead | scribe, anyone |
| `decisions.md` | Decisions and their reasons | scribe, anyone |
| `change-log/` | One entry per production change | scribe |
| `qa-verdicts/` | One PASS or FAIL file per change | qa agent |
| `approvals/` | One file per production approval | a person, with `approve.mjs` |
| `audit/` | One line per Salesforce command an agent ran | the audit script |

No customer or personal data in any of these files.

Protect `ai/approvals/`, `ai/audit/` and `.claude/` on your main branch: require a pull request and a review from the kit owner (CODEOWNERS). The guard stops agents from changing them. Branch protection stops everyone else.
