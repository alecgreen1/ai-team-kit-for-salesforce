# Changelog

## 0.1.0 (December 2026)

First public version.

- Governance policy with change classes 0 to 4, gates and stated limits.
- Six agents: recon, build-admin, build-dev, qa, release, scribe.
- Guard for shell commands, file writes and Salesforce MCP tools. Fails closed. Roles enforced by agent.
- Human-only approval tool. Approvals cover exact components, one manifest or one exact command, record a fingerprint of the QA verdict, and expire after 24 hours and three uses.
- Audit log of every Salesforce command an agent runs or attempts.
- Operating-system sandbox settings for macOS, Linux and WSL2.
- Installer that never overwrites existing files.
- Self-test and attack suite.
