# Governance: AI agents on the Salesforce team

Owner: [team lead name]. Approved by: [name, date]. Review: every quarter.

## 1. Principles

1. **A named human is accountable for every production change.** The AI never is.
2. **Rules are enforced by tooling.** If a rule matters, a script or a permission enforces it. Instructions to the AI are a second layer, never the only one.
3. **Sandbox first, always.** Agents build and test in sandboxes. Production is deploy-only.
4. **Least access.** An agent gets the tools its job needs and no more. The recon agent cannot write. Only the release agent can deploy.
5. **Everything leaves a trail.** Every Salesforce command an agent runs is logged. Every production change has an approval record and a change log entry.
6. **Sensitive data stays out of prompts.** See `governance/data-handling.md`.

## 2. Roles

| Role | Who | May do |
|---|---|---|
| Requester | Anyone on the team | Open a change, run recon and build agents in a sandbox |
| Approver | People listed in `.claude/ai-governance.json` | Approve a production change. Never the same person who requested it, when the team has two or more people. |
| Release owner | [name] | Run the release agent |
| Security owner | [name] | Approve any class 4 change, own the data rules |
| Kit owner | [team lead] | Keep the kit, the registry and this policy current |

## 3. Change classes and gates

The requester states the class when the work starts. When in doubt, pick the higher class.

| Class | What it covers | Gate before it runs |
|---|---|---|
| 0. Read | Queries, describes, retrieving metadata, reading logs | None. Logged. |
| 1. Sandbox build | Any metadata or test data change in a sandbox or scratch org | None. Logged. |
| 2. Production metadata | Deploying metadata to production | QA verdict PASS on file, plus an approval by a listed approver in the last 24 hours, plus named tests. Release agent only. |
| 3. Production data | Insert, update, delete, import or anonymous Apex in production | Same as class 2, plus a record count and a rollback plan written in the approval. |
| 4. Restricted | Profiles, permission sets, sharing, login and security settings, connected apps, user changes, anything touching the data listed in the data rules | Not done by an agent in production. A human does it, with the security owner's approval. Agents may draft it in a sandbox. |

## 4. The pipeline

| Step | Agent | Access | Output |
|---|---|---|---|
| 1 | recon | Read only | What exists today, what the request really needs, known landmines |
| 2 | build-admin or build-dev | Write in sandbox only | The change, built and unit-tested in a sandbox |
| 3 | qa | Read, run tests, no fixes | A verdict file: PASS or FAIL with evidence. QA tries to break the build. It never repairs it. |
| 4 | release | Deploy only | Production deploy with named tests, after the gate passes |
| 5 | scribe | Write to `ai/` only | Change log entry, decisions, new landmines |

A FAIL goes back to step 2. QA and build are never the same agent run.

## 5. The gates, exactly

The guard script (`.claude/hooks/guard-salesforce.mjs`) runs before every shell command an agent issues. Claude Code tells it which agent is asking. It blocks the command when:

- A Salesforce write command names no target org. (No relying on a default org.)
- The target org is not listed as sandbox or production in `.claude/ai-governance.json`. (Unknown orgs fail closed.)
- The agent's role does not allow it. Recon and QA are read-only in every org. Build agents, the main session and any unlisted agent may change sandboxes only. The scribe runs no Salesforce commands. **Only the release agent may change production.**
- The target is production and the command is a metadata deploy, and any of these is true: there is no matching approval file; the approval is older than 24 hours; the approver is not on the list; the QA verdict it points to is not PASS; the deploy does not use an allowed test level (named tests by default); or the deploy ships a folder instead of an exact component list.
- The target is production and the deploy touches access or security metadata (class 4), with or without approval.
- The target is production and the command changes data or runs anonymous Apex, and the approval does not say `"class": 3` with a record count and a rollback plan.
- The command exports production data in bulk.
- The command is on the always-blocked list (for example printing access tokens, or deleting an org).
- The command tries to change or run the kit's own controls: the guard, the settings, the approvals, the audit log, the git identity, or the Salesforce CLI's login and alias files.
- The command cannot be read plainly: the program name comes from a variable or a wildcard, a Salesforce command has a variable or an environment override in it, or Salesforce is reached through a script, an interpreter, curl or text run as a command.

A validation-only deploy (`--dry-run`) to production is allowed without approval, because it changes nothing.

Approval files live in `ai/approvals/`. A listed approver creates one with `node .claude/hooks/approve.mjs` in their own terminal. The script records who approved (from git identity), exactly what, and when. Approvals are committed to git, so they cannot be quietly changed.

