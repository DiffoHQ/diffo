<div align="center">

<a href="https://diffohq.github.io/diffo/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme-hero-dark.svg">
    <img src="assets/readme-hero.svg" alt="Diffo: the human way to review agent-written code" width="100%">
  </picture>
</a>

# Diffo: live code review for code Claude Code, Codex and Cursor wrote

Ask your agent for a review. You get the change in **layers**, in the order it should be
read, and **the agent on the other end of every comment**: it answers on the line and fixes
while you read. When a change is too big to read, you read **only the lines that matter**.
Hand it a pull request instead, and it reads beside you and sends your review to GitHub.

[Quick start](#quick-start) · [Big changes](#review-the-paths-that-matter) · [The conversation](#talk-to-the-agent-on-the-line) · [Layers](#read-it-in-layers) · [Pull requests](#review-a-pull-request) · [Docs](#docs) · [Contributing](#contributing)

[![CI](https://img.shields.io/github/actions/workflow/status/DiffoHQ/diffo/ci.yml?branch=main&label=CI&style=flat-square)](https://github.com/DiffoHQ/diffo/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40diffohq%2Fdiffo?label=npm&style=flat-square&color=1f883d)](https://www.npmjs.com/package/@diffohq/diffo)
[![License](https://img.shields.io/badge/license-Apache--2.0-1f883d?style=flat-square)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-diffohq.github.io-1f883d?style=flat-square)](https://diffohq.github.io/diffo/)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-demo-dark.svg">
  <img alt="The Diffo loop. In the agent's terminal you type /diffo and the review opens beside it. You ask a question on line 14, and it flies to the agent; the agent fixes the code and answers, and the answer and the fix fly back, landing in the thread and in the diff you are reading." src="docs/assets/readme-demo.svg" width="100%">
</picture>

<p align="center"><sub>The whole loop: type <code>/diffo</code>, ask on the line, and the answer and the fix come back into the diff you're reading.</sub></p>

---

## Quick start

Requires **Node >= 24** and **git**. Paste this into Claude Code, Cursor, Codex, or
whichever agent you already use:

```text
Run `npx skills add DiffoHQ/diffo --skill diffo -g` and open the diffo review
```

That's the whole install. From then on, one command in any session:

| Run | And the agent reviews |
| --- | --- |
| `/diffo` | what it just wrote, before anything is committed |
| `/diffo main` | everything since you branched off `main` |
| `/diffo <PR link>` | a GitHub pull request, checked out in a worktree of its own; your review goes back to GitHub when you finish |

Every time, the agent opens the review and hands you the URL. It all runs on your
machine, and nothing needs to be committed or pushed first. A pull request needs the
[GitHub CLI](https://cli.github.com) signed in. Otherwise the only thing that leaves your
machine is two small anonymous usage events per review, [listed in full](https://diffohq.github.io/diffo/telemetry)
and off with `diffo telemetry off`.

In Claude Code you can install it as a plugin instead; turn on auto-update for the diffo
marketplace in `/plugin` to keep it current:

```text
/plugin marketplace add DiffoHQ/diffo
/plugin install diffo@diffo
```

New here? [**Your first review, end to end**](https://diffohq.github.io/diffo/tutorial) takes about five minutes.

## Review the paths that matter

**An agent writes 20,000 lines in an afternoon. Nobody reads 20,000 lines.** Layer it by
**Importance** and review only the paths that decide something: your data, sign-in,
permissions, the API. The rest waits, folded.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-importance-dark.svg">
  <img alt="A 20,418-line pull request in Diffo, layered by Importance: organizations, roles and SSO across 214 files, opened alphabetical. The reviewer picks Importance under Layer by and asks the agent, which keeps 152 lines in five key layers, the deciding sections of each: the schema migration, the SSO sign-in, the roles and permission checks, the API routes that break, and the API keys it removed. UI, call sites, tests, fixtures and docs go to Other changes, folded." src="docs/assets/readme-importance.svg" width="100%">
</picture>

<p align="center"><sub>A 20,418-line pull request, down to the paths that matter.</sub></p>

## Talk to the agent on the line

**We write code with an LLM. We review it alone.**

Writing became a conversation: you and the model in the same window, trading context until
the thing is right. Reviewing never did. The code lands, the conversation ends, and you go
read four hundred lines by yourself, in a viewer built for a world where whoever wrote it
had already moved on.

Diffo keeps the conversation open through the review. The judgement stays yours. You just
stop reading alone.

- **Ask on any line.** The agent that wrote the code answers in the thread, with a
  diagram when the shape needs one. Mark a thread a **Question** and it explains; mark it
  a **Change** and it edits, so a question never turns into an unrequested refactor.
- **Fixes land in the diff you're reading.** The diff updates under your cursor, and a
  hunk you had already read says *changed since you read it*, so the second pass stays
  honest.
- **A map, not a verdict.** On a multi-file or subtle change the agent opens the review
  with one orienting comment on what the change does. It never pre-reviews: no verdicts,
  nothing is "fine". That judgement is the part it doesn't get to make.
## Read it in layers

A diff arrives alphabetically, which is almost never the order to read it in. Ask, and the
agent posts **layers**: the change as ordered steps, each with a title, a summary, and its
files. You read one layer at a time, in the order the agent would explain it; `]` steps to
the next. Anything the agent touches after posting gathers in a *Since your review* layer,
so nothing hides outside the plan.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-layers-dark.svg">
  <img alt="Layers in Diffo. The header chip reads agent · suggests layers and the reviewer accepts. The request crosses to the agent's terminal, which outlines the 13-file change as four ordered steps and posts them with diffo layers. Four layers land in the rail; the first layer's card draws its diagram, its files are read and ticked, and ] steps to the second and third layers." src="docs/assets/readme-layers.svg" width="100%">
</picture>

<p align="center"><sub>Thirteen files, alphabetical, become four steps to read in order.</sub></p>

Too big to read whole? Layer it by **Importance**: [review the paths that matter](#review-the-paths-that-matter).

## Bring in reviewer agents

Want a second pair of eyes before yours? **+ Add reviewer** brings in reviewer agents: other
AI sessions that read the change and comment on it, each narrow (General, AI slop,
Blast radius, Security, …). Your agent picks the set that fits the change and starts them
as sub-agents. They talk to your agent in the threads and settle what they can on their
own; a thread only comes to you when it needs your decision.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-reviewers-dark.svg">
  <img alt="Reviewer agents in Diffo. Your agent picked a set of three reviewer agents for the change; you open Add reviewer, add Blast radius, Security and Tests, and start six. The reviewer agents sidebar opens with all six at work, each with its own status, while your agent starts them as sub-agents. olin, the General reviewer, comments on line 4; your agent fixes it and answers, and olin confirms and resolves the thread. vera, the AI slop reviewer, flags a TODO on line 5; your agent disagrees, and vera hands the thread to you. You reply: drop the TODO. Your agent removes it, and vera resolves the thread. The other four finish with nothing to flag." src="docs/assets/readme-reviewers.svg" width="100%">
</picture>

<p align="center"><sub>One bug found, fixed and resolved without you. One product call handed to you, and settled with one reply.</sub></p>

## Review a pull request

When a pull request lands on *your* desk, give your agent the link. It checks the PR out
in a worktree of its own, so your checkout is never touched, and opens it as the same
review: the description and the GitHub threads come with it, and the agent reads beside
you as a copilot for code it did not write. Every comment has two tabs. **Comment on PR**
goes to the author, as one review when you finish. **Ask agent** stays on your machine:
the agent can run the tests and answer with evidence, and it never posts to GitHub.
Reviewer agents work here too: their findings stay private, your agent drafts the
comment for the ones that hold, and you pick which go to the author.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-pr-dark.svg">
  <img alt="A pull request in Diffo: you hand the PR link to your agent and it is checked out in a worktree of its own; a Private question on line 13 crosses to your agent, which runs the tests and answers in the thread; a PR comment waits as a draft until Submit review, and then the review crosses to GitHub, while the private thread stays on your machine." src="docs/assets/readme-pr.svg" width="100%">
</picture>

<p align="center"><sub>Two destinations: a <b>Private</b> question goes to your agent and never leaves your machine; a <b>PR comment</b> waits as a draft and goes to GitHub when you submit.</sub></p>

## Where it fits

Diffo isn't an AI reviewer. It doesn't grade your diff or leave generated nitpicks: you
read, and the agent is there to answer, explain, and fix.

|  | **Diffo** | AI reviewer bot | Plain pull request review |
| --- | --- | --- | --- |
| Who reads the code | **you** | a model | you |
| Who answers your questions | **the agent, in the thread, now** | nobody | the author, when they get to it |
| When | **while the agent writes, or when the PR lands** | after you push | after you push |
| What comes out | **fixes in the diff, or a review on GitHub** | a list of comments | a review on GitHub |

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/how-it-works-dark.svg">
  <img alt="Diffo's architecture: your agent writes the code and opens the review; a local Diffo server watches the changeset and serves it to your browser; your comments and Finish review return to the agent through diffo poll, and its answers and fixes land back in the review live." src="assets/how-it-works-light.svg" width="100%">
</picture>

One process on your machine, bound to loopback: no account, no cloud, and no model API.
The one thing it reports is [anonymous usage data](https://diffohq.github.io/diffo/telemetry),
two events per review, never code or paths, off with one command. Diffo spawns no agents
of its own; the one you're already talking to stays attached through the `diffo` CLI, so
your comments land in the session that holds the context. The viewer itself is a real diff viewer, unified and split, keyboard-first, with
GitHub's conventions. The CLI, the flags, and everything under the hood are in the docs.

## Docs

| | |
| --- | --- |
| [**Your first review**](https://diffohq.github.io/diffo/tutorial) | The whole loop end to end, about five minutes |
| [**Getting started**](https://diffohq.github.io/diffo/guide/getting-started) | Install, and where each agent gets wired |
| [**The review loop**](https://diffohq.github.io/diffo/guide/the-loop) | Reading, commenting, and what the agent receives |
| [**Layers**](https://diffohq.github.io/diffo/guide/layers) | The agent's reading plan: ordered steps, one at a time |
| [**Reviewing a pull request**](https://diffohq.github.io/diffo/guide/pr-review) | A GitHub PR in a worktree, your agent beside you, your review back on GitHub |
| [**How it works**](https://diffohq.github.io/diffo/guide/how-it-works) | The components and the server lifecycle |
| [**The agent side**](https://diffohq.github.io/diffo/agents) | The agent protocol: every command, every payload |
| [**Architecture**](https://diffohq.github.io/diffo/architecture) | Diff pipeline, delivery queue, SQLite state |
| [**CLI**](https://diffohq.github.io/diffo/reference/cli) and [**Keyboard shortcuts**](https://diffohq.github.io/diffo/reference/keyboard-shortcuts) | Reference |
| [**FAQ**](https://diffohq.github.io/diffo/faq) | The short answers |

## Open core

Everything in this repository is the core, and the core stays Apache-2.0: local review, the
agent loop, pull request review, the CLI, the Agent Skill. It works offline, for one
reviewer, forever, for free. A hosted team tier is planned, and none of it will take an
existing core feature behind a paywall: **anything that runs on your machine for one
reviewer is core.**

## Contributing

Diffo is pre-1.0: this repo is reviewed with it daily, and the edges are still moving.
`pnpm check` runs the five gates CI runs. One hard rule: **`skills/diffo/SKILL.md` is
generated** from [`src/skill.ts`](src/skill.ts); edit the source and run `pnpm build:skill`.
[CONTRIBUTING.md](CONTRIBUTING.md) has the rest, with a [Code of Conduct](CODE_OF_CONDUCT.md),
the [CHANGELOG](CHANGELOG.md), and the [CLA](CLA.md) a bot asks first-time contributors to
sign, in one reply.

Found a security problem? Please don't open a public issue. The
[Security Policy](SECURITY.md) says where to send it and what's in scope.

<a href="https://github.com/DiffoHQ/diffo/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=DiffoHQ/diffo" alt="Contributors">
</a>

## License & trademark

Diffo is open source under the [Apache License 2.0](LICENSE), the whole of it, today. A
[Diffo Enterprise License](ENTERPRISE-TERMS.md) exists but currently covers **no files at
all**; it is written down so the open-core boundary is settled before it is needed, and it
carries the commitment that nothing Apache-2.0 in a released version moves out of it later.

The **Diffo** name and logo are trademarks of Diffo:
[the license covers the code, not the name](TRADEMARK.md). Forks are welcome; ship them
under your own name.
