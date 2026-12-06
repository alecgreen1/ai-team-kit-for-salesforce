# Intake questions

Send a week before the install call. Answers shape the config. About 15 minutes for the team lead.

## Team
1. How many people build in Salesforce (admins, developers)? Who is the team lead?
2. Who may approve a production change today? Is there a second person?
3. Who owns security and data rules for Salesforce?

## Orgs
4. Production org: edition, and the alias or username your team uses for it in the Salesforce CLI.
5. Sandboxes: names, types (developer, partial, full), and which ones hold real data.
6. Is production data masked in sandboxes?

## How you ship today
7. Is your metadata in git? Which branch is the source of truth?
8. How do changes reach production now (change sets, CLI, a DevOps tool)?
9. What test rules do you follow for production deploys?
10. Is there a change approval process outside the team (a change board, a ticket system)?

## Data
11. What data must never reach an AI tool? (Government ids, health, payment, student or donor records, anything contractual.)
12. Any regulations that apply (HIPAA, FERPA, GLBA, PCI, state privacy laws)?

## AI today
13. Which AI tools does the team use now, and on which plans (personal or company)?
14. Has your organization approved an AI vendor? Is there an AI policy we must fit into?
15. Has anyone asked your Salesforce account team about agent registration (announced December 2026)?

## For the call
16. Pick one real, small ticket to run through the pipeline: a sandbox-safe change such as a new field with a validation rule, or a small flow.
17. Who will be on the call? (Team lead and one builder is ideal.)
