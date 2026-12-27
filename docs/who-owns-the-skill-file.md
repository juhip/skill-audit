# Who Owns the Skill File? A Hands-On Look at ai-registry

*Juhi Parekh · December 2026*

I couldn't tell you which version of my own recruiting agent was running.

In September I fixed a bug in a skill that syncs my job pipeline into Notion. The fix lived on my laptop. The copy my scheduled job actually ran lived in Claude's cloud, and I never re-uploaded it. Two copies, one name, no way to tell them apart without opening both.

That's one person with fifteen skills. Now picture a 2,000-person company where every team writes skills and agents, passes them around in Slack, and runs them in three different coding agents. Nobody knows which copy is live, who approved it, or what it's allowed to touch.

That's the problem [ai-registry](https://github.com/atlan-oss/ai-registry) is going after. Atlan, the data catalog company, open-sourced it at its Context Conference in late October: an open spec for "agent registries" plus a CLI called `aireg`. It's v0.1, Apache 2.0, and about 200 GitHub stars old. I installed it and ran it. Here's what I found and where I think it goes.

## What it actually does

The pitch is simple. A registry is just files in a defined layout, sitting in a git repo or a storage bucket. Teams publish skills and agents to it with versions and owners. Every developer's machine installs from it, in whatever coding agent they use.

I ran the example registry in a scratch project. One command, `aireg add acme/engineering`, pulled in a code-review skill, a reviewer agent, and a metrics definition. The reviewer agent depends on the review skill, so aireg installed both without being asked. That alone is the difference between a registry and a shared folder. It resolves dependencies like a package manager.

Then it wrote a lock file. Every artifact got an exact version, a SHA-256 fingerprint of its contents, and the git commit of the registry it came from. If you've used npm or pip, you know the move: anyone installing from that lock file gets byte-identical files, and a copy someone quietly edited on their laptop shows up as drift.

The part I liked most: Claude Code and Codex didn't each get their own copy. aireg kept one real copy and pointed both agents at it with links, and it rewrote the agent definition into Codex's TOML format on its own. One source, many agents.

The rough edges are what you'd expect at v0.1. An MCP server in the example was skipped because it needed a URL and tenant nobody had set. The installer created two shell config files to add itself to my PATH without asking, since it wasn't running in an interactive terminal. And usage telemetry is on by default. You can turn it off, but you have to know to.

## Who buys this

Not me. For one person on one laptop, the payoff is thin. The skills I care most about run in Claude's web app and scheduled jobs, and those can't read a registry, so I'd still be uploading files by hand.

The buyer is a platform or AI-enablement lead at a large company that has already lost track. Their question isn't "how do I install a skill." It's "what is every agent in this company allowed to do, which version is running on which machine, and who signed off?" That's an audit question, and audit questions get budget.

## The real tension: who should own this layer

The obvious objection: why doesn't Anthropic, or OpenAI, or GitHub just build this?

Partly they have. Claude Team and Enterprise admins can already push skills to the whole company and require review before anything gets published. Claude Code has plugin marketplaces that install from git. AWS has its own agent registry. For a company that runs only Claude, "governance" isn't a gap anymore.

But almost no large company runs only one agent. Engineers pick Claude Code, Codex or Cursor, and the company standardizes on none of them. No model vendor is going to build a store whose main feature is making it easy to leave for a competitor. Portability has to come from someone without a horse in the race.

There's precedent. Anthropic handed MCP to the Linux Foundation's Agentic AI Foundation in December 2025, and the Agent Skills format followed in October 2026. The file formats already have a neutral home. What doesn't exist yet is a neutral layer above them: versions, owners, approvals, rollbacks. That's the gap ai-registry is aiming at.

And Atlan's angle shows up right in the example registry. Next to the skill and the agent sat a "semantic model," a definition of business metrics. That's Atlan's core product. The bet isn't really "a package manager for skills." It's that agents and the data definitions they depend on should be governed in the same place, and Atlan already owns the second half.

The risk is just as clear. If the vendors add version pinning and org-wide rollout to their own stores, "good enough inside one vendor" beats "neutral but separate." Standards don't win on correctness. They win when the second and third big player adopt them. Right now ai-registry has one company behind it.

## What I'd build next as their PM

Three bets, in order:

**1. Make drift detection the wedge, not installation.** Installing a skill is a solved-enough problem. "Forty laptops are running an unapproved version of the payments skill" is not. Security and compliance teams will pay for that report long before developers pay for a nicer install command. Lead with the alert, and installation comes along for free.

I liked this bet enough to build a small version of it: [skill-audit](https://github.com/juhip/skill-audit). It reads the skills across your repos and reports copies that drifted between tools, same-named skills with different content, links to files that don't exist, and patterns worth a security look. Then it collects the clean ones and hands them to `aireg publish`. Run on my own 70 synced skills, it found 10 exact duplicates I didn't know I had and one piped install worth a second look. Testing it against an aireg project also caught a bug in my own tool: skills installed as links were invisible to the audit. Version 0.1.1 fixes that.

**2. Ship the MCP server before the catalog API.** The roadmap lists both. Reverse the order. An agent that can query the registry live ("is there an approved skill for refunds, and which version?") skips the install step entirely and works in every MCP-capable agent on day one. A catalog API mostly serves admins. The MCP server serves the agents, and that's where usage happens.

**3. Publish into the vendor stores instead of competing with them.** Let one `aireg publish` push the approved version into Claude's org skills, a Claude Code marketplace, and Cursor at once. The registry stays the source of truth, and the vendor stores become delivery channels. That turns the biggest threat, vendors building their own stores, into distribution.

## Verdict

Right problem, early product. The lock file and the one-copy linking are good engineering, and the semantic-model angle gives Atlan a reason to exist that a model vendor can't copy. Whether it matters comes down to one question: do companies keep mixing coding agents, or standardize on one? If they mix, someone needs to own the neutral layer, and this is a credible first attempt. If they standardize, the vendor's own store wins and this stays a nice spec.

The signal I'm watching: whether any coding-agent vendor, or a second company of Atlan's size, ships support for the spec in the next six months. That tells you whether it becomes a standard or stays one company's project.
