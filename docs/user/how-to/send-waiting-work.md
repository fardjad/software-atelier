# Send work that waits

Atelier gives an agent only work from somebody who may send it. Everything else waits until a person looks at it. This page says how to find such work, and when it happens.

## Send or cancel work that waits for a sender

Each task keeps who sent it, and with which key. Atelier checks this again when an agent wants to take the task. If the sender may not send work any more, the task waits. This happens for example when:

- you removed the person, or took away their right to send work
- somebody ended the key that sent it, or made a new signing key
- somebody who may answer but not send work answered a question, and more work follows from that
- somebody else answered a question of a private agent. Its owner has to send it on

A key that only ran out, or that was signed out, does not hold up anything.

A bar at the bottom of the screen then says how many tasks wait. Open it to see each one with its sender. If you may send work, read the task, and choose **Send** or **Cancel**. What you send is from you, and no longer from whoever sent it before.

## Send the comments of somebody else

**Send queue** sends only the comments that you wrote yourself in a browser. The others are in the list **Not sent with yours**, with who wrote them:

- comments of other people, for example of somebody who may comment but not send work
- comments that an agent wrote with a key
- comments that somebody else changed, or whose key was ended
- comments from before the login

Read each one before you choose **Send**, because an agent does what it says, and it is then from you. Until somebody sends a comment of a person who may not send work, no agent gets it as a task or as part of a thread. It is still in the workspace, so an agent that searches the comments can find it.

## Know which words can approve a decision

An agent can accept a decision if it links to what somebody said: a comment, an answer, or a message in its console. This works only if that person may decide now, and nobody ended the key that they used. If somebody else changed a comment, the same has to be true for them. A comment that a command line or a program wrote never counts as the words of a person.

A key that may decide can also report an approval or an answer that you gave somewhere else, such as in the chat with your own agent. Atelier cannot check this, so the browser marks it as reported, and you can confirm it there. If you do not want this, [take the permission **Decide**](manage-keys-and-people.md) from the key of your command line.

If Atelier refuses such a link, accept the decision yourself in the browser. A decision that was accepted before stays accepted.
