# skill-audit

How many skill marketplaces does your company have? How many copies of the same skill?

skill-audit reads the agent skills in your repos and tells you which ones drifted between tools, which are duplicates, which point to files that don't exist and which need a security look. Then it collects the clean ones into a set your team can share.

It runs on your machine, has no dependencies and makes no network calls.

**Why this exists.** Teams now write agent skills the way they once wrote internal scripts: copied between repos, edited in place, run in three different coding agents. Before a company can govern its skills, it has to know what it has, so this tool starts there: find the drift, the duplicates and the risky patterns, then publish a clean set. The full argument is in [Who Owns the Skill File?](docs/who-owns-the-skill-file.md).

## Install

```sh
npx skills add juhip/skill-audit
```

Then ask your agent to "audit our skills". Or run the script yourself (Node 18+):

```sh
node skills/skill-audit/scripts/audit.mjs ~/code/repo-one ~/code/repo-two --html report.html
```

## What it checks

| Check | What counts |
|---|---|
| Drift between tools | The same skill in two tools' folders, 10 or more lines apart. Differences in tool syntax (`$qa` and `/qa`) don't count |
| Same name, different content | Two versions of a skill in different projects or packages |
| Missing files | A link or path that matches no file in the repo |
| Security | Live-looking credentials, hidden characters, piped installs, skipped approvals |
| Exact copies | The same skill saved in more than one place |
| Near duplicates | Different names, 80% or more of the same text |
| No description | Skills an agent may never choose |

A skill that is symlinked into several tools counts once, because it can't drift.

## Share the clean set

```sh
node skills/skill-audit/scripts/audit.mjs collect ~/code/repo-one --out team-set
aireg registry init team-registry --name team --namespace shared -y
aireg publish team-set/* --to ./team-registry/shared -y
```

`collect` edits only the copies. It renames a skill or removes a front matter field when the registry spec wouldn't accept it, and tells you. It leaves out skills that need files outside their own folder, because they would break for everyone else.

[aireg](https://github.com/atlan-oss/ai-registry) is Atlan's open-source registry tool. `aireg status` also warns about duplicate skills in one project. skill-audit looks across repos, compares the text, and checks for missing files and risky patterns.

## Limits

- Findings are prompts to look, and some will be fine. Two copies may differ on purpose, for example when each tool needs its own setup steps.
- It can't tell whether a missing file lives in another repo.
- It doesn't replace a security scanner.
- It skips near-duplicate checks above 2,500 skills.

## Test

```sh
node --test
```

Made by [Juhi Parekh](https://juhiparekh.com). An independent project, not affiliated with Atlan. MIT license.
