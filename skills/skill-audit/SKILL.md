---
name: skill-audit
description: Audits the agent skills in one or more repos. Finds copies that drifted between Claude Code, Codex, Cursor and other tools, duplicates, missing files, unclear skills and risky patterns, then collects a clean set to publish. Use when someone asks to audit, check, clean up or share their team's skills.
---

# Skill audit

Find what is wrong with a team's skills, help them decide what to keep, and collect the clean ones into a set the team can share.

The script is `scripts/audit.mjs` in this skill's folder. It needs Node 18 or later, has no dependencies and makes no network calls. Below, `<skill>` stands for this skill's folder.

## 1. Run it

Ask which repos to check if it isn't clear. The current folder is the default.

```sh
node <skill>/scripts/audit.mjs [folder ...]
```

Add `--home` only if the person wants the skills in their home folder checked too. Add `--html report.html` when they want something to send to someone else.

## 2. Explain the result

Lead with how many skills need a decision, then go through the groups in the order the script prints them. Open the files behind a finding before you call it a problem. Some findings are fine on purpose:

- Two copies can differ because each tool needs different instructions.
- A security pattern can be a normal installer, or an example in a skill that teaches security.
- A missing file can live in another repo.

Say which findings you checked and which you didn't.

## 3. Fix, with the person deciding

Propose one change at a time. For a drifted skill, show the difference and ask which copy to keep. Don't edit, move or delete a skill until they agree.

## 4. Collect the clean set

```sh
node <skill>/scripts/audit.mjs collect [folder ...] --out <empty folder>
```

This copies skills with no open findings and lists the ones it left out. Use `--pick name=path` to settle a skill that has several copies.

The script then prints the `aireg` commands that put the set in a registry. Publishing shares the skills with other people, so show the list and get a clear yes before you run them.
