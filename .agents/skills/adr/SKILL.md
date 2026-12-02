---
name: adr-writer
description: Create and maintain Architecture Decision Records (ADRs). Use when choosing a technology, changing a design, or making a significant trade-off.
---

# Rules for writing and maintaining ADRs

1. **One decision per file**: Each file records exactly one decision. If several topics are mixed together, split them into separate files, one per decision.
2. **Location and naming**: Store every record in the repository under `docs/adr/` as `NNNN-kebab-case-title.md`, so it is versioned in Git alongside the code.
3. **Immutability (never overwrite)**: To change an earlier decision, do not edit or delete the old ADR. Write a new ADR and update only the old one's `Status` to `Superseded by ADR-NNNN`.
4. **Brevity and speed**: Instead of a lengthy design document, write a short draft of one to two pages right away, built around Context, Decision, Alternatives considered and Consequences, so the team can review it.
