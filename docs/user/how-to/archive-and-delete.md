# Archive, bring back, or delete pages

Archive what is finished, or what you gave up, to keep the phases for current work. You can read everything in its iteration, and bring it back. Delete a page only if it was a mistake.

| You want to                                  | Do this                            | What happens with its decisions |
| -------------------------------------------- | ---------------------------------- | ------------------------------- |
| Put finished work away                       | Archive it                         | They still apply                |
| Stop work on a problem, and remember why     | Archive it with a reason           | They still apply                |
| Get rid of an idea that nobody should follow | Delete the page                    | They go with it                 |
| Say that a problem needs no work             | Decide that, and archive the chain | The decision stays              |

## Archive finished work

1. Open **Chains**, and press **Archive it** in the row of the problem. Or open **Iterations**, and press **Archive**, which selects everything that is finished.
2. Select what goes into the iteration. What you select together becomes one iteration. Pages of a chain move together. If a chain that stays needs one of them, the page stays too, and the iteration gets a copy.
3. Say what it was about if you like, and press the button at the bottom, which says how many pages it archives.

A page that belongs to no chain is under **Other pages**.

With a command, name the problem or the page:

```bash
atelier page archive charged-twice --summary "Nobody is charged twice"
```

Without a name, it archives everything that is settled. `--keep <slug>` leaves something out.

## Archive work that is not finished

A chain with open questions, steps that are not done, or goals that are not met needs a reason. You need the permission `decide` for this.

1. Under **Chains**, press **Archive anyway** in the row of the problem. The dialog lists what is missing.
2. Answer **Why do you archive it anyway?**, and confirm. If you select several chains, each unfinished one asks for its own reason.

The iteration shows your reason, and what was missing. Steps that are not done leave the plan, and never count as done.

An agent can do this for you, but has to quote where you said so:

```bash
atelier page archive old-export --reason old-export="Nobody uses it any more" --basis '{"kind": "quote", "quote": "Drop the old export"}'
```

If Atelier refuses because an agent is working on a part of the chain, wait for the agent or stop its task first.

## Bring something back

1. Open **Iterations**, and the iteration.
2. Press **Unarchive** at a chain, or **Unarchive everything**. An archived page has the button as well.
3. The dialog lists the pages that come back, and a reason that is removed. Confirm it.

```bash
atelier page unarchive charged-twice
atelier iteration unarchive <id>
```

`atelier iteration list` shows the ids. If something was archived with a reason, bringing it back takes back what you decided. It needs the permission `decide`, and a command needs `--basis`.

The plan stays in the iteration, and the pages link to it. Its finished steps still count, until somebody changes one of the pages. Then the pages that build on it are drifted. Once somebody has checked and reconciled them, the chain says **Changed since its last plan**. Press **Add steps to the plan**, or **No new steps** if the change needs none.

Atelier brings nothing back if another page has one of the slugs now. Archive or delete that page first, and try again.

## Delete a page

1. Open the page, and press the button with the trash can.
2. Read the list. It says what is deleted, what is only marked as removed, and what stays, before anything happens.
3. Press the button that says how many pages it deletes. You cannot undo this in Atelier.

A decision that only this page links to goes too, because agents would follow it otherwise. If another page uses it, such as a second discussion, it stays accepted. If something else still points to it, such as a finished step, it is marked as removed: it does not apply any more, but you can still read it. Nobody can link new work to it.

To keep the decisions, press **Archive instead** in the dialog.

With commands, look first and delete then:

```bash
atelier page delete old-idea --preview
atelier page delete old-idea
```

`--chain` also deletes the other pages of the chain, unless something else needs them. If an accepted decision goes, add `--basis` with the words of the user. With `--if-revision` and the revision that `--preview` printed, nothing is deleted if the list is another one by now.

[Iterations](../explanation/architecture.md#iterations) explains what an iteration keeps, and [the reference](../reference/cli.md#iterations-and-export) has all options.
