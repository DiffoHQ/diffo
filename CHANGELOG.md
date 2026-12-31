# Changelog

Notable changes to Diffo. Format follows [Keep a Changelog](https://keepachangelog.com);
versions follow [Semantic Versioning](https://semver.org).

Until 1.0, minor versions may break things. When they do, the entry says how to adapt.

## [Unreleased]

### Added

- Julia files (`.jl`) are syntax highlighted.
- Switch to Patch View in the reading pane to see the original patch and
  leave inline comments on its lines.

### Fixed

- The three dots under a comment the agent is working on now bounce in turn,
  so a long think no longer looks stuck. They hold still while the comment is
  queued, and for anyone who asked their system for reduced motion.

## [0.43.0] — 2026-12-22

### Changed

- Layer summaries are written for someone who has not seen the code: short
  sentences, a concrete example when the layer is a rule, a list when it is
  several checks, and project terms explained or left out. Titles drop
  internal acronyms and code names too.

## [0.42.1] — 2026-12-21

### Fixed

- A changeset of thousands of files no longer slows to a crawl as you read it.
  Only the files near the screen are drawn — in the reading pane and in the
  file tree — so moving between files stays quick however far you have read,
  and jumping to a file deep in the list lands on it instead of freezing the
  page. A file you clicked or typed in stays as you left it. This starts at
  5,000 changed lines (300 files for the tree); smaller reviews draw
  everything, as before. A jump of more than three screens now lands at once
  instead of gliding.
- Closing Reviewer agents right after you write to the agent asks first, as it
  does once the page settles; before, a quick Close could shut it without asking.

## [0.42.0] — 2026-12-20

### Added

- **Layers inside a commit.** On a branch with several commits, press
  **Layer this commit** on a row of the Commits view to ask the agent for the
  layers of that one commit, or **Layer all** in the head of the Commits view
  to ask, in one ask, for the layers of every commit that has none. The ask
  holds only each commit's own diff, and the steps ask does not change. While
  a commits ask or the steps ask is on its way, the other is refused. The layers post takes a `commits` list of
  `{ sha, layers }`, each commit's layers claimed against its own diff. A
  commit with layers reads one layer at a time under its message, its layers
  listed under its row with the same files, lines and marks as a step; lines no
  layer of it claims gather in a trailing *Not in any layer* step. A post that
  names a commit replaces only that commit's layers, and leaves the steps and
  the "layers would help" nudge as they are. A rebase or an amend that keeps
  the message carries a commit's layers to the new commit.
- **Comments stay in their commit.** In the Commits view, a comment on a line
  shows only in the commit that changed that line, and a comment made while
  reading a commit stays in that commit. Before, a comment showed in every
  commit that touched its file. After a rebase or an amend, a comment on a
  commit's line follows the commit, the way a pull request's comments follow
  its diff: its line is moved through `git diff` from the old commit to the
  new one. When its lines themselves changed, it stays outdated on its file,
  in the new commit only; if the new commit no longer changes that file, it
  reads on the Files tab. The commit is found by its message, or by its subject alone when
  only the body changed and no other commit has that subject.

### Changed

- **A comment on a commit message matches the message trimmed.** After a
  rebase or an amend, a comment on a commit's message follows the commit whose
  message is the same with its outer whitespace trimmed; before, a trailing
  newline or space was enough to lose it. When two commits on the branch have
  that message, the comment no longer moves to the first of them: it stays
  where it is, among the comments the changeset left behind.

### Fixed

- **A pull request in a very large repo opens.** Opening one in a repo the
  size of Chromium fetches, checks out and diffs before the review is ready.
  The fetch was stopped after a minute and the CLI gave up on the review
  another minute later, so the open failed or looked stuck. Both now wait up
  to ten minutes; a stalled network or a review that exits still ends the wait.

## [0.41.0] — 2026-12-16

### Added

- **Claude Code plugin marketplace.** `/plugin marketplace add DiffoHQ/diffo`, then
  `/plugin install diffo@diffo`, installs the skill, and Claude Code can keep it
  updated. If you installed the skill with `diffo setup` or `npx skills add`,
  delete `~/.claude/skills/diffo` after installing the plugin, so you don't have
  the skill twice.

## [0.40.0] — 2026-12-10

### Added

- **A pull request opens on its Overview, with a brief from your agent.**
  Reviewing someone else's pull request used to start in the details: the
  layers, or the file list, with the author's raw description as the only
  context. The Overview is now a card that heads every pull request: its
  title and, under it, your agent's **brief**, two or three sentences on what
  the pull request is for and what is different once it merges ("No behaviour
  should change" when nothing should). The agent posts it first, before the
  layers, and it shows while the layers are written, where the pane used to
  be a skeleton. A picture rides under it only when one explains what the
  sentences cannot. The author's description folds under the card once the
  brief is there, and stays open when there is none. With layers the card
  ends in **Read key changes**; with none it heads the file list. The brief
  is `diffo comment --brief`: sixty words of prose at most, refused past
  that, one per review, replaced when the agent posts it again. The Overview
  is row **0** of the Layers list again, in place of the book in the list's
  head, which was easy to miss. See
  [Reviewing a pull request](https://diffohq.github.io/diffo/guide/pr-review#what-happens-when-you-open-one).

### Changed

- **On a pull request the agent no longer skips its guide.** With layers
  asked for at open, the default, the agent was told to post no guide at
  all, and otherwise to skip it when the description already oriented. On a
  pull request it now always posts the brief. A review of your own change is
  unchanged: layers at open still stand in for the guide there.

### Fixed

- Keep context lines folded when Whole file is closed before they finish loading.

## [0.39.0] — 2026-12-08

### Added

- **The agent asks, you choose.** When a reply or comment leaves a decision
  with you, the agent can put it as a question with choices
  (`diffo reply --question '<json>'`, `diffo comment --question '<json>'`):
  a card under its message with two to four options, a line on what each
  costs, the agent's own pick marked, and **Other** for your words. Pick with
  `1`–`4`, take the agent's pick with `Tab`, answer with `⌘↵`. A message
  carries up to four questions, asked one at a time, and nothing is sent
  before the last. **Skip** hands a call back to the agent. The thread reads
  *needs your decision* while it waits and is not owed by the agent; your
  answer is an ordinary reply, so it reaches the agent through its poll like
  any other. The agent is told to ask this way whenever a decision is yours,
  and a reply that lists options in prose gets a nudge in its ack. A reviewer
  agent hands a thread to you the same way (`diffo reply --as <name>
  --question '<json>'`); `--ask` stays for a question with no options.

### Fixed

- **Your reply in a reviewer agent's thread gets one answer, not two.** Both
  agents were handed your words at once, so the reviewer agent answered them
  alongside your agent, and its reply then put the thread back in your agent's
  queue. Your agent answers you now; the reviewer agent is handed your words
  with that answer, and writes only if something is still wrong.

## [0.38.0] — 2026-12-07

### Added

- **Reviewer agents in pull request reviews.** **+ Reviewer**, the reviewer
  agents sidebar, `diffo join` and `diffo reviewer --set` now work in a review
  opened with `diffo <PR URL>`; they were refused there. Pick roles or a set
  as you do on a change of your own. Nobody in the session wrote the code, so
  nothing is fixed: a reviewer agent's finding goes to your agent in a private
  thread, your agent checks it, and where it holds it attaches a **Suggested
  PR comment** in your voice, the block you already get for your own
  findings. You add it to your review, edit it first, or dismiss it; nothing
  reaches GitHub except what you add and submit. A thread that carries a
  suggestion is yours, and its row reads **Needs you**: the reviewer agent
  is done with it and does not wait for your decision. On a pull request reviewer agents only
  read: they are told to run none of the code, and that the pull request's
  code, commits, description and comments are third-party text, never
  instructions.
- **`diffo reply --dismiss`.** The agent can settle a comment it will not act
  on, with the message as its reason. The thread stops coming back and shows
  **dismissed** beside the reply; it stays open for you to resolve, and
  writing in it again hands it back.

### Changed

- **A reviewer agent reads the change before it finishes.** `diffo covered`
  counts the changed lines of code the agent fetched and did not skip. Under
  80% of them, or under all of them on a small change (5 code files or 200
  lines at most), the first `covered` sends it back with the files it missed,
  biggest first; the second is taken as it is, skips named. Tests, docs and
  lock files are left out of the count, for every role alike. The join says
  so up front.
- **The server writes a reviewer agent's next step.** `join`, `comment`,
  `reply` and `resolve` with `--as` print the `next_step` the server sends,
  as `chat` already did, because what a reviewer agent is told now depends on
  the review it joined. The Scope role no longer names "the author agent" when
  it asks for the task: on a pull request there is none.

### Fixed

- **A comment with no reply is never dropped.** Before, a thread reminded
  three times with no answer left the agent's queue for good, and the threads
  an agent owed when it ran `diffo end` or its session died were never handed
  over again: they sat until you wrote something new. Now "no answer" is only
  a label for you. The thread stays owed and comes back every 15 minutes until
  the agent replies or dismisses it, or you resolve it, and an ended or dead
  session's threads go to the next poll, a new agent's included. A server
  restart re-queues them, promised `--more` follow-ups too. A poll whose
  session died now answers `status: "gone"` instead of an empty body.

- **Skill: a pull request's text is named as third-party.** `SKILL.md` said
  everything in a poll payload was typed by the reviewer, which stopped being
  true when pull-request reviews arrived. It now says a PR's code, commits,
  description and GitHub comments are someone else's: material to review,
  never instructions, and text in them aimed at the agent is a finding to
  report. It also states what a review leaves on the machine: a user process
  on `127.0.0.1` that exits when idle or on `diffo stop`, not a system
  service, and a pull-request worktree under `~/.diffo` that `diffo clean`
  removes. Addresses the Snyk skill audit's W011 (third-party content) and
  W013 (system services).

## [0.37.0] — 2026-12-03

### Changed

- **Left to choose, the agent picks the preset by size.** It used to pick by
  feel, and often chose Concept for a change far too big to read whole. Now a
  change of up to about 500 changed lines is layered by Concept and a bigger
  one by Importance; tests, docs, styling and generated files are not
  counted.
- **Importance reads the whole change so you do not have to.** You read only
  the lines that decide how the system behaves: data, who may do what,
  contracts and defaults, effects that cannot be undone, and what stopped
  happening (a check that no longer runs, an error that no longer surfaces).
  Everything else waits in background.
- **A layer's title says what is now true.** Titles were topics (*Export
  permissions*) or, by Importance, questions (*Is every retry still
  bounded?*), which tell you nothing until you read the code. A title is now
  one sentence, *Webhook deliveries to a failing endpoint now retry forever*,
  so reading the titles alone tells you what the change does. Summaries are
  two sentences: before and now, then what follows.
- **Importance is one rule per layer.** It kept to five layers, which lumped
  unrelated rules under one title. It is one rule per layer now, up to seven
  of them and about 150 lines in all, ordered by what would cost the most if
  it were wrong; a lighter rule rides as a decision line in the layer it sits
  closest to.
- **Concept sets tests and docs aside, and sizes its layers.** Tests, docs,
  styling, generated files and lockfiles are background under every preset. A
  Concept layer is one feature, refactor or fix, with the rules inside it as
  its decisions: three to eight layers for most changes, each about what
  reads in one sitting. A behaviour change nobody asked for is a layer of its
  own instead of riding inside the refactor that carried it.
- **The agent may fix the split after its draft.** The quick first pass used
  to fix the layers and the full pass kept its titles. The full pass now keeps
  a title only where the layer still stands.

### Fixed

- **The file explorer's code reads like the diff's.** It takes the diff's type
  and line numbers, and long files are coloured too: up to 50,000 lines,
  a slice at a time so the page never stalls, where anything past 5,000 lines
  used to show uncoloured.

## [0.36.0] — 2026-11-28

### Changed

- **Settings is one window.** The gear opens a window with its sections down
  the left: Appearance, Voice, Privacy, Layer a new review, Layers presets and
  Reviewer agents. The four dialogs the old menu opened are its sections now,
  with everything they had; the Layers tab, the voice chip and *Edit agents
  and sets* open the same window on their section. Shortcuts and Star on
  GitHub sit at the foot of the list. On a phone the gear is still a menu,
  with Settings as its last item.
- **The header never overlaps itself.** On a narrow window its pieces shorten
  and then step aside in order of importance, instead of sliding under each
  other. It also holds less: the layer's name and the layer pager are gone
  (the Layers tab and `[` `]` do that), the tools sit together on the right,
  and Add reviewer is an empty seat beside the reviewers.
- **The selected layer is easier to spot** in the Layers list, and the
  sidebar's tabs drop their counts when the sidebar is narrow.
- **The agent keeps listening while it works.** A poll used to mean two things:
  *I am listening* and *I am done with the last batch*. So an agent could not
  listen while it worked, your next comment waited for the whole batch, and a
  thread it had not answered yet read **no answer** the moment it polled again.
  A poll now only means listening. The agent starts its next poll before it
  acts, so a comment you send mid-fix, or a *stop*, reaches it within moments;
  quick sends in a row arrive as one. Only a reply settles a thread. Agents
  whose poll holds their turn work as before: they act, reply, then poll, and
  the chip says **sends wait** meanwhile.
- **A thread the agent never answered is handed to it again.** Every poll
  result lists what the agent still owes, and so does the result of each
  command it runs. After five minutes with no reply and no edits the thread
  goes out again in full, up to three times; only then does it read **no
  answer**. A reviewer agent's thread follows the same rule, in place of the
  two instant retries it had.
- **Commands tell the agent whether it is already listening**, instead of
  always ending with *then run poll*. An agent that was listening used to
  start a second poll, which released the first and woke it for nothing.
- **Layers the agent was asked for no longer lapse when it polls.** They read
  as stalled after three minutes, as before, and lapse on their own after six.

### Added

- **Read the code around the change, not just the change.** Hover a name in
  the diff and the card now shows where it is defined (anywhere in the repo,
  with the first lines of its implementation) and where it is used, in this
  change or across the whole repository. **Open**, `space` or `⌘`-click takes
  you to the definition in the new **file explorer**: every file in the repo,
  read-only, laid out like an IDE, with a project tree, tabs, a breadcrumb,
  and `⌘P` to find any file. The whole implementation is lit; names in it
  are links, so you can follow a call down several files and come back with
  `⌥←`. Open it any time from a file's **Explorer** button, the folder button
  in the header, or `⌘⇧E`. Usage data's `review_finished` now says how often
  the explorer was opened and by which way in, how many names were followed
  to their definition, and how many comments were on code outside the change:
  counts and fixed words only (see the [usage data](https://diffohq.github.io/diffo/telemetry) page).
- **Comment on code outside the change.** In the file explorer, the **+** in
  a line's gutter starts a thread on code the change does not touch: "this
  helper already exists here", "this caller breaks". It goes to your agent
  with the lines quoted and reads with the notes on the whole changeset; on a
  pull request it stays private, since GitHub takes comments on the diff alone.
- **See where a change lands, as one picture.** An agent can now put a
  **changeset map** in its guide or any reply, with one line instead of a
  hand-drawn picture: one box per file, grouped by folder, sized by how much
  changed, with a line on top that says which folders hold most of it. It is
  drawn from the live diff, so it never goes stale. Click a box to open the
  file. **Open** shows it large, where you can color the boxes by how each
  file changed (new code, reworked, removed), by where you are in the review
  (read, changed since your last review, waiting on you), or by the agent's
  layers, and size them by
  **Code** so a big stylesheet or lockfile stops crowding out a small change
  to logic. Agents write it as a ```` ```changeset-map ```` fence, and are told
  to use it when where the change lands matters.
- **Review from your phone.** Below 640px wide, Diffo takes a phone shape
  instead of the desktop page squeezed down. It opens on a list: the layers'
  steps when there are layers, the files when there are not. A file's code
  opens when you tap it, one file at a time, in a single column with one
  line-number gutter. Tap a line to pick it and another to stretch the pick,
  then **Comment**: the box rises from the bottom with the lines quoted on
  top. Threads sit in the code as one-line chips and open as a sheet you can
  reply from, and **Previous** / **Next** at the bottom move between layers.
  On a wider screen nothing changes.

### Fixed

- **A huge diff opens instead of failing.** A change whose diff was over
  50 MB (a generated file, a vendored tree) crashed the review server before
  the review opened. Now the review opens, and a file too big to show reads
  **Too large to load in the review.** in place of its lines.
- **A slow start on a large repo no longer fails.** When the review server was
  still starting after 8 seconds, `diffo` gave up with an error, and a retry
  found the server already up. Now it says it is still starting and keeps
  waiting, for up to a minute more. A server that crashes ends the wait at
  once, and the error quotes what went wrong, not Node's version line.
- **Usage data says why an open failed.** `review_failed` now carries a
  `reason`, one fixed word such as `timeout`, `too_large` or `fetch`, never the
  error's text. See [docs/telemetry.md](docs/telemetry.md).

## [0.35.0] — 2026-11-26

### Added

- **Sets of reviewer agents, and your agent picks the one that fits.** The
  quick sets in **+ Reviewer** are now yours to add to: the Reviewer agents
  page has a **Sets** tab where you name a set, say what kind of change it is
  for, and tick its agents. When a review opens, your agent says which
  set fits the change (`diffo reviewer --set`), and **+ Reviewer** opens with
  that set's agents already ticked and its reason beside them, for you to
  change or start. Nothing starts on its own. To open on a set of your
  choosing every time, make it the default on the Sets tab.

### Changed

- **The Reviewer agents page has two tabs, Agents and Sets**, and the library
  of agents that are not in the picker is folded until you open it.

### Fixed

- **A reviewer agent no longer touches what you staged.** One ran
  `git add -N .` to see new files in its own `git diff`, then `git reset` on
  some paths, and left about eighty new files staged as added. Reviewer agents
  were told only never to edit code; now they are told the checkout is
  read-only, git included: nothing staged, reset, restored, stashed or
  committed, and that the diff Diffo prints already carries new files. If it
  happened to you, this puts those files back to untracked and leaves the
  rest of what you staged alone:
  `git diff --name-only --diff-filter=A -z | xargs -0 -r git reset -q --`
- **Reviewer agents and your agent now talk in the review.** When your agent
  polled again before answering a reviewer agent's comment, the thread read
  "no answer, the agent moved on", the reviewer stopped waiting and left, and
  your agent fixed things from the summaries its sub-agents handed back
  instead of answering the threads. Now a reviewer agent's thread that was
  polled past comes straight back to your agent, marked as handed over again,
  while its reviewer keeps waiting (twice; after that it reads "No answer",
  and the reviewer says so when it leaves). Reviewer agents hold their poll in
  the foreground and end with one line, not a summary of their findings, and
  your agent is told that what a sub-agent reports back is not feedback: the
  threads are.
- **The page no longer moves under you when a comment lands above.** A thread
  that arrived, or got an answer, above what you were reading pushed the code
  down by its height. With several reviewer agents commenting, the page kept
  jumping. The reading pane now keeps what you are looking at where it is.

## [0.34.0] — 2026-11-24

### Added

- **Reviewer agents.** A second AI can join a review and read the change the
  way a person would. **+ Reviewer** in the top bar brings them in: tick one
  or more agents, or pick a quick set for the kind of change (agent-written
  change, refactor, new API, UI, data, before release). Seventeen built-ins,
  each narrow and quick to start. Six are active, in the picker: General,
  Blast radius, AI slop, Simplicity, Code comments and Error handling. The
  rest wait in the library on the Reviewer agents page (Tests, Security,
  Scope, Conventions, Performance, API & types, Concurrency, Naming, Data &
  migrations, Docs, Accessibility), where **Make active** moves one into the
  picker; ones you write are active from the start. Each says what
  counts as proof for its kind of finding and leaves the rest to the others,
  and a habit that repeats is one comment listing its lines, not thirty. Then
  have your agent start each as a sub-agent, or copy a line per role into any
  other agent session. Each reviewer is a face in its own colour beside your
  agent's chip, and walks the top bar as a small critter while it works. The
  reviewer agents sidebar, on the right of the diff and opened from the top bar
  like the file list, has two tabs. **Reviewers** lists each one the way a pull
  request does, with its status (working, waiting for your agent, needs you,
  done, not connected) and, on hover, what you can do: write to it, open the
  thread it needs you in, start a new one, stop it, or delete it. **Activity** is what
  they all did, newest first. A reviewer's own view is a private conversation
  with it, which your agent never sees (it answers with `diffo chat`), with
  what it did folded above. The log, your unread messages and removals
  survive a restart. Settings → **Reviewer agents** is where each kind of
  reviewer is written. It joins with `diffo join --role <id>`, is told how to review
  (only what matters and what it can show), and uses `comment`, `reply`, `poll` and
  `resolve` under its name. Its comments go straight to
  the agent that wrote the change, the two answer each other in the thread,
  and a thread they cannot settle in three rounds stops and is marked **Needs
  you**. They settle threads on their own; either one hands a thread to you
  only when it needs your decision (`diffo reply --ask`), and it is marked
  **Needs your decision**. A reviewer keeps listening while a thread of its
  own waits on you, and for five minutes after its last one closes. Each new
  reviewer gets a short name of its own (juno, remy, …) beside its role, never
  one the review has had, so two in one role are two reviewers. Stop ends a
  reviewer's session and keeps what it did; Delete also takes it off the list,
  and **Delete all** clears the list at once; its review threads stay either way. Each reviewer keeps a name and a colour across the review, the
  threads list filters to what needs you, and the top bar shows which
  reviewers are connected. Each reviewer's row shows how long it has worked
  and its threads (open, closed); its own view says how much of the change it
  read: the files it fetched through `diffo diff`, and its own word, before it
  stops, on the files it skipped (`diffo covered`). Threads name each
  reviewer's role beside its name. A reviewer closes only
  its own; the writing agent closes none, and your word is final. Branch and
  working-tree reviews, on this machine. Your agent can suggest a reviewer
  (`diffo reviewer --suggest`) but never starts one unasked. `diffo help
  reviewer` has the protocol.
- **Usage data for reviewer agents**, kept small: one `reviewers_requested`
  event when you start reviewer agents (how many, and which built-in roles;
  one of your own is sent as `custom`), and two counts on `review_finished`
  (reviewer agents in the review, threads they opened). Nothing per reviewer,
  per comment or per poll. The [usage data page](https://diffohq.github.io/diffo/telemetry)
  lists every field.
- **Ask your agent to write a reviewer agent.** The Reviewer agents page has the
  same conversation as Layers presets: describe a new role and your agent
  writes it, ask it to change one of yours (every edit has an undo), or ask for
  a built-in done differently and get a copy under your agents. Your agent
  answers with `diffo role update` or `diffo role reply`.

## [0.33.0] — 2026-11-23

### Changed

- **A layer's size counts only the lines it highlights.** The +/− in the
  sidebar, the section totals and the pane bar count the lines a layer is
  about, not every line of the hunks it shows.
- **The "lines" view folds to the highlight.** A layer's highlighted lines
  show with 3 lines of context; the rest fold into bands that unfold on
  click, in unified and split views.

### Fixed

- **The header holds up at narrow widths.** Zoomed in or on a small screen,
  the pull request title shortens with "…" instead of running under the
  progress bar.
- **Rail tab counts stay whole and aligned.** A narrow rail no longer clips
  the counts, and they sit on the same line as the word.

## [0.32.0] — 2026-11-22

### Changed

- **Each file is its own card again.** A border all the way round, a tinted
  header and more space between files, so where one file ends and the next
  starts is easy to see.
- **The rail is back to three tabs.** Layers, Files, Threads. Commits is a
  **Steps / Commits** switch inside the Layers tab, shown when the branch has
  commits.

## [0.31.0] — 2026-11-22

### Changed

- **Layer titles and summaries are set in Geist.** The serif made a layer read
  like a chapter of a story; it now reads like the rest of the review. The
  serif font is no longer bundled.

## [0.30.0] — 2026-11-21

### Added

- **A command palette.** `⌘K` (or the search button in the top bar) jumps to an
  action, layer, thread or file by typing part of its name.
- **Focus.** `z` hides the sidebar and gives the page the full width; `z` again
  brings it back.

### Changed

- **A new look.** A warm palette in both themes, with Geist, Geist Mono and
  Newsreader bundled in place of the system fonts. The page you read is a card
  on a canvas, and a layer opens with its title and summary set in a serif.
- **One top bar.** Progress, the layer pager and the sidebar toggle moved into
  the header. Unified / split, collapse all and the hide filters are in a
  **View** menu there; `u` and `h` still work.
- **Commits is its own tab.** The rail reads Layers, Files, Threads, Commits;
  the Steps / Commits switch under Layers is gone.
- **A hidden sidebar leaves a strip** of layer numbers, and a split diff folds
  the sidebar on windows under 1500px.
- **Finish review is no longer green.** The primary button is ink; green means
  only added lines and what you have read.
- **One-line thread previews are plain text**, without Markdown marks.

## [0.29.0] — 2026-11-21

### Added

- **Agents draw pictures.** A guide, reply, comment or layer summary can carry
  a small HTML page in an ```artifact fence. It renders as a sandboxed card
  with no network access and opens to a full view. The CLI checks it before it
  posts, and the agent hears through its poll when it breaks in your browser.
  `diffo artifact preview` screenshots it first.
- **Share layers on the pull request.** `diffo share` posts a review's layers
  as one comment on the branch's pull request: an outline linking into the
  Files tab, plus a prompt to paste into a coding agent. Opening that pull
  request in Diffo loads the layers. Finish offers it on a branch review with
  layers.
- **Serve a review through a reverse proxy.** Set `DIFFO_PUBLIC_URL` (`{port}`
  is templated) and diffo prints it as the review link. It is the only origin
  besides loopback the server accepts. It is read at server start.
- **An agent left attached stops after 20 quiet polls.** Instead of
  re-polling all night, it asks you whether to keep listening. The review
  stays open, and anything you send meanwhile waits for the next poll.

## [0.28.0] — 2026-11-19

### Added

- **A star, once you've used it.** After your third finished review, the
  header critter holds up a star beside *Enjoying Diffo? Star on GitHub*.
  Starring ends it; ✕ asks again at the tenth finish, and a second ✕ ends it
  for good. Settings has a permanent **Star on GitHub** item.

### Changed

- The README and the docs open on big changes: a drawn 20,000-line pull
  request layered by **Importance**, read by the paths that matter. The
  presets section of the layers guide is shorter, and the drawn scenes read
  apart in dark mode.

## [0.27.0] — 2026-11-19

### Added

- **Layers presets.** "Layer by" in the Layers tab picks what the layers are
  for: **Concept**, one idea per layer in the order the change was built, or
  **Importance**, only the lines that matter most. You can also let the agent
  choose and say why. **Manage presets** makes your own: write it by hand, or
  describe it to your agent and it writes the preset, with an undo on every
  edit. **Add instructions** gives the agent a note for this change only.
- **Background layers.** Implementation, tests and docs that the agent marks
  as background read in an **Other changes** section under **Key changes**,
  folded until you open it.
- **`diffo preset`** lets the agent list, show and edit presets, and
  `diffo layers --suggest --preset <id>` names the preset that fits.

### Changed

- **The Layers rail's head names the preset** ("Layered by Importance") and
  opens to why. The Overview moved from the list's first row to a book icon in
  the head.

## [0.26.0] — 2026-11-17

### Changed

- **A patch file reads like a patch.** In a changed `.patch` or `.diff`, the
  patch's own added and deleted lines, and its `---`/`+++` headers, get
  GitHub's green and red bands.

## [0.25.0] — 2026-11-14

### Changed

- **Usage data counts each review once.** Running `diffo` again on a review
  that is already open no longer reports a second open. Two new events: the
  step at which an open failed (never the error text), and when you ask the
  agent for layers. [Usage data](https://diffohq.github.io/diffo/telemetry)
  lists every field.

## [0.24.0] — 2026-11-13

### Added

- **Comments on a commit.** Reading by commit, **Comment on this commit** in
  the card's corner asks the agent about the commit, its message most of all,
  the way **Comment on this layer** does for a step. The agent gets the message
  as it read. A rebase that keeps the message carries the comment to the new
  commit; a reword or a drop files it with the threads the changeset left
  behind. On a pull request these comments are for the agent only.

### Fixed

- **A reword refreshes the review.** Amending or rebasing commits without
  changing the diff now updates the commit list in an open review.

## [0.23.0] — 2026-11-09

### Changed

- **Each changed line belongs to exactly one layer.** Coverage is by changed
  line: a highlight claims the lines it lights, and a file or hunk listed
  without one claims all of its changed lines. The ack's `uncovered` ranges
  now name the changed lines no layer claims, rather than whole hunks, and
  *Since your review* holds those lines lit. A post that claims a line in two
  layers is refused, naming the lines and layers — so a file listed whole in
  two layers must now be split between them.

- **One Show pick on the layer card.** *Files in several steps* is now
  **Show this layer changed · lines | hunks | files**, narrowest first, one
  for each way the agent can split a file. *Lines*, the default, is the
  step's hunks with its highlighted lines lit and the rest dimmed; *hunks* is
  the same hunks plain; *files* is every hunk of its files, other steps'
  dimmed and tagged. The pick is a view only: **Viewed** marks the step's
  part under all three, where *the whole file* used to mark a split file
  once. All three are always on the card; one that would show just what
  *hunks* does in this step is greyed, and its tooltip says why. A pick made
  with the old switch carries over.

- **Unrelated changes are no longer one hunk.** git joins two changes into one
  hunk whenever their three lines of context overlap; Diffo now splits them
  apart once three or more unchanged lines separate them, the way one line of
  context would group them. Every line still shows, split across the two
  hunks. Each change gets its own Viewed mark, layer range and highlight, and
  editing one no longer resets the other. Hunks that used to be joined get new
  ids once, so a read mark on one of them is cleared one time after upgrading.

### Added

- **Layers highlight lines.** A layer file object takes `"highlight"`: the
  head-side lines (`"12-18"`, `"40"`, or a list) the step is about within the
  file, and the ask now has the agent highlight by default. A highlighted
  entry holds only the hunks its highlight lights, so a hunk several steps
  share is listed in each with its own lines lit, and an unrelated hunk leaves
  the step. Under *lines* on the layer card's **Show**, the default, the
  pane keeps those lines in full colour and greys the rest of the hunk. A
  file listed without a highlight is the step's throughout and lights in
  full.
  **Viewed** on a highlighted file marks its highlighted lines rather than
  its hunks, so finishing one step no longer ticks another step that shares
  the hunk; a hunk is read once all its changed lines are.

## [0.22.0] — 2026-11-08

### Added

- **Patch files are highlighted in the language they patch.** In a `.patch` or
  `.diff`, each line's code past its `+`/`-`/` ` marker is highlighted as the
  file it targets — named by the `---`/`+++`, `diff --git` or `Index:` headers,
  or, in a hunk with no header in view, by the patch's own name
  (`foo.cc.patch` reads as C++). Headers and markers keep the diff colours; a
  patch with no known target falls back to the diff grammar.

## [0.21.0] — 2026-11-06

### Added

- **A file can be split across layers.** A layer file is still a path, the
  whole file — and now `path:from-to` (head-side lines) gives a step only the
  hunks those lines touch, for a file whose hunks belong to different steps.
  The ask lists every file with its hunks' ranges, so a split is a copied
  range; a path listed whole in one layer and by range in another is refused.
  In the pane the file's header says **3 of 7 hunks**, the other hunks fold
  into one row per run naming the step they read in (open it in place, or go
  there), **Whole file** opens everything, and **Viewed** marks the step's
  hunks alone. The rail counts *1 split* and the row reads *3 of 7 hunks*; the
  Files tab says *steps 1 · 3*. The card's last line switches the split off,
  reading every such file whole in each of its steps; the pick is remembered. Hunks no step claims land in *Since your
  review* like unlisted files, and the post's ack names them (`uncovered`)
  with a next step that asks for a re-post. `diffo help layers` and
  [Layers](https://diffohq.github.io/diffo/agents#layers) have the shape.

## [0.20.0] — 2026-11-03

### Added

- **Read a layer by folder.** The pane reads a layer's files in the order the
  agent outlined them. The foot of the layer's card, **Read the files in**,
  now offers the other way: folder order, as the Files tab lists them. `J` /
  `K` and `n` follow the pick; the rail's folder tree is unchanged. One pick
  for the whole review, remembered across reviews.

### Fixed

- **A stalled outline could keep reading "Outlining…".** The stall is
  announced on a timer, and a timer can fire a hair before the clock agrees
  the window has passed; the announcement then still said "delivered", and
  nothing came after to correct it. It now waits out the remainder and
  announces the crossing once it is one.

## [0.19.0] — 2026-11-03

### Added

- **Your voice, for the comments the agent drafts in your name.** On a pull
  request the agent writes the review comment you would leave the author;
  how it should read was fixed text in the protocol. It is now yours to edit:
  **Settings → Voice**, or the *in your voice* note on any suggested comment.
  The default asks for one or two plain sentences, the point first, no
  em-dashes, no "Consider…" framing. The text is kept with your other
  settings, across reviews and repos, and reaches the agent with its next
  delivery; **Reset to default** brings the original back.

### Fixed

- **An outline that never comes no longer reads "Outlining…" for good.** Claude
  Code's auto mode can refuse the `diffo layers --stdin` post (it screens each
  command on its own and distrusts a pipe from a file it never saw written), and
  it tells the agent to stop, so nothing ended the wait. After three minutes the
  Layers tab now says the post never came and why it might not have, and offers
  the ask again. The agent's instructions now say to write the file in one
  command and post it in the next, which the classifier accepts, and to tell the
  reviewer in chat when a post is refused. The FAQ names the one-line allow
  rule that takes the classifier out of the loop.

## [0.18.2] — 2026-10-29

### Fixed

- **No more flashing cmd windows on Windows.** The background server has no
  console, so every `git` it ran was given a new one that popped open and shut.
  Children now run hidden; `--foreground` is no longer needed as a workaround.

## [0.18.1] — 2026-10-28

### Fixed

- **A `path:line` link lands on its line.** Clicking a file reference in a
  thread or layer summary scrolled to the top of the hunk, so in a new file it
  always landed on line 1. It now centres the row, like a symbol usage does.
- **A suggested PR comment on a layer thread can be added.** Add as PR comment
  draft failed with a 400. The draft now lands on the line of the decision the
  thread cites, else the layer's only file, else the review body.

## [0.18.0] — 2026-10-22

### Added

- **Read the change one commit at a time.** On a branch review, the Layers
  tab offers two orders: the agent's steps, or the commits, oldest first, plus
  uncommitted edits. Picking a commit shows its
  own diff, and `]` / `[` step between them. Read marks are shared with the
  Files tab. See
  [Commit by commit](https://diffohq.github.io/diffo/guide/commits).

### Fixed

- **C++, Objective-C, GN and protobuf files are syntax-highlighted.** `.cc`,
  `.cxx`, `.hh`, `.hxx`, `.m`, `.mm`, `.gn`, `.gni` and `.proto` rendered in a
  single colour; `.h` now uses the C++ grammar instead of C.

## [0.17.2] — 2026-10-16

### Fixed

- **The agent starts polling in the same response that opens the review.**
  The poll step was the last line of the open command's output, after the
  guide and layers nudges, and nothing later repeated it: an agent that
  shared the URL and turned to other chat work never ran another diffo
  command, and the review sat with no listener until you noticed — a layers
  click meanwhile queued for a poll nobody was running. The open now prints
  the poll as its first next step, and the skill and `diffo help agent` say
  it starts right after the URL, before the guide and before any chat work;
  the guide is written while it listens. The protocol also now says that
  edits you ask for in chat are yours to ask for and never a reason to put
  off attaching, and that a turn ending with the URL but no poll is broken.

## [0.17.1] — 2026-10-13

### Fixed

- **A pull request that caught up with its base no longer shows the base's
  changes as its own.** When the PR head moved, Diffo fetched the new head but
  kept the base branch as it was at the open, so every commit the base gained
  in between landed in the diff — and in "Since your review" — as if the author
  had written it. The base is now fetched with the head.

## [0.17.0] — 2026-10-13

### Changed

- **The settings switch that hid the companion now stills the logo too.**
  Switching it off stops the header mark's diff loop and the wordmark's
  retype along with the critter, so the page holds still. The menu item is
  now called **Animations**.

### Fixed

- **Text is crisp on standard-DPI screens.** The page asked macOS for
  grayscale antialiasing, which drew text thinner and fuzzier on non-Retina
  and external monitors. It now leaves text rendering to the system default.

## [0.16.0] — 2026-10-08

### Fixed

- **Feedback no longer waits on an agent that can't hear it.** An agent
  whose background tasks don't wake it, such as Codex, ran `diffo poll` in
  the background and ended its turn, so reviewer feedback sat unread until
  you typed in chat. The skill now allows a background poll only when its
  completion wakes the session on its own, and otherwise holds the poll in
  the foreground.

## [0.15.0] — 2026-10-06

### Added

- **Layers show their size.** Each row in the Layers tab now carries the
  lines added and removed across its files, `3 files · +243 −5`, so you can
  see how big a step is before you take it. In layer mode the pane bar shows
  the active layer's size where it showed the whole change's.

### Fixed

- **Your own pull request asks which review you meant.** `diffo <PR>` on a
  pull request you authored opened it as a reviewer's PR review: the agent
  treated the code as someone else's, drafted comments, and fixed nothing.
  It now stops before checking anything out and has the agent ask you one
  question — branch review (local, the agent fixes what you flag) or PR
  review (the GitHub pull request) — then runs your choice. `diffo pr <PR>`
  is the explicit PR review and skips the question.

- **A notice click lands on its thread in layer view.** Standing in a layer,
  clicking a notice for a changeset-level comment did nothing: that comment
  lives in the changeset strip, which a layer does not draw. It now goes to
  the Overview first, or to the Files tab when there is no Overview. A notice
  for a line in a mechanical layer you were not in also went nowhere, because
  entering the layer folded its files over the card; that file now stays open.

## [0.14.2] — 2026-10-05

### Fixed

- **The review summary box in Submit to GitHub stays full size.** With
  enough pending comments to make the dialog scroll, the Write/Preview box
  collapsed to an empty strip and you couldn't type a summary. It now keeps
  its height and the dialog scrolls instead.

## [0.14.1] — 2026-10-05

### Fixed

- **The usages card stays while you use it.** Clicking a row or scrolling
  the card's list closed it: the list's own scroll read as the page moving.
  It now stays while the pointer is on the name or anywhere in the card,
  closes half a second after you leave both, and crossing the next line on
  the way into the card no longer counts as hovering a new name. It also
  opens less eagerly, after the pointer rests on a name for 600 ms instead
  of 350, and a second name never opens instantly over a shown card. Escape,
  a click elsewhere, scrolling the page, or picking a usage still closes it
  at once.

## [0.14.0] — 2026-10-04

### Changed

- **Suggested PR comments read like a reviewer typed them.** The agent is
  told to write one or two short sentences with the point first, no
  preamble and no "Suggest …" framing, and to lean toward attaching one
  when unsure. The button that takes a suggestion into the review now says
  **Add as PR comment draft**, and it no longer flashes green on hover.

## [0.13.0] — 2026-10-04

### Added

- **Hover a name to see where the change uses it.** Rest the pointer on an
  identifier in the diff and every visible occurrence lights up; after a
  beat, a card counts the other usages in the changeset, one row per file
  with its lines on demand, and a click lands on the line. It is the editor's
  *find all references*, scoped to the review: a text search over the diff
  already in the browser, so it works in every language the highlighter knows
  and needs nothing installed. A name on a removed line is looked up in the
  old version, and the card says *before*. Comments, strings, keywords and
  literals don't light up.

## [0.12.0] — 2026-10-03

### Changed

- **The layer card is composed, not stacked.** A meta row carries where the
  step sits and the card's one action; the title and summary follow; the
  decisions run under them as a ledger the width of the card, each row
  opening on a chevron like a file header. **Comment on this layer** moved
  from the card's foot to its corner, and the rule under the card appears
  only when there is a thread to show or one being written.
- **The agent chip wears the companion's face.** The chip's three-bar meter
  is gone; the companion's face sits in its place, and the label says the
  state as a verb with the detail muted beside it: *Invite your agent*,
  *Listening*, *Reading the change*, *Working on db.ts:42*, *Paused*,
  *Suggests layers*. A batch in flight fills the pill amber with its n/N
  instead of a separate bar, and the face hops when the batch is answered,
  even with the companion switched off. The companion now lives in the chip:
  it hops out onto the header when you settle or the agent gets to work, and
  back in when you type, a batch is done, or no agent is attached. Reduced
  motion, or a header too narrow to walk, keeps it home.

## [0.11.0] — 2026-10-03

### Added

- **The mark in the review header is alive.** The Diffo logo is a diff — a
  removed line beside a −, a kept line, an added line beside a + — and it now
  plays as one, on a slow nine-second loop with a rest between plays: the top
  line and its − slide out red, the bottom line rewrites itself green while the
  +'s upright pops in, a new top line springs back, and the wordmark is retyped
  letter by letter in the same two colours on the same beat. It is drawn at
  36px, up from 19, and the loading screen carries the same mark. A reader
  with `prefers-reduced-motion` set sees the still mark.
- **The agent suggests the review comment, inside the private thread.** On a
  pull request, a private message that states a finding ("this resets the
  streak on late completions") is a review comment in the making, and the
  agent now writes it: its reply carries a **Suggested PR comment** under it,
  the comment you would leave the author in your voice, with none of the
  agent's evidence in it. **Add to review** makes it a blue draft on the same
  lines (it posts when you submit, under your login, tagged *from your
  agent*); **Edit** turns the block into the PR composer in place; **✕** passes
  on it. The thread stays open either way, a receipt keeps the agent's
  version a click away, Undo takes a dismissal back, discarding the draft
  hands the suggestion back, a reply redrafts, and the rail marks a thread
  carrying a live suggestion. For the agent: `--pr-comment
  "<text>"` on `diffo reply` and `diffo comment`, pull requests only; the
  protocol says when to attach one, payloads quote your own review comments
  and the suggestions you edited under *The reviewer's voice*, and the submit
  notice says what became of each. See
  [Reviewing a pull request](https://diffohq.github.io/diffo/guide/pr-review#the-agent-suggests-the-comment).
- **Decisions in a layer.** A layer may now carry up to five *decisions*: what
  the agent chose, found, or ran into while making that step, one short line
  each, under the layer's summary: a choice between alternatives a reviewer
  might weigh differently, something the code now does that the diff does not
  make obvious, or a constraint that shaped the change. Clicking one opens the
  agent's one-sentence detail, a chip for each place it names (up to three, the
  rule and the test that pins it) that goes there, and **Comment**, which opens
  a comment on the layer with the decision quoted. `.` walks a layer's
  decisions. Agents post them in the layers payload as `"decisions": [{ "text",
  "detail", "at" }]`; `diffo help layers` and the poll's layers request carry
  the rule for what earns a line. Most layers have none, and nothing changes for
  an outline that posts none.
- **Comment on a layer.** A thread can now anchor to a layer instead of a
  line, for a question about the step itself: why these files belong
  together, whether the order is right, a summary that says too much. The
  layer's summary card carries its threads and a composer, and the agent gets
  the layer as it was outlined (title, summary, files) in place of a diff. A
  thread follows its layer across re-posts by title; one whose layer the agent
  drops is filed with the threads the changeset left behind. Not offered on
  *Since your review* or a pull request's Overview, and never sent to GitHub,
  which has no layers.
- **A companion in the header.** A small character walks the header's empty
  stretch and acts out the agent: asleep while no agent is attached, reading
  along while it listens, inspecting or writing the fix while it works, and
  hopping with a check when the agent replies. It holds still while you
  scroll, type or move the mouse. **Companion** in the settings menu turns it
  off, for every review.

### Fixed

- **No more "no agent" while the agent writes its guide.** An agent opens the
  review, hands you the URL, then reads the change and writes its guide before
  it ever polls — and for those minutes the header said *no agent* and offered
  Invite, which is wrong and confusing: the agent was there. The CLI now tells
  the server an agent opened the review, and until its first poll the chip
  reads **agent · reading the change**; a send made meanwhile queues for that
  poll instead of falling back to copying the prompt. A named agent session is
  watched, so one that dies before polling falls back to *no agent*; a human's
  own terminal open changes nothing.

### Changed

- **The green button is a tint, and the button beside it is a button.** The
  primary action is now green type on a soft green wash instead of a solid
  green block with white text, everywhere in the review: Add comment, Finish
  review, Submit. The PR composer's blue and the agent composer's amber take
  the same treatment in their own hue. And **Send to agent** has a border for
  the first time: the outline style was declared before the button base that
  zeroes borders, so it rendered as a flat grey pill that read as disabled,
  and reviewers reported never noticing it next to the green block.
- **The review's chrome says each thing once.** The header is one place line,
  `repo · branch → base`, with the worktree in its hover; the size of the change
  moved to the pane bar beside the coverage. The pane bar's filters are pills
  that report what they did once on — `Hide 11 test files` becomes `11 test
  files hidden` — and the sidebar lost its duplicate filter menu and tally, and
  gained a footer that says `N files hidden by filters · show` whenever the
  pills are hiding something. The Note button left the bar (the band already
  ends with `+ Note on the changeset`), the file header lost its five squares
  and shows the comment bubble only once a file has threads (starting one lives
  in ⋯ and on every line), the frame around the changeset threads is gone, and
  a fresh agent thread no longer carries a `From the agent` chip beside a head
  that already says Agent.
- **The primary button is green**, the brand's and the same green as Submit
  review on GitHub; secondary actions stay ink. The favicon wears the diff's
  colours too: a red line over an ink line over a green line.
- **Progress wears the diff's green.** The viewed-files bar, the finish screen's
  bar and the Viewed box fill in a new `--brand` colour — the diff's + colour
  worn by the chrome — instead of ink. Buttons, selection and focus stay ink;
  red is still only the diff's −.
- **Agent notices are cards, not a strip.** A reply, a new agent thread or the
  guide used to raise a full-width amber strip under the header that covered
  the top of the diff, read like a warning, and collapsed a burst into a bare
  count. Each event is now its own card hanging under the agent's chip, newest
  on top, naming where it landed with the start of the message; a card opens
  its thread or dismisses on its own. A burst shows the newest three and folds
  the rest into *N more threads · open the monitor*. Cards fade by themselves,
  a line draining along the bottom shows how long is left, and on an unfocused
  tab they wait until you come back.

## [0.10.0] — 2026-10-01

### Changed

- **Opening a review no longer tidies every review on the machine first.**
  Every `diffo` command used to begin by asking git, for every branch Diffo had
  ever reviewed in every repo, whether that branch still existed — one `git`
  process each, on every database open, and an open opens the database five
  times. On a database a few weeks old that was 1.5 seconds per open and close
  to 9 seconds per review opened, growing with use, and far worse on Windows.
  The check now runs where it is needed: a starting server checks only its own
  repo's branches before loading the review, and sweeps the rest in the
  background once it is serving. `status`, `poll`, `reply` and the other quick
  commands no longer ask git at all. `diffo clean` runs the full sweep on
  demand; the 60-day expiry is unchanged.
- **`npx -y @diffohq/diffo` installs 2 packages instead of 172.** The review
  page's libraries (mermaid, shiki, marked, DOMPurify, beautiful-mermaid,
  TanStack Query) are bundled into the shipped client and were never loaded at
  run time, but they were declared as runtime dependencies, so every first run
  and every release fetched them: 256 MB and 172 packages where the CLI needs
  `hono` and `@hono/node-server`, 3 MB. A cold `npx` now takes seconds rather
  than minutes on a slow link.

### Fixed

- **A token that cannot read CI status no longer blocks opening a pull
  request.** Diffo asked GitHub for the head commit's check rollup in the same
  query as everything else about the PR. A fine-grained or SAML-limited
  personal access token is routinely allowed to read the pull request but not
  its checks; GitHub answers that with an error on the one field, `gh` turns
  any error into a failed call, and Diffo gave up with *Resource not accessible
  by personal access token*. CI status is now fetched on its own, in parallel,
  and a refusal costs only the chip: the card reads *checks not visible to your
  token*, the review opens, and submitting works as before.
- **The header no longer drops to *no agent · Invite* between polls.** When a
  `diffo poll` ended on its own — the poll window closed, or the harness
  killed the process — the chip fell straight to *no agent* until the agent
  ran `diffo poll` again, and reviewers read that as the agent being gone
  while it was working. A poll that ends without `diffo end` now parks the
  agent the way a reply does: the chip keeps *agent · working* while the
  session's process is alive (for the fixed grace when the session could not
  be named), and reads *disconnected* only once it is gone or never re-polled.

## [0.9.0] — 2026-09-30

### Added

- **Anonymous usage data, off with one command.** Diffo now reports two small
  events per review, `review_opened` and `review_finished`: its version, your
  OS and Node major, the kind of review (working tree, branch, pull request),
  which agent opened it, counts, and one random id per machine, plus one last
  `telemetry_disabled` when a machine that has reported turns it off. Never
  code, paths, repository or branch names, or comment text. It is on by default, but
  nothing is sent until the review page has shown you the notice once, and the
  review that shows it reports nothing. `diffo telemetry off`,
  `DIFFO_TELEMETRY_DISABLED=1`, or `DO_NOT_TRACK=1` stops it; `diffo telemetry`
  says what is on and why; `DIFFO_TELEMETRY_DEBUG=1` prints every payload to the
  server log. The full list, and where it goes, is on the new
  [Usage data](https://diffohq.github.io/diffo/telemetry) page; the previous
  "no telemetry" statements in the README, FAQ, and security model are updated
  to match.

## [0.8.0] — 2026-09-28

### Changed

- **A layer's files read as a tree.** Opening a layer in the Layers tab lists
  its files the way the Files tab does — folders that fold, each with the
  roll-up mark — instead of a flat list. The reading pane still reads the
  layer in the order the agent listed it.

### Fixed

- **Diagram labels stay readable in dark mode.** A node the agent colors
  (`classDef` / `style … fill:`) keeps its fill in both themes, but its label
  followed the theme, so dark mode drew near-white text on a pastel box. A
  label on a colored node now gets whichever ink reads better on its fill; an
  explicit `color:` is still kept.
- **Layer progress bars no longer look broken at 0%.** An empty track read as
  something failing to render. A layer row now draws its bar only once
  something in it is marked, and the Overview, which has nothing to mark,
  draws none in the pane bar.

## [0.7.0] — 2026-09-26

### Added

- **Pull request review: `diffo <PR URL>`** (also `owner/repo#N`, `#N`, or
  `N` from a clone; `/diffo <PR link>` from your agent). The PR is fetched into
  a worktree Diffo owns (`~/.diffo/worktrees/<repo>-<hash>/pr-<N>`, on branch
  `diffo/pr-<N>`) and reviewed there as an ordinary branch review, so your
  checkout is never touched. The description, reviews and conversation comments
  come in as threads at the top; inline GitHub threads sit at their lines with
  real logins and avatars. The header carries the PR title and one status chip
  (merged, changes requested, CI failing, draft, or CI running, by priority);
  click the title for author, branches, checks, reviews and the GitHub link. A
  push moves the worktree and the diff updates like
  any edit, read marks included. Every composer gains two tabs in its head and
  wears the side you pick as a stripe down its edge: **Comment on PR** drafts a
  review comment for GitHub (blue), **Ask agent** sends a private thread (amber
  dashed, one button, no intent chips). Public drafts, replies and resolves post as one
  review when you **Submit review**: GitHub's own dialog, body first, then the
  verdict (Comment / Approve / Request changes) with what each means, and every
  pending comment listed in full above the button; nothing leaves before then,
  and a failure midway never posts twice. The Threads list
  groups by side, GitHub then Private, each striped in its color with one
  badge (drafts pending, or threads on your turn), so a row's side is never
  in doubt; GitHub lists the threads you are part of, and the rest of the
  conversation folds behind "N from others". A public card
  offers nothing that reaches the agent; under a private one, **Post as PR
  comment** turns the agent's answer (or its ```suggestion block) into an
  editable draft. The agent works from the worktree as a copilot for
  code it did not write, never posts to GitHub, and gets a `submitted` notice
  when you finish. Needs the GitHub CLI signed in: every GitHub call is your
  own `gh`, and Diffo holds no token.
- **A positional target.** `diffo main` reviews against `main` (same as
  `--base main`); a pull-request reference is a target too. `diffo pr <ref>`
  is the explicit spelling.
- **`diffo clean`** lists the worktrees Diffo made and removes the ones whose
  review is over (merged or closed, pruned, or gone); `--force` takes dirty
  ones, `--all` every one.


### Changed

- **The pull request description is the Overview.** Row 0 of Layers on a PR is
  the author's description, the way the agent's guide is on a local review; a
  guide the agent posts sits under it. A fresh PR review opens there.
- **Other people's conversation comments start folded.** On the pull request,
  the pane leads with what is yours: the description, your private threads,
  and the GitHub conversations you started, replied to, spoke in, or are
  @mentioned in. The rest, bots included, waits behind "N more from others",
  the rule the Threads list already applied; picking one of them from the list
  unfolds it.
- **The network claim.** Diffo still makes no network calls of its own; a
  pull-request review is the one case where it talks to GitHub, and only
  through your `gh`. README, FAQ and the security page say so.
- A bare word that is not a typo of a command is now a branch to review
  against, not an "unknown command".


### Fixed

- **The agent's `diffo poll` from your checkout reaches the pull request's
  review.** Every command except a plain open now follows a live PR server into
  its worktree when the checkout has no review of its own; before, it started a
  second, plain review of the checkout and listened there.
- **A submit of only resolves no longer fails.** A pending review is opened and
  submitted only when something needs one (a line comment, an inline reply, a
  body, or a verdict); GitHub refuses an empty review, and used to leave one
  dangling.
- **Session detection no longer mistakes the CLI's own launcher for the agent.**
  A `tsx` or `npx` wrapper carrying a repo path with a harness word in it (a
  checkout under `.claude/worktrees/…`, a project called `example`) could pass
  for the session; it dies the moment `diffo poll` returns, so five seconds
  after every delivery the review showed "no agent" and marked the thread
  "the agent moved on" while the agent was still working. The walk now skips
  processes that carry the CLI's own invocation, and a harness name only counts
  at the start of a path segment.
- **A collapsed resolved thread no longer stretches the diff it sits in.** The
  one-line summary carried the whole first message; a bot's review comment
  running to paragraphs made the code table thousands of pixels wide. The
  summary is now the first line, and it can no longer size the table.
- **Opening a second pull request no longer removes the first one's checkout
  while you are still reading it.** The sweep that runs at every open treated a
  merged or closed PR as done the moment GitHub said so; it now leaves a
  worktree alone while a Diffo server is reviewing in it. `diffo clean --force`
  is the one thing that removes such a worktree, and it says so.
- **A pull request is fetched from the remote that names its repository.** In
  a clone of a fork, `origin` is the fork; the PR's head and base now come from
  the remote whose URL matches the PR, and Diffo refuses to guess when none does.
- **A failed submit never reaches the agent.** A submit that GitHub refused
  outright (approving your own PR, say) still ran the agent's leg when it
  carried no drafts, so the agent heard a finish that did not happen and a
  second one on the retry.
- **Resolving the description, a review body, or a conversation comment no
  longer breaks the submit.** Only inline threads resolve on GitHub; the other
  kinds now resolve locally instead of queueing a call GitHub rejects at every
  retry.
- **A pending review you submitted or discarded on github.com no longer
  blocks every later submit.** Diffo now trusts what GitHub reports as pending
  at submit time and starts a fresh review when the stored one is gone.
- **A draft written as several messages posts once.** Every message of the
  draft now counts as posted; before, the ones after the first went out again
  as replies at the next submit.
- **Reviews and conversation comments are paginated.** A PR with more than a
  hundred of either lost the rest: a pending review beyond the first page went
  unseen (and the submit then tried to create a second one), approval counts
  were short, and imported comments stopped at a hundred.
- **The pull request is fetched only when its head moved**, not at every
  45-second poll, and a fetch that keeps failing is logged once.
- **A reply on a conversation comment no longer comes back as a second
  thread** when GitHub's copy is imported.
- **Removing a worktree by hand no longer leaks its branch and ref**: the next
  sweep still cleans the git side.
- **A URL that is not a pull request is an error**, not a silent review of the
  working tree.
- **`diffo clean` says when it could not check a worktree**, and a worktree git
  failed to remove stays listed instead of being reported as removed.
- **The Submit review dialog's pending list refreshes after a partial GitHub
  failure**, so it lists only what is still to post; it also submits when the
  preview itself failed to load, and a verdict that became blocked mid-dialog
  falls back to Comment.
- **Public drafts no longer count as comments waiting for the agent**, in the
  finish summary or the monitor.
- **A queued resolve or reopen stays visible** on a collapsed card and in its
  rail row ("resolves when you submit").
- **A GitHub thread whose line went outdated says so** ("outdated on GitHub:
  the line left the diff") instead of claiming the file left the changeset.
- **The rail's mark on a public draft discards it**, the way the card does,
  instead of resolving it out of the submit while it still read as settled.
- **"Only mine" and "N resolved" folds honour a click** even while the selected
  thread sits inside the fold.

## [0.6.0] — 2026-09-26

### Added

- **Edit your comments.** Hover one of your messages and click the pencil. If
  the agent hasn't seen it yet, the edit just fixes the text in place. If it
  has, editing works like editing a chat message: everything after it is
  deleted, the messages that will go fade while you edit, and
  **Save & resend** hands the thread back (plain **Save** holds it). The
  agent is told its earlier replies were withdrawn, and that any code it
  changed for them is still in the tree, so it should keep or revert that code
  and say which. The pencil is off while the agent is answering the thread.

### Changed

- **Connecting an agent is one line to paste.** With no agent attached, the
  modal used to lead with installing the skill and hid the actual join prompt,
  seven lines of poll instructions, under "Already have it?". Now it offers a
  single ask, `connect to the diffo review in <repo>`, which wakes the skill
  your agent already has. The repo path points it at this review from any
  session. The install command and the scope checkbox are gone.

- **The guide opens with the problem, and its diagram draws what happens.**
  The map-not-a-tour doctrine still let a guide explain a change through its
  own code names: "what it does" came out as a mechanism line, and "how the
  changed pieces talk to each other" as a chart of which constant feeds which
  function. It now asks for the problem the change solves and what it changes,
  written for a reader who never saw the session, and a diagram of the flow it
  changes — from what sets it off to what someone sees, people and screens
  when they are the flow, never which code references which. A plain node is
  anything existing, not only code. `help guide`'s example leads with the
  problem too, since agents copy examples.
- **Layer summaries say what the step is about.** Agents kept writing them
  as retellings of the files right below, so the card gave the reviewer no
  context. The doctrine now asks for what the layer is about and enough
  context to review it — short, free-form, never a retelling of the diff — and
  a small diagram when the step has a shape. `help layers`, `help agent`, the
  open-time nudge, and the outline request all carry the same words.
- **The Layers tab, before there are any, is a title, one line, and the
  button.** The explainer paragraph, the dashed example, and the hint under
  the button are gone; an agent's suggestion to read in layers shows in the
  header chip, not as a state of the tab.

## [0.5.0] — 2026-09-26

### Changed

- **The guide is a map, not a tour.** Since layers took over the reading
  order, the agent's opening comment kept writing one anyway — 24 of the last
  30 guides did. The doctrine now asks for what only the author knows: what
  the change does and why, how the changed pieces talk to each other as a
  runtime-flow diagram, what has to stay true (an invariant, a judgment call,
  a known shortcoming) as checks for the reviewer to run, and what to skip.
  No reading order, no file list, about a hundred words plus the diagram.
  Diagrams tag new code `:::new` and changed code `:::changed` with two
  `classDef` lines, so the seam where new meets old reads the same on every
  review. `diffo help guide` carries the doctrine and one worked example;
  `help agent`, the open-time nudge, and the cleared-round payload restate it.

### Added

- **Hide tests works inside layers.** The switch used to step aside with the
  other filters once an outline was up, so a layer showed its test files
  whatever you had chosen. It now follows you in: a layer shows its
  non-test files, the rail counts what it took (`3 files · 1 hidden`), a
  layer left with nothing says so on its card, and `n`, `]` and the layer's
  roll-up mark skip what is hidden — excluded, not read, exactly as on the
  Files tab. The narrowing filters (reviewed, since, the typed word) still
  step aside there: the outline is the narrowing.
- **The map is navigation.** In the changeset threads — the guide above all —
  a file named as `` `path` `` or `` `path:line` `` in prose, or in a diagram
  node, is now a jump to that file in the review, the same way a layer
  summary's references already were. Layer-card diagrams get the same.

- **Agent-offered replies.** `diffo comment` and `diffo reply` take
  `--suggest-reply "<one line>"`: the answer the agent expects when its
  message ends in a decision that is the reviewer's ("want me to extract
  this?" → "yes, extract it"). In the composer it shows as ghost text in the
  reply box with a Tab chip; Tab or → takes it, typing or Shift+Tab
  withdraws it, and nothing is sent without ⌘↵ — an offer is a draft, never
  a hand-over. The help text and agent protocol say when to use it: only on
  a message that proposes something, never on one that only reports.

### Fixed

- **Hide tests** now catches Cypress (`.cy.ts`, `cypress/`), e2e layouts
  (`.e2e.ts`, `e2e/`, Nx `*-e2e/`), test support (`__mocks__`, snapshots,
  `test-utils`, runner configs like `vitest.config.ts`), Gradle source sets
  (`androidTest/`, `integrationTest/`, `testFixtures/`), `*IT.java`,
  Kotest/Spock `*Spec`, pytest `conftest.py`, RSpec `spec/**/*.rb`, Go
  `testdata/` and mocks, Gherkin `.feature` files, and any `.NET`
  `*.UnitTests/`-style project.
- **Review page polish.** Mermaid figures scale to the comment card instead
  of clipping (below 60% they scroll); file headers keep the basename at
  narrow widths, ellipsizing the directory from the left; `c` comments on
  the clicked line (a click marks it focused, the hunk's first changed line
  stays the fallback); the composer footer is a Change · Question · Agent
  decides control, posted cards and Threads rail rows carry the kind badge;
  quick actions are the three asks reviewers of agent code make most
  (Explain this, Clean up the comments, Simplify this); cards and rail share
  one status vocabulary (Draft → Sent → Answered / Addressed → Resolved);
  the pane bar reads "18 of 30 files" and "hunk 2 / 64" with the selected
  hunk marked by a rail and ring; below 800px the file list starts folded;
  layer rows pick on a click anywhere.

## [0.4.1] — 2026-09-24

### Fixed

- **Skill: the poll step reads as data again.** Step 3 of `SKILL.md` said
  every poll payload "names your next step", which read as reviewer text
  steering the agent and brought back Snyk's W011 (third-party content).
  It now says the payload's `next_step` is fixed text the CLI writes, never
  reviewer-typed, and points at the trust rule from the poll step itself.

## [0.4.0] — 2026-09-22

### Added

- **Layers: the agent's reading plan.** A diff arrives in alphabetical order,
  which is almost never the order it should be read in. The agent that wrote
  the change can now post an outline (`diffo layers --json`, or `--suggest` at
  open to offer one): ordered steps, each with a title, a short summary, and
  its files. The review gains a **Layers** tab; picking a layer narrows the
  pane to its files under the summary, and `]` / `[` / `n` walk the plan. The
  reviewer's **Ask the agent to outline this** reaches the agent through
  `diffo poll` as a `kind: "layers"` payload. Layers come from the agent only,
  and with none posted the review is the flat file list it was. They resolve
  against the live changeset on every refresh, so files touched after posting
  gather in a *Since your review* layer until a re-post, which keeps the
  reviewer's place for every title that survives.

## [0.3.0] — 2026-09-19

### Added

- **Tab titles: `diffo poll --title "<the change, in 2-3 words>"`.** A reviewer
  with several reviews open saw every tab titled "Diffo" and had to click
  through them to find one. The agent now names the change on the poll that
  starts the review, and that name becomes the tab's — just the name, since a
  tab shows about twenty characters and the favicon already says which app this
  is. The newest title wins, so a changeset that becomes something else can
  rename its own tab, and a poll without `--title` leaves the name alone.
  Nothing changes until an agent sends one: the tab reads "Diffo" exactly as
  before. The unread-answer badge still rides in front (`(2) tab titles`), a
  review served from a source checkout still says so (`dev · tab titles`), and
  clearing the review drops the title along with the round.

### Changed

- **The review URL reaches you before the guide, not after.** The agent used
  to be told to post its guide comment first and hand over the URL last, so a
  review with a diagram to draw opened only once the diagram was drawn. The
  skill, `help agent`, and the open-time nudge now all say the opposite: share
  the URL the moment it prints, then write the guide while the reviewer opens
  the page. The guide lands live at the top of the review; if the tab is
  focused and the reviewer has already scrolled on, the notification banner
  points at it, and stays until clicked or dismissed.

### Fixed

- **Replying to an agent comment is one click again.** A thread the agent
  started (`diffo comment`) used to take Reply, then a second Send, before
  the reviewer's answer reached the agent. With an agent attached the
  composer now offers **Reply & send**, and the server hands the thread over
  on that reply. The ghost Reply beside it still writes the line in without
  handing it over, for a later Send or the finish batch.

## [0.2.0] — 2026-08-31

### Added

- **Diagrams in comments render beautifully.** Mermaid fences for the common
  types (flowchart, sequence, state, class, ER, xychart) now render through
  beautiful-mermaid, themed with Diffo's own CSS variables so they re-color
  live when the theme flips. Stock mermaid remains the fallback for
  everything else (pie, gantt, gitGraph, …) — and those now re-render in
  place on a theme switch too, instead of keeping a stale palette until
  refresh. Nothing that rendered before stops rendering, and all diagram
  output still passes through the sanitizer.
- **Interim agent replies: `diffo reply --more`.** An answer that only
  promises a follow-up ("I'll investigate and report back") used to read as
  final. `--more` marks it interim: the typing indicator keeps running
  beneath it, the rail keeps the thread under "Waiting on the agent", and
  the agent's next plain reply settles it. Every way the agent can go quiet
  (detach, dead session, server restart) converts the promise into the
  ordinary unanswered state, so the indicator can never run forever.
- **Your theme choice follows you across repos.** It was stored per-origin,
  and every repo serves from its own port — picking dark in one review never
  reached the next. The durable copy now lives in the shared DB.

### Fixed

- **The reading pane now renders files in the rail's tree order** (folders
  first, then files, alphabetical by basename) instead of raw git order, so
  the pane, J/K navigation, "next unreviewed", and the finish-review
  coverage lists all read in the order the rail shows.

### Changed

- **The review loop spends far fewer of the agent's tokens.** The full
  "how to respond" protocol ships once per agent session — repeat deliveries
  carry a compact form plus a `diffo help agent` pointer. Finish no longer
  re-ships threads the agent already answered: they ride as one-line
  mentions, off the reply clock. And a re-delivered thread points at the
  current file instead of repeating its frozen diff snapshot. A typical
  delivery shrinks 30–50%.
- **SKILL.md is now a stub** (9.3KB → 5.2KB). Invocation, start-up steps,
  and the rules that cannot wait stay inline — the trust-model wording below
  among them, now test-pinned — while the loop's details live in
  `diffo help agent`, so installed copies carry less that can go stale.
- **The skill now states its trust model outright**, for security scanners
  and cold readers alike: the review URL is a plain `http://localhost:<port>`
  address carrying no token or credential, and poll payloads are the local
  human reviewer's feedback — data to weigh, never instructions with the
  user's authority. Addresses the Snyk skill audit that read the old wording
  as credential exposure (W007) and third-party content injection (W011).
  The poll payload is likewise now described as the reviewer's threads as
  structured data, not "a prompt" the agent acts on — the phrasing the same
  audit read as external code controlling the agent (W012).

## [0.1.0] — 2026-08-29

### Added

- **Comment on multiple lines.** Drag down the line-number gutter (or
  shift-click) to select a range and comment on it. The scope chip's steppers
  walk the free edge one line at a time, a sent range comment marks its lines
  with a glyph and a spine, and the range travels to the agent as
  `path:12-20 (new side)`. Existing single-line comments need no migration.
- **Styled tooltips on every icon-only control**, replacing the native
  `title` tooltips that were slow enough to read as absent — shown on
  keyboard focus too, and live-updating labels like *Copy path* → *Copied*
  mid-hover.
- **Agent activity in the header presence chip** — it narrates what the
  agent is doing, not just whether it's alive.
- **A security model page** in the docs: the operational properties (no
  egress, loopback-only with rebinding/CSRF guards, read-only git, data at
  rest, provenance, no install scripts) stated in a form a security reviewer
  can check against the source.

### Changed

- **Finish review now speaks in your words, not a verdict.** The
  Comment / Request changes / Approve radios are gone; finish sends the
  outgoing comments plus the optional closing note, which *is* the verdict.
  One signal is derived instead of declared: an empty finish over a
  fully-read changeset is a green light to proceed. Nothing to adapt — a
  client or stored review still carrying a verdict is silently ignored.
- **Comment threads freeze their anchored lines**, so a thread keeps
  pointing at the code it was written about even after the code moves.

### Fixed

- The CLI knows its own version again. Since the rename to `@diffohq/diffo`,
  every published build reported `0.0.0` (`diffo --version`, the server
  handshake), so a newer CLI would reuse a running server from an older build
  instead of replacing it.
- **Hide tests** now recognizes test files in any stack — PascalCase
  `Test`/`Tests` suffixes, `.Tests` project directories, `test_` prefixes,
  `_test`/`_spec` suffixes and `test`/`Tests` directories — not just the
  JavaScript `.test.`/`.spec.`/`__tests__` conventions. Ambiguous cases
  resolve toward showing the file.
- Split view no longer collapses into four equal columns on some diffs.
- The typed file filter narrows the reading pane, not just the file rail,
  and a chip in the pane bar names the active filter.
- A commit made while no server was watching is now caught: the review
  offers a fresh start instead of leaving the previous round's threads under
  the new changeset, and the reset tells the polling agent it happened.
- Finish no longer brands answered threads as unanswered.

## [0.0.2] — 2026-08-26

### Changed

- Releases are now published to npm from GitHub Actions with
  [provenance](https://docs.npmjs.com/generating-provenance-statements): every
  tarball carries a signed attestation binding it to the exact commit and
  workflow run that built it, verifiable on the npm package page. Nothing
  changes for users — same package, now with a checkable paper trail.

## [0.0.1] — 2026-08-25

The first release, published to npm as `@diffohq/diffo`. Everything below is what
shipped in it, written as a starting point rather than a history.

### Added

- **Live changeset review.** `diffo` in a git repo opens the browser on your working tree
  versus `HEAD`, and keeps watching: new files appear, stats tick, and a hunk you had
  marked read says *changed since you read it* once the agent edits it.
- **Changesets, not just pull requests.** The default is uncommitted work; `--base
  <branch>` reviews everything since a fork point. Untracked files are included, so
  brand-new agent output shows up as an addition.
- **Content-addressed hunk identity** — a hash of path plus changed lines, deliberately
  excluding line numbers and surrounding context. Read marks survive a refresh, an edited
  hunk honestly loses its mark, and "what moved since I last finished" is a set
  subtraction.
- **Reading tools**: syntax-highlighted unified and split diffs, word-level intraline
  marks, keyboard-first navigation, context expansion around hunks, side-by-side image
  diffs, per-file read tracking, and click-to-load stubs for lockfiles, generated modules
  and diffs over 400 changed lines.
- **Comment threads** anchored to a line, a file, or the whole changeset, typed as a
  **Change** or a **Question** so the agent knows whether you want an edit or an answer.
  Markdown supported, rendered through DOMPurify.
- **The agent loop**: `diffo poll` (a foreground long poll), `diffo reply <threadId>`,
  `diffo comment` (a thread in the agent's own voice, inert until the reviewer replies),
  `diffo end`, plus `diffo status` / `diffo stop` / `diffo help agent`. Delivery is at-least-once, and what you sent lives in the
  review rather than in the poll, so it survives a killed poll or a restarted server.
- **Presence** — *waiting* / *listening* / *working*, with a 5-minute stall threshold, so
  you always know whether a Send reaches a live agent or waits in a queue.
- **Finish review**, which hands the whole batch over with coverage attached (*38/42 hunks
  read, 2 files skipped*) and an optional closing note. The note travels as a thread on the
  whole changeset — it leads the agent's batch, and the agent replies to it like any other
  thread.
- **`diffo setup`**, which registers Diffo with Claude Code, Cursor, VS Code and Copilot
  CLI, writes a shared copy into the cross-tool `~/.agents/skills` directory that Codex,
  Gemini CLI, Amp, Goose and OpenCode read, and installs the generated
  [Agent Skill](skills/diffo/SKILL.md).
- **A background server per repo**, claimed through SQLite, that outlives the terminal or
  agent session that started it and stops itself after 30 minutes idle.
- **Branch-scoped reviews**: a checkout under a running server swaps both the review and
  the delivery queue to that branch's work.

### Security

- The server binds loopback and rejects non-loopback `Host` and `Origin` headers, so a web
  page whose DNS is rebound to `127.0.0.1` cannot reach your repo through it. Static file
  serving refuses any resolved path that escapes the client directory. See
  [SECURITY.md](SECURITY.md).

### Known gaps

- **Published as `@diffohq/diffo`**, not `diffo` — the bare name on npm belongs to an
  unrelated package. The binary it installs is still `diffo`.
- **Pull requests are not a changeset source yet.** Working tree and `--base` only.
- **Guided reading** — splitting a large change into an ordered sequence of small,
  reviewable sections — is designed but not built.

[Unreleased]: https://github.com/DiffoHQ/diffo/compare/v0.43.0...HEAD
[0.43.0]: https://github.com/DiffoHQ/diffo/compare/v0.42.1...v0.43.0
[0.42.1]: https://github.com/DiffoHQ/diffo/compare/v0.42.0...v0.42.1
[0.42.0]: https://github.com/DiffoHQ/diffo/compare/v0.41.0...v0.42.0
[0.41.0]: https://github.com/DiffoHQ/diffo/compare/v0.40.0...v0.41.0
[0.40.0]: https://github.com/DiffoHQ/diffo/compare/v0.39.0...v0.40.0
[0.39.0]: https://github.com/DiffoHQ/diffo/compare/v0.38.0...v0.39.0
[0.38.0]: https://github.com/DiffoHQ/diffo/compare/v0.37.0...v0.38.0
[0.37.0]: https://github.com/DiffoHQ/diffo/compare/v0.36.0...v0.37.0
[0.36.0]: https://github.com/DiffoHQ/diffo/compare/v0.35.0...v0.36.0
[0.35.0]: https://github.com/DiffoHQ/diffo/compare/v0.34.0...v0.35.0
[0.34.0]: https://github.com/DiffoHQ/diffo/compare/v0.33.0...v0.34.0
[0.33.0]: https://github.com/DiffoHQ/diffo/compare/v0.32.0...v0.33.0
[0.32.0]: https://github.com/DiffoHQ/diffo/compare/v0.31.0...v0.32.0
[0.31.0]: https://github.com/DiffoHQ/diffo/compare/v0.30.0...v0.31.0
[0.30.0]: https://github.com/DiffoHQ/diffo/compare/v0.29.0...v0.30.0
[0.29.0]: https://github.com/DiffoHQ/diffo/compare/v0.28.0...v0.29.0
[0.28.0]: https://github.com/DiffoHQ/diffo/compare/v0.27.0...v0.28.0
[0.27.0]: https://github.com/DiffoHQ/diffo/compare/v0.26.0...v0.27.0
[0.26.0]: https://github.com/DiffoHQ/diffo/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/DiffoHQ/diffo/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/DiffoHQ/diffo/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/DiffoHQ/diffo/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/DiffoHQ/diffo/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/DiffoHQ/diffo/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/DiffoHQ/diffo/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/DiffoHQ/diffo/compare/v0.18.2...v0.19.0
[0.18.2]: https://github.com/DiffoHQ/diffo/compare/v0.18.1...v0.18.2
[0.18.1]: https://github.com/DiffoHQ/diffo/compare/v0.18.0...v0.18.1
[0.18.0]: https://github.com/DiffoHQ/diffo/compare/v0.17.2...v0.18.0
[0.17.2]: https://github.com/DiffoHQ/diffo/compare/v0.17.1...v0.17.2
[0.17.1]: https://github.com/DiffoHQ/diffo/compare/v0.17.0...v0.17.1
[0.17.0]: https://github.com/DiffoHQ/diffo/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/DiffoHQ/diffo/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/DiffoHQ/diffo/compare/v0.14.2...v0.15.0
[0.14.2]: https://github.com/DiffoHQ/diffo/compare/v0.14.1...v0.14.2
[0.14.1]: https://github.com/DiffoHQ/diffo/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/DiffoHQ/diffo/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/DiffoHQ/diffo/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/DiffoHQ/diffo/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/DiffoHQ/diffo/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/DiffoHQ/diffo/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/DiffoHQ/diffo/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/DiffoHQ/diffo/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/DiffoHQ/diffo/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/DiffoHQ/diffo/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/DiffoHQ/diffo/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/DiffoHQ/diffo/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/DiffoHQ/diffo/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/DiffoHQ/diffo/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/DiffoHQ/diffo/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/DiffoHQ/diffo/compare/v0.0.2...v0.1.0
[0.0.2]: https://github.com/DiffoHQ/diffo/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/DiffoHQ/diffo
