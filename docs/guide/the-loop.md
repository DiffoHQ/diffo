# The review loop

A Diffo review is a conversation with the agent that wrote the code. On a
pull request it is the same loop with your own agent reading beside you;
[Reviewing a pull request](/guide/pr-review) has what differs.

## The agent orients you first

On a change that's multi-file, structural, or just subtle, the agent leaves a
single guide comment anchored to the whole changeset: a map of the change,
written for someone who never saw the agent's session. The problem it solves
and what it changes, in a sentence or two; the flow it changes, from what sets
it off to what someone sees, as a small [mermaid](https://mermaid.js.org)
diagram when the shape is easier to see than to read; what has to stay true, as checks for you to
run — the invariant the change must keep, a judgment call the agent made, a
shortcoming it knows about; and what you can skip. It renders in the thread, so
the picture is where you're already looking, and it fits one screen.

In the diagram, new code and changed code carry their own outline color, and a
plain node is anything existing the change now leans on — so the seam where new
meets old is visible at a glance, in the same visual language on every review.
The map is also navigation: a file the guide names, in prose or in a diagram
node, is a click away.

What the guide is not is a reading order. That is what [layers](/guide/layers)
are for, and the agent offers them instead when the change reads better in
order.

The agent hands you the URL first and writes the guide while you open the page,
so the link never waits on the diagram. The guide sits at the top of the review
when it lands; if you've already scrolled into a file, a banner under the header
points at it.

The guide has one hard rule: it orients your reading and never pre-reviews it.
No verdicts, and nothing is declared "fine". That judgement is the part you
came for, so the agent doesn't get to make it. When the diff explains itself,
there is no guide at all, and silence is the correct outcome.

If the change moves on while you're reading, the update lands as a reply under
the same guide thread rather than as a second guide.

## Read it in layers

A diff arrives in alphabetical order, which is almost never the order it should
be read in. Ask, and the agent posts **layers**: the change as ordered steps,
each with a title, a summary, and its files, and you read one at a time.
[Layers](/guide/layers) is the whole of it: asking, the keys, *Since your
review*, and what a summary may say.

## You read

Syntax-highlighted unified/split diffs, keyboard-first navigation, context
expansion, images side by side, file-level viewed tracking with a progress
bar. Reading, not scrolling. (See the
[keyboard shortcuts](/reference/keyboard-shortcuts).)

Rest the pointer on a name — a function, a variable, a type — and Diffo shows
where else the change touches it: every occurrence in view lights up, and a
card lists the other lines across the changeset, grouped by file. Click one to
land on it. The search is scoped to the change, needs no language server, and
works in every language the highlighter knows.

## The review stays live

The agent keeps writing; new files appear, stats tick, fresh hunks pulse. If
something you already marked viewed changes, the mark comes off and the hunk
says *changed since you read it*.

## You comment: on a line, a range of lines, a file, or the whole changeset

Every comment is a thread, marked **Change** (edit the code) or **Question**
(answer it, touch nothing).

For more than one line, drag down the line numbers and release; the composer
opens on the range. The line you started on is the range's **anchor**; the
▲/▼ on the composer's chip walk the other edge one line at a time, up past the
anchor or down through it and out the other side, and every press has an exact
inverse: no selection is ever lost to a stray click. Shift-click puts that
edge on any line directly. Your draft is held outside the composer, so
reshaping the range mid-sentence never eats what you typed.

A sent range comment stays legible in the diff: a small glyph on its first
line, a thin spine down to its card, and the whole range lights up when you
hover the card. The agent receives the range too:
`src/db.ts:214-231 (new side)`, not just one line.

- **Send to agent** delivers it now.
- **Add comment** queues it.
- **Finish review** hands the whole batch back with honest coverage stats
  attached ("38/42 hunks viewed, 2 files skipped").

## The agent fixes and answers in place

A **Change** gets the edit: the agent's code changes are detected
automatically, the diff updates live under your cursor, and the thread flips
to *addressed*. A **Question** gets its answer as an inline reply in the
thread.

A comment the agent never answers does not quietly disappear. Diffo hands it
to the agent again after five quiet minutes; after three tries it marks it
*no answer* for you, and keeps handing it back every fifteen minutes until the
agent replies or dismisses it. If the agent detaches or its session ends, the
next agent to connect gets every comment still waiting, on its first poll. An
agent that will not act on a comment says so with a reason, and the thread
shows as *dismissed*.

## The agent asks, you choose

When a reply leaves a decision with you (which of two fixes, how far to go, a
product call), the agent asks it as a question with choices instead of in
prose. The question sits on a card under its message, on the line it is about:
two to four options, each with a line on what it costs, the one the agent
would take marked as its pick, and **Other** for your own words.

Press `1`–`4` to pick, `Tab` to take the agent's pick, `⌘↵` to answer. A
message can carry up to four questions; they come one at a time, and nothing
is sent before the last one. **Skip** hands that call back to the agent, which
decides and says what it chose. A plain reply in the thread answers in your
own words instead, and resolving closes the questions unanswered.

While it waits the thread reads *needs your decision*. It is yours, not the
agent's: no reminder fires for it. Your answer is an ordinary reply in the
thread, so it reaches the agent the same way everything else does, and the
card folds to one line that says what was asked and how it ended.

The UI always shows the agent's presence (*waiting* / *listening* /
*working*), so you know whether a Send reaches a live agent or waits in the
queue. The agent keeps listening while it works: a comment you send mid-fix,
or a *stop, do it the other way*, reaches it within moments instead of after
the whole batch. When it cannot listen while it works, the chip says *sends
wait*. If nothing is attached, every thread carries a **Copy prompt** you
can paste into any agent, registered or not.

## No background agents, ever

Diffo spawns nothing. The agent you're already talking to stays attached
through `diffo poll`. Your feedback returns into the session that authored
the code, where all the context is.

There is no coverage gate and no verdict to sign: the comments and the
coverage *are* what the agent receives.
