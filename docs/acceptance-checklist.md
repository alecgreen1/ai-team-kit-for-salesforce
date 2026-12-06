# Acceptance checklist

The install is done when every box is checked. Both sides sign off.

- [ ] `template/` files are in the project repository on a reviewed branch.
- [ ] `.claude/ai-governance.json` lists the real production orgs, sandboxes and approvers. No REPLACE text remains.
- [ ] `node .claude/hooks/self-test.mjs` passes (162 checks) on a team member's machine.
- [ ] The Salesforce CLI works inside a Claude Code session. On macOS, Linux and WSL2 the sandbox is on.
- [ ] A live attempt to deploy to production without approval was blocked, and the block is in `ai/audit/`.
- [ ] One real ticket went through recon, build, QA, approval and a production dry-run validation.
- [ ] The verdict, approval and change log entry for that ticket are committed.
- [ ] `CLAUDE.md` has no bracketed placeholders left.
- [ ] `governance/data-handling.md` lists the restricted data, agreed with the security owner.
- [ ] `governance/agent-registry.md` is filled in.
- [ ] The one-page AI use policy is filled in and sent to leadership.
- [ ] The team runs Claude Code on a commercial or team plan.
- [ ] Owner and date set for: branch protection, the Salesforce registration question, the first quarterly review.

Team lead: ____________  Date: ________

Installer: ____________  Date: ________
