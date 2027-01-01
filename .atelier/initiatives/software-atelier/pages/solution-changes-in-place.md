---
slug: solution-changes-in-place
type: note
phase: discuss
order: 30
dependsOn:
  - problem-changes-make-the-screen-flash
  - the-ui-shows-changes-in-place
title: What the browser does when something changes
summary: "For each kind of change: what is replaced, what stays, and what loads
  again. Changes are shown in place and light up for a moment."
updatedAt: 2027-01-01T13:14:21.206Z
createdBy:
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
updatedBy:
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
---

Solves [Changes make the screen flash and move](page:problem-changes-make-the-screen-flash).

## Decision

You accepted it on 1 January 2027: [The UI shows changes in place](/initiatives/software-atelier/views/decisions#record-the-ui-shows-changes-in-place).

## Rules

1. What did not change stays as it is: the same elements, the same place on the screen, and the same scroll position.
2. What changed is replaced where it is, and lights up for a moment.
3. A tab loads only what is different.
4. The page never loads again by itself while you look at it or type, unless nothing else works.

## What happens for each change

| What changes | Before | Now |
| --- | --- | --- |
| **Content**: pages, records, comments, signals, the inbox, in the browser, by an agent, or through Git | Everything loads and is drawn again | The tab gets only the parts that changed. Only the changed paragraphs, rows, and badges are replaced, and they light up |
| **Many changes at once**, as from a working agent | One refresh for each, and they can overtake each other | One refresh at a time, and one more afterwards for all that came in between |
| **A diagram** | Every diagram disappears and is drawn again | The old drawing stays until the new one is ready. One that did not change is not touched |
| **Documentation** in `docs/` | Shows up with the next change of something else | The server watches the folder, and the changed paragraphs are replaced |
| **Agents**: who is there, what they do, questions for you | The bar pushes the page down | The bar is at the bottom, so the page does not move |
| **Keys, people, and permissions** | The screens ask again after each event of any kind | They ask only after a change that is about them |
| **Styles**, while somebody works on Atelier | The page loads again | The new styles replace the old ones in place |
| **Code of an extension**, once you allowed it | The page loads again | Only the parts of the extension are drawn again. Everything else stays |
| **Code of Atelier for the browser**, while somebody works on it or after an update | The page loads again | The new version gets everything ready in the background, and takes the place of the old one at once. The address, the scroll position, and unsent text stay. It waits while you type or a dialog is open |
| **Code of the server** | The server restarts. Each tab connects again and loads everything | Each tab connects again and loads only what is different, which is mostly nothing |
| **The connection is lost** | The last state stays, and everything loads again afterwards | The same, but only what is different |
| **You open another page** | The scroll position of the page before stays | A new page starts at the top, and **Back** leads to where you were |
| **You follow a link to a part of a page** | The page often stops in the wrong place, or does not move | The part is at the top of the screen and lights up. It stays there, also if a diagram above it is drawn later |
| **You sign in or out**, in this tab or another one | The page loads again | The same. What somebody else may see must not stay on the screen |
| **The data needs an upgrade** | A screen on top says so, and unsent text stays | The same |

## How a change lights up

What was added or changed gets a tint that fades within two seconds. It shows only what arrived from the server, and not what you see because you opened another page. It works the same on every screen, also on those of extensions, because Atelier compares what is on the screen before and after. A deleted element is gone without an effect.

## Links to headings

Each heading of a page and of the documentation has a link, which appears next to it when you point at it. Its address ends with the words of the heading, as on GitHub, such as `#what-we-measured`. So it still works after somebody adds a heading above it.

These were the reasons for the wrong places:

- Every target kept a gap of 80 pixels for a bar that is not above it.
- Diagrams are drawn later, and then push the target down.
- Headings in the documentation had no id, so a link to one did nothing.
- Results of the search led to ids that no element had.

## What is not replaced piece by piece

The code of Atelier itself. Its parts hold on to each other, such as the connection and who is signed in, and a mix of old and new parts can behave in ways that nobody can explain. So a whole new version takes over. Panels that were open and are not saved close then. This only happens while somebody works on Atelier, or after an update.

## Result

It is built. I measured the same steps in Chrome before and after, on a page with two diagrams:

| What happens | Elements added and removed, before | Now | Diagrams drawn again, before | Now |
| --- | --- | --- | --- | --- |
| You type 10 letters in the comment box | 534 and 514 | none | 2 of 2 | none |
| An agent saves another record | 110 and 106 | none | 2 of 2 | none |
| A line above the diagrams changes | 110 and 106 | 2 and 2 | 2 of 2 | none |
| 10 changes at once | 534 and 514 | none | 2 of 2 | none |

- **Less to load**: after somebody saved a term in this workspace, a tab loaded about 1 MB (compressed). Now it gets about 3 KB.
- **Links**: from the table of contents, from another page, from the address bar, and below diagrams that are drawn later, the heading is 12 pixels below the top each time. **Back** leads to the same position as before.
- **New code**: in Chrome, a new version took over without one frame in which the content was missing or moved. The draft of a comment stayed, and it waited until the text box was left.

A test in Chrome keeps checking the last two and that a change replaces only its paragraph.

One thing breaks: links to a heading that somebody saved before, which end with `-h-` and a number, now open the page at the top.
