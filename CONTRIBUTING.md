# Contributing

Thanks for helping. Three rules keep the kit trustworthy.

1. **Every guard change comes with a test.** Add a case to `template/.claude/hooks/self-test.mjs` for the rule, and to `tests/attack-suite.mjs` for any bypass you close. Run both before you open a pull request:

   ```
   npm test
   ```

2. **Fail closed.** When the guard cannot tell what a command does, it blocks. A change that makes the guard more permissive needs a clear reason in the pull request.

3. **Say what it cannot do.** If a change has a limit, write it in `template/GOVERNANCE.md`. Do not describe the kit as stronger than it is.

Found a working bypass? Report it privately first. See `SECURITY.md`.

Style: no dependencies, plain Node 22, works on macOS, Linux and Windows. Plain words in the docs.
