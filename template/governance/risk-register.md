# Risk register

Reviewed every quarter. Scale: Low, Medium, High.

| # | Risk | Likelihood | Impact | Control in the kit | Owner | Status |
|---|---|---|---|---|---|---|
| 1 | Agent deploys an untested change to production | Low | High | Guard blocks production deploys without QA PASS and approval; named tests required | Release owner | |
| 2 | Agent changes access (permissions, sharing) | Low | High | Class 4: not done by agents in production; guard blocks listed metadata types | Security owner | |
| 3 | Restricted data sent to the AI vendor | Medium | High | Data rules; restricted fields blocked; masked sandboxes; commercial terms | Security owner | |
| 4 | Plausible but wrong design (duplicate fields, automation that conflicts) | High | Medium | Recon before build; separate QA agent that cannot fix; human approval | Team lead | |
| 5 | A teammate bypasses the kit (personal AI tool, shared login) | Medium | Medium | One-page policy; registry; quarterly review of Setup Audit Trail against the audit log | Team lead | |
| 6 | Guard script disabled or out of date | Low | High | Self-test in the quarterly review; settings file is in git and changes need review | Kit owner | |
| 7 | Salesforce changes agent rules or pricing | Medium | Low | Registry tracks registration; build work stays in sandboxes, which are free | Kit owner | |
| 8 | Credentials leaked through a transcript or log | Low | High | Token output blocked; audit log removes secrets; encrypted laptops | Security owner | |
| 9 | Over-reliance: nobody understands what was shipped | Medium | Medium | Scribe writes the change log; approver must be able to explain the change | Team lead | |
