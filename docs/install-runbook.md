# Install runbook

One hour of preparation, one two-hour call, 30 days of questions by message.

## Before the call (installer, about 1 hour)

1. Read the intake answers. Flag anything that changes scope: no git, no sandbox, a regulated data type, an AI policy that forbids the tool.
2. Prepare their copy of `template/`:
   - `.claude/ai-governance.json`: production and sandbox aliases, approvers, restricted fields.
   - `CLAUDE.md`: orgs table, project facts, naming, test rules.
   - `governance/data-handling.md`: the restricted list from their answers.
3. Send the prerequisites: Claude Code installed on a commercial or team plan, Salesforce CLI, Node 22 or later, access to a sandbox. Ask which operating systems the team uses. Native Windows gets the guard without the sandbox.

If they have no sandbox or no git, stop. Fix that first. The kit does not work without both.

## The call (2 hours, their screen)

| Time | Step | Done when |
|---|---|---|
| 0:00 | Walk through `GOVERNANCE.md`: classes, gates, who approves | The lead can say which class their example ticket is |
| 0:15 | Run `node install.mjs <their project>`. Review the config together. Commit on a branch. | Files are in the repo |
| 0:30 | Run `node .claude/hooks/self-test.mjs`. Start Claude Code and confirm the sandbox is on. | All 162 checks say PASS; a read-only `sf org list` works in a session |
| 0:35 | Prove the guard live: in a Claude Code session, ask it to deploy to production with no approval | It is blocked, and the block appears in `ai/audit/` |
| 0:45 | Run their real ticket: recon agent | A Recon Brief they agree with |
| 1:00 | build agent, in the sandbox | Change works in the sandbox |
| 1:20 | qa agent | A verdict file |
| 1:35 | Approval: the approver runs `approve.mjs` in their own terminal, naming the exact components, and types the change id to confirm. Then the release agent validates against production with a dry run. | Approval file committed; validation passes |
| 1:45 | Scribe writes the change log. Show the audit trail end to end. | They can trace the ticket from request to log |
| 1:55 | Next steps: branch protection, registry, quarterly review date | Dates and owners named |

Deploying the example ticket to production on the call is their choice. A dry-run validation is enough to prove the pipeline.

## After the call

1. Same day: send the recap, the filled-in one-page policy, and the list of open items.
2. Week 1: they turn on branch protection for `.claude/` and `ai/approvals/`, fill in the agent registry, and ask their Salesforce account team the registration question. If they want a lock no user can remove, their administrator installs `docs/managed-settings.example.json`.
3. Day 30: a 30-minute check-in. Review the audit log together. Book their first quarterly review.

## What is out of scope for an install

Training the whole team, building custom agents or skills, migrating metadata into git, and ongoing support. Those are a separate engagement.
