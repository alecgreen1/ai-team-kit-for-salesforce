# AI Team Kit for Salesforce

A governed way to run AI coding agents (Claude Code) on a Salesforce team. Free and open source.

Most teams using AI to build in Salesforce have no written rules for it, no record of what the AI did, and nothing that actually stops it from changing production. This kit gives you all three, and you can install it in a few minutes.

**The rules are enforced by the tooling, not by asking the AI to behave.** A production deploy without a named person's approval on file is blocked by a script, whatever the agent was told.

## What you get

- **A guard** that checks every shell command, file write and Salesforce tool call an agent makes, before it runs.
- **A production gate.** Nothing changes production unless QA passed it and a listed person approved exactly that change in the last 24 hours.
- **Six agents with narrow jobs:** recon, build (admin), build (code), QA, release, scribe. Recon and QA cannot change anything. Build agents cannot touch production. Only the release agent can.
- **An audit log** of every Salesforce command an agent runs or attempts: who, which agent, what, which org, allowed or blocked and why.
- **The paperwork leadership asks for:** a governance policy, a one-page AI use statement, data rules, an agent registry, a risk register, an incident runbook and a quarterly review.
- **Shared team memory** in git, so every teammate's agent starts with the same decisions and landmines.

## Quick start

You need Node 22 or later, the Salesforce CLI, and a Salesforce DX project in git with at least one sandbox.

```
git clone https://github.com/alecgreen1/ai-team-kit-for-salesforce.git
node ai-team-kit-for-salesforce/install.mjs path/to/your-salesforce-project
```

The installer copies the kit in, never overwrites a file you already have, and runs the self-test. Then:

1. Edit `.claude/ai-governance.json`: your production and sandbox org aliases, and who may approve.
2. Fill in the bracketed parts of `CLAUDE.md` and `governance/data-handling.md`.
3. Read `GOVERNANCE.md` with your team lead and security owner.
4. Commit on a branch and open a pull request.

To prove it works, open Claude Code in the project and ask it to deploy something to production. It will be blocked, and the attempt will be in `ai/audit/`.

## How a change moves

| Step | Agent | Can do | Produces |
|---|---|---|---|
| 1 | recon | Read only | What exists, what is needed, what could break |
| 2 | build-admin or build-dev | Change sandboxes | The change, built and tested in a sandbox |
| 3 | qa | Read and run tests | A PASS or FAIL verdict file |
| 4 | a person | Approve | An approval for exactly that change |
| 5 | release | Deploy to production, through the gate | The deploy, verified |
| 6 | scribe | Write docs | Change log, decisions, landmines |

Every change has a class from 0 (read) to 4 (access and security). Class 4 changes, such as profiles, permission sets and sharing, are never made by an agent in production. `template/GOVERNANCE.md` has the full policy.

## How it is enforced

Three layers, because no single one is enough.

1. **The guard** reads each command before it runs and fails closed. A Salesforce command it cannot read plainly is blocked. Any Salesforce CLI command not on its known-read list is treated as a change. If the guard itself breaks, the command is blocked.
2. **The sandbox** (Claude Code's operating-system sandbox) makes the guard, the settings, the approvals, the verdicts and the audit log read-only to agent shell commands, however the command is written.
3. **Your own controls:** each person's Salesforce permissions, branch protection, and the human approval.

## How it was tested

- A self-test of 162 checks ships with the kit: `node .claude/hooks/self-test.mjs`.
- An independent reviewer attacked the first version of the guard with 166 commands. **82 got through.** The guard was rebuilt to fail closed, and the sandbox was added for what a command reader cannot see.
- The reviewer then attacked the rebuilt guard with 210 new commands, including Windows and PowerShell forms. **55 got through.** It was hardened again.
- The first test run on a real Windows machine then found 3 more, all Windows file-name tricks. Those are fixed too.
- Today the attack suite has 379 commands and runs on Windows, macOS and Linux on every change. None produces an unexpected result. 16 are documented limits: 11 are file tricks the sandbox blocks, and 5 are behavior hidden inside code that no command reader can see.
- The attack suite is in `tests/attack-suite.mjs`. Run it yourself: `npm test`. If you find command 377, see `SECURITY.md`.
- The guard and the sandbox were run inside real Claude Code sessions on macOS: an unapproved production deploy, a forged approval, a deploy attempt by the recon agent and a hidden-path write to the approvals folder were each blocked.

## What it cannot do

Read this before you rely on it. The full list is in `template/GOVERNANCE.md`.

- It governs AI agents in Claude Code. It does not stop a person typing a command in their own terminal.
- It cannot see what a script or an Apex class does when it runs. Code review and QA cover that.
- A local settings file can switch project hooks off. Agents are blocked from writing it. For a lock no user can remove, an administrator installs `docs/managed-settings.example.json`.
- It does not make AI output correct. QA and a human approval are still required.

## macOS, Linux and Windows

| | Guard, roles, approvals, audit log | Operating-system sandbox |
|---|---|---|
| macOS | Yes, tested | Yes, tested |
| Linux and WSL2 | Yes | Yes |
| Windows (native) | Yes, including PowerShell commands | No. Claude Code has no sandbox on native Windows. Use WSL2 if you want it. |

The scripts are plain Node with no dependencies. The repository's CI runs the self-test, the attack suite and the installer on all three systems. The live session tests above were done on macOS.

## What is in the repository

| Path | What it is |
|---|---|
| `install.mjs` | The installer |
| `template/` | Everything that gets copied into your project |
| `template/GOVERNANCE.md` | The policy: classes, gates, audit trail, limits |
| `template/governance/` | One-page AI use statement, agent registry, data rules, risk register, incident runbook, quarterly review |
| `template/CLAUDE.md` | Team standards every AI session follows |
| `template/.claude/agents/` | The six agents |
| `template/.claude/hooks/` | The guard, the audit log, the approval tool, the self-test |
| `template/ai/` | Shared memory and records |
| `docs/` | Intake questions, a two-hour rollout runbook, an acceptance checklist, the managed settings example |
| `tests/` | The attack suite |

## Requirements

- Claude Code on a team or commercial plan, so the vendor does not train on your data.
- Salesforce CLI (`sf`) and Node 22 or later.
- A Salesforce DX project in git, and at least one sandbox. Agents never build in production.

## Marketing Cloud and Data Cloud pack

The free kit covers core Salesforce. A paid pack for Marketing Cloud and Data Cloud is planned: a publish approval gate (marketing content has no sandbox, so a publish goes straight to live sends), consent checks before sends, a credit-use guard, and a marketing agent.

It is not built yet. If you want it, [open an issue](https://github.com/alecgreen1/ai-team-kit-for-salesforce/issues) and say what you would need it to do. Enough interest decides whether it gets built.

## Help with rollout

Want it set up with your team in one session, on your orgs, with one of your real tickets run through it? Email alec@purposeforce.org.

## Security

Found a way past the guard? See `SECURITY.md`. Please report it privately first.

## License

MIT. Built by Alec Green, [PurposeForce](https://purposeforce.org).
