# Security

## What this kit is, and is not

The kit reduces the chance that an AI coding agent changes a Salesforce production org without a tested change and a named person's approval, and it records what agents do. It is one layer. It does not replace Salesforce permissions, code review, change management or your security team. The limits are listed in `template/GOVERNANCE.md` under "What the kit cannot do". Read them before relying on it.

## Reporting a bypass

If you find a command an agent can run that gets past the guard or the sandbox, that is a security report.

- Email alec@purposeforce.org with the subject "AI Team Kit security". Do not open a public issue for a working bypass.
- Include the exact command or tool call, the agent role, your operating system, and what happened.
- You will get a reply within 5 business days.

A fix adds your case to `tests/attack-suite.mjs` so it stays fixed.

## Known limits

These are documented, not bugs:

- Behavior hidden inside a script or Apex class that the guard cannot read.
- File changes made through tools that rewrite the working tree (for example applying a patch). The operating-system sandbox blocks these on macOS, Linux and WSL2. Native Windows has no sandbox.
- A person running commands in their own terminal.
- A local settings file that disables project hooks, unless an administrator installs the managed settings lock.

## Checking your install

```
node .claude/hooks/self-test.mjs
```

Every line must say PASS. Run it after any change to the kit and in your quarterly review.
