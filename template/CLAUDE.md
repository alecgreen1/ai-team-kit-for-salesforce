# [Team name] Salesforce team standards

These rules apply to every AI session in this project. Fill in the bracketed parts during install. Keep this file under 200 lines.

## How work moves here

Every change goes through the pipeline in `GOVERNANCE.md`:

1. `recon` agent: what exists, what is needed, what could break. Read-only.
2. `build-admin` or `build-dev` agent: build and test in a sandbox.
3. `qa` agent: try to break it. Writes `ai/qa-verdicts/<change id>.md`.
4. A listed approver approves in their own terminal.
5. `release` agent: the only path to production.
6. `scribe` agent: change log, decisions, landmines.

State the change class (0 to 4) at the start of the work. When unsure, use the higher class.

## Hard rules

- A guard checks every shell command. If it blocks you, report the reason and stop. Never rephrase a command to get past it.
- Never build in production. Production is deploy-only, through the release agent.
- Always pass `--target-org`. Never rely on a default org.
- Production deploys list exact components (`--metadata` or `--manifest`) and named tests. No folders.
- Access and security changes in production (profiles, permission sets, sharing, connected apps, users) are class 4. A person does them. You may draft them in a sandbox.
- Query counts and shapes, not people's records. Never query the restricted fields in `governance/data-handling.md`.
- Never print, read or store tokens, passwords or key files.
- Do not edit `.claude/hooks/`, `.claude/settings.json`, `.claude/ai-governance.json`, `ai/approvals/` or `ai/audit/`.

## Orgs

| Alias | What it is | Agents may |
|---|---|---|
| [prod alias] | Production | Read; deploy through release with approval |
| [uat alias] | [Full or partial sandbox] | Build and test |
| [dev alias] | [Developer sandbox] | Build and test |

Sandboxes with real data are treated as production for the data rules.

## Project facts

- API version: [for example 65.0]. Match it for new metadata.
- Package directory: [force-app].
- Source of truth: [git main branch / org]. 
- Trigger framework: [for example one handler class per object, named XxxTriggerHandler].
- Naming: [services XxxService, batch XxxBatch, tests XxxTest, flows Object_Purpose].
- Test rule: every Apex class has a test class; [85]% coverage per class; tests assert behavior.

## Shared memory

Read before you start, update when you learn something:

- `ai/landmines.md`: things that have bitten this team. Check it before touching an area.
- `ai/decisions.md`: what was decided and why.
- `ai/change-log/`: what shipped.

If what you see in the org contradicts these files, trust the org and say the file is stale.

## How to report

- Lead with what is broken or blocked. Then what you did. Then what you did not check.
- Say "verified" only for things you checked in this session, and say how.
- Never claim a deploy shipped without reading the deploy result.

## Team specifics

[Integrations, managed packages, objects with special rules, who owns what.]
