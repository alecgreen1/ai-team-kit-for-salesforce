# Agent registry

Every agent or AI tool that can act in a Salesforce org is listed here. Nothing unlisted may connect. Kit owner updates this file when anything changes.

| Agent | Purpose | Orgs it may touch | Access | Runs as | Salesforce registration | Owner |
|---|---|---|---|---|---|---|
| recon | Research before a change | Sandbox, production (read) | Read only | Each user's own login | [registered / not yet / not required, date] | [name] |
| build-admin | Declarative build | Sandbox | Write | Each user's own login | | [name] |
| build-dev | Apex and LWC build | Sandbox | Write | Each user's own login | | [name] |
| qa | Test and try to break | Sandbox | Read, run tests | Each user's own login | | [name] |
| release | Production deploy | Production | Deploy, gated | Release owner's login | | [name] |
| scribe | Documentation | None | Repo only | n/a | n/a | [name] |

## Salesforce registration

Salesforce announced in December 2026 that software acting as an agent in an org must register and identify itself.

- Existing personal agents: register by March 8, 2027.
- Sandboxes, scratch orgs and Developer Edition orgs are free to build in.
- Metering starts only after Salesforce gives 30 days' written notice.
- Open question to confirm with your Salesforce account team, in writing: whether an AI coding assistant working through the Salesforce CLI under a named user counts as a personal agent, and how a metadata deployment is counted.

Record the answer and the date here: [answer, date, who at Salesforce].

## Other AI tools in use

| Tool | Who uses it | Data it can see | Approved by |
|---|---|---|---|
| | | | |
