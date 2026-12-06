# How we use AI on the Salesforce team

One page, for leadership and for new teammates. Owner: [team lead]. Date: [date].

**What we use.** Claude Code, an AI coding assistant, under a commercial agreement. The vendor does not train on our data.

**What it does for us.** It researches the org before a change, drafts configuration and code in a sandbox, tests the work, and writes the documentation.

**What it never does.**

- It never changes production without a named person's approval on record.
- It never changes who can see or do what (profiles, permissions, sharing, security settings) in production.
- It never sees [the sensitive data named in our data rules, for example Social Security numbers, health records, payment details].
- It never uses a shared login. Every action runs as a named team member.

**How we know.** These limits are enforced by scripts and permissions, not by trust. Every Salesforce command the AI runs is logged. Every production change has a test result, an approval and a change log entry.

**Who is accountable.** The person who approved the change. The AI is a tool.

**If something goes wrong.** We stop AI work on the affected org, tell [security owner] the same day, and follow our incident runbook.

**How we check ourselves.** The team lead reviews the log, the registry and the guardrails every quarter.
