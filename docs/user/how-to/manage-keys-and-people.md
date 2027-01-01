# Manage keys and people

Everything that uses Atelier has a key of its own: each browser, each command line, and each program. A key belongs to one person and works in one workspace. You manage keys on the page **Keys and people**. Open it with your name at the bottom of the sidebar.

An admin sees the keys of everybody there, and can do anything in the workspace, also to other admins. Everybody else sees only their own keys. To get into Atelier, see [Sign in](sign-in.md).

## Invite somebody

You have to be an admin.

1. Choose **Invite somebody**, and enter their name. If this machine knows them from another workspace, choose them from the list.
2. Choose what they may do. At first, they can read and comment.
3. Give them the link. It works once, in the next 24 hours. A link that starts with `http://localhost` only opens on the machine of Atelier. For somebody elsewhere, first [give Atelier a public address](reach-atelier-from-other-machines.md).

They have access only after they used the link. To change it later, choose **Change** next to their name. It counts at once.

**Remove** ends their access and all of their keys for this workspace. What they wrote stays, with their name. Work that an agent of theirs had not finished waits for another one.

## Choose what somebody may do

The dialogs for people and keys, and the settings of a role, have the same two parts:

| Part            | What it does                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| **Starts from** | Gives everything, or whole sets of permissions. If a set gains a permission later, they get it too        |
| **And may**     | Turns a single permission on or off. One that you turn off stays off, also if one of their sets brings it |

A new permission of an extension is different: nobody gets it before [you confirm it](#say-who-gets-the-permissions-of-an-extension).

## Name another admin, or remove one

Choose **Make admin** next to a person. An admin can also allow extensions, which run code on the machine of Atelier, so choose only somebody whom you trust with that machine.

With **Remove as admin**, you choose what the person may do from then on. The keys of their controllers end, and so do the links that they made and nobody used yet. Their other keys go on working with the new limits.

For an admin, **Change** limits only their command lines and programs. Their browser can always do everything.

## Give a key to a command line or a program

1. Choose **Make a key**, and say what uses it.
2. Name the key after the machine or the program, so that you know later which one it is.
3. Choose what it may do, in which initiatives, and when it ends. Without a choice, it ends after a year.
4. Copy the key. Atelier shows it only once.

For the command line, the dialog also shows the `atelier auth login` command to run. A key never has more than its person, and never admin rights. To change later what it may do, choose **Change**. The key stays the same, so you do not have to sign in again.

On your own machine, you do not have to copy anything: `atelier auth request` asks for a key, and you allow it in the browser. See [the commands](../reference/cli.md).

## Say who gets the permissions of an extension

An extension can add permissions. After you [allowed its code](extend-atelier.md#allow-an-extension), Atelier shows that they wait. Choose **Show**. You see each person, key, and role that would get a permission. Turn off whoever should not have it, and choose **Confirm**.

If the dialog says that this blocks the shell of a role, a command line of an admin could then do more than that role. Leave out the key or the admin, or give the role the permission as well under **Agents > Settings**. [What a role may do](../reference/built-in-agents.md#what-a-role-may-do) explains why.

## See who did what

Pages, decisions, questions, plan steps, grillings, measures, and iterations say who created, changed, accepted, or answered them. The name comes from the key, so nobody can write another one. An agent that you run yourself works with your key. If its command says which agent it is, with `--agent`, you see that name next to yours, marked as not checked.

To see everything that was done with one key, open **What was done with it** below the key. The list has changes to content, sent and finished work, and changes to people, keys, extensions, trust, and saved model keys. It stays after the key ended. An admin can open it for every key, and everybody else only for their own.

- The list is on the machine that runs the web app, so a clone of the repository does not have it.
- What was saved before the login has no name.
- What a built-in agent did is listed at the key of its controller, with the name of its role in front.

At the top of the page, you see who else has the workspace open now.
