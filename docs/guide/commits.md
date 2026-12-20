# Read it commit by commit

The Files tab folds every commit into one diff. The Layers tab can also read
the branch the way it was written: one commit at a time, oldest first, each
against its parent.

## Steps or commits

On a branch review, the Layers tab carries a switch under the tabs: **Steps**,
the agent's layers, or **Commits**. Steps is where the tab opens; switch to
Commits to read the branch as it was written, layers or not.

Each row is a commit: subject, short sha, author, age and size. Uncommitted
edits follow as a last row. Picking a row narrows the pane to that commit's own
diff, under its message. The list opens on the first commit with something
unread.

| Key | |
| --- | --- |
| `]` / `[` | Next / previous commit, or the next / previous layer in a commit with layers |
| `n` | Next unread file, on into the next commit once this one is read |
| `J` / `K` | Next / previous file in this commit |

## Layers inside a commit

Press **Layer this commit** on a commit's row (the sparkle at its right) to ask
the agent for the layers of that commit alone. The ask holds only that
commit's own diff, and the row reads *Layering…* until the layers come.
**Layer all**, at the end of the Commits head row, asks in one ask for the
layers of every commit that has none yet and changes a file; a commit with layers keeps them, and
**Layer this commit** on its row asks again for that one. The button shows
when two or more commits have no layers. While a commits ask or the steps ask
is on its way, the other buttons are hidden. If no layers come back for a
**Layer all** ask, the button reads **Ask again** and asks for the commits
that ask still needed; their rows wait for it. Each
commit with layers lists them under its
row, with the same files, lines and marks as a step, and the pane reads one of
them at a time, its files in the layer's order.
`]` and `[` walk the layers of the commit, then go on to the next commit.

Lines of the commit that no layer of it claims gather in a last step, *Not in
any layer*. A rebase or an amend that keeps the commit's message carries its
layers to the new commit. When two commits on the branch have the same
message, the layers of those commits are not carried, because Diffo cannot
tell which new commit is which.

## Marks and comments

Marks are per hunk and shared with the Files tab: a hunk no later commit
touched is ticked in both. A hunk a later commit rewrote is a new hunk, still
unread.

A comment keeps the code it was made on. On the Files tab it sits on the same
line, renumbered if a later commit grew the file above it, or on its file if
that line is gone from the final diff.

In the Commits view, a comment on a line shows only in the commit that changed
that line, on that commit's version of it. A comment made while reading a
commit stays in that commit. A comment whose line no commit changed, or whose
code changed after it was written, sits on its file in each commit that
changed the file.

After a rebase or an amend, a comment on a commit's line follows the commit,
the way a pull request's comments follow its diff:

- The new commit is the one with the same message. When only the body changed,
  it is the one with the same subject, if no other commit has that subject.
- The comment's line moves through `git diff` from the old commit to the new
  one, so lines added or removed above it move it up or down.
- When the commented lines themselves changed, the comment stays on its file in
  the new commit, outdated, with the code it was made on. If the new commit no
  longer changes that file, the comment reads on the Files tab.
- When two commits on the branch have the same message, a comment on one of
  them does not move, and it shows as outdated.

The commit's message heads the commit, its body rendered as Markdown. To
comment on the commit itself (a subject that misleads, a body that says what
instead of why, a commit that should be split), use **Comment on this commit**
in the card's corner. The agent gets the message as it read when you wrote the
comment. On a pull request the comment goes to the agent only: GitHub has no
comments on commits.

A rebase or an amend that keeps the message carries the comment to the new
commit. The messages are compared with their outer whitespace trimmed. When two
commits on the branch have the same message, the comment does not move. If the
message changed, or the commit was squashed or dropped, the
thread moves to the ones the changeset left behind; a comment already sent to
the agent counts as addressed.

## Not covered

- **Merge commits** are not listed; their diff is the base branch coming in.
- **Working-tree reviews** have no commits. Open the review against a branch
  (`diffo main`).
- **Image previews** show the current files, not the commit's version.