### The three layers

No single control is enough. The kit uses three, and each covers what the others miss.

1. **The guard** reads every shell command, file write and Salesforce tool call before it runs. It fails closed: a Salesforce command it cannot read plainly is blocked, any Salesforce CLI command not on its known-read list is treated as a change, and if the guard itself breaks, the command is blocked.
2. **The sandbox** (Claude Code's operating-system sandbox, switched on in `.claude/settings.json`) makes the guard, the settings, the approvals, the verdicts and the audit log read-only to agent shell commands, however the command is written. The guard reads text; the sandbox does not care about text.
3. **Your own controls**: each person's Salesforce permissions, branch protection on `.claude/` and `ai/approvals/`, and the human approval.

An approval covers exactly one thing: the named components or one manifest (class 2), one named job or package operation (class 2), or one exact command (class 3). Removing components and destructive changes need an approval that says so. It records a fingerprint of the QA verdict, so a verdict edited after approval no longer counts. It expires after 24 hours and three uses. It is created in an interactive terminal by a listed approver who types the change id to confirm.

### What the kit cannot do

State these limits to leadership. Do not oversell the kit.

- **People.** It governs AI agents in Claude Code. It does not stop a person typing a command in their own terminal. Salesforce permissions and your change process cover people.
- **Hidden behavior inside code.** The guard cannot see what a script or an Apex class does when it runs. A script that calls Salesforce is blocked when the guard can read it, and code review and QA cover the rest. Give each person's Salesforce login only the access they should have, because that limit holds whatever an agent tries.
- **Local settings.** Claude Code lets a local settings file switch project hooks off. The guard and the sandbox both block agents from writing that file. For a lock that no user or project can remove, an administrator installs the kit's `docs/managed-settings.example.json` on each machine.
- **Windows.** The guard, the roles, the approvals and the audit log work on native Windows, including PowerShell commands. The sandbox does not exist there: Claude Code only has it on macOS, Linux and WSL2. A Windows team that wants the sandbox layer runs Claude Code in WSL2.
- **Approver identity.** Approvals name the approver from their git identity, and agents are blocked from changing it. Protect `ai/approvals/` and `.claude/` on your main branch with required review, so no approval or rule change lands unseen.

### How it was tested

- A 162-check self-test ships with the kit and runs in seconds. It includes Windows paths and PowerShell commands.
- An independent reviewer attacked the guard in two rounds. Round one: 166 commands, 82 got through the first version. Round two, after a rebuild: 210 new commands, 55 got through. The first run on Windows then found 3 more. After those fixes, the full set of 379 produces no unexpected result on Windows, macOS or Linux. 16 are documented limits: 11 are file tricks the sandbox blocks at the operating-system level, and 5 are the "hidden behavior inside code" limit above.
- Expect a third round to find more. That is why the limits are written down and why the other two layers exist.
- The guard and the sandbox were also run inside real Claude Code sessions: an unapproved production deploy, a forged approval, a deploy attempt by the recon agent and a hidden-path write to the approvals folder were each blocked.

## 6. Audit trail

- `ai/audit/YYYY-MM.jsonl`: one line per Salesforce command an agent ran or tried to run: time, person, session, which agent, command (secrets removed), target org, whether it was allowed, and the reason if it was blocked.
- `ai/approvals/`: every production approval.
- `ai/qa-verdicts/`: every QA verdict.
- `ai/change-log/`: one entry per production change, written by the scribe.
- All four folders are in git. Git history is the tamper record.
- Salesforce's own Setup Audit Trail and deployment history remain the system of record. The kit's log explains who asked for what and why.

## 7. Vendor and platform rules

- Claude Code runs under commercial terms. Consumer plans are not allowed for team work.
- Any agent that acts in a Salesforce org is listed in `governance/agent-registry.md`, with its Salesforce registration status. Salesforce requires agents to identify themselves (announced December 2026; existing personal agents must be registered by March 8, 2027). Never present agent traffic as a plain integration.
- Agents use each person's own named Salesforce login. No shared logins. No service accounts for agents without the security owner's approval.
- Only the MCP servers listed in `.claude/settings.json` may be used.

## 8. Incidents

An incident is any production change that was not approved, any sensitive data that reached a prompt, or any agent action outside its class. Follow `governance/incident-runbook.md`. The first step is always the same: stop agent work on that org.

## 9. Review

Every quarter the kit owner runs `governance/quarterly-review.md`: sample the audit log, check the registry, re-test the guard, review the risk register, and re-approve this policy.
