# Data rules for AI work

Owner: [security owner].

## Data that must never reach an AI prompt

Fill this in with the security owner during install. Typical entries:

- Government identifiers (Social Security numbers, passport numbers)
- Health and treatment information
- Payment card and bank details
- Passwords, access tokens, API keys, session ids
- [Regulated records for your sector, for example student education records or donor financial details]

## How the kit keeps it out

1. **Work with metadata, not records.** Most admin and development work needs field names and automation, not people's data.
2. **Counts and shapes, not rows.** When data matters, agents query counts, and field fill rates. Example: `SELECT COUNT(Id) FROM Contact WHERE Email = null`.
3. **Blocked fields.** List restricted objects and fields in `.claude/ai-governance.json` under `restrictedFields`. The guard blocks any query that names them.
4. **Sandboxes hold masked data.** Use Salesforce Data Mask or seeded test data. A full-copy sandbox with real data is treated as production for these rules.
5. **No exports.** Agents do not export record data to files. The guard blocks bulk export commands to production.
6. **Secrets.** `.env` files, key files and token output are blocked by permission rules in `.claude/settings.json`.

## Vendor terms

- Plan: [commercial / team / enterprise]. Training on our data: no. Retention: [30 days / zero retention agreement].
- Session transcripts are stored on each user's computer. Laptops must be encrypted.

## If restricted data reaches a prompt

That is an incident. Follow `incident-runbook.md`.
