# Work with a second person

In this tutorial, you let Ann into your workspace. Ann connects an agent, gives it work, and shares it with you. At the end, you remove Ann and see what happens.

You play both people on one machine. A private window of your browser is Ann's computer. It takes about 15 minutes.

First do [Getting started](getting-started.md). You need the initiative "Payment retries" from there, or another one, and `atelier serve` has to run. This tutorial needs no coding agent, because you type the commands of Ann's agent yourself.

## 1. Invite Ann

1. In your browser, choose your name at the bottom of the sidebar. This opens **Keys and people**. Under **Your keys**, you see your browser, and the command line that you allowed for your agent.
2. Under **People**, choose **Invite somebody**, and enter "Ann" as **Their name**.
3. Under **Starts from**, **Read and comment** is on already. Turn on **Decide and send work** too. Ann can then do everything except what only an admin does.
4. Choose **Make the invitation**, and copy the link. Atelier does not show it again. Then choose **Done**.

The link is now under **Links that nobody used yet**, and Ann is not in the list of people. They get access only when they use the link.

## 2. Sign in as Ann

1. Open a private window of your browser, and open the link there.
2. The page says that this signs you in as Ann. Choose **Sign in**.

This window is now Ann's. Open **Keys and people** in it: it lists only Ann's own keys, and there is no section **People**.

Look at your own window again. Ann is in the list, and the link is gone.

## 3. Give Ann's agent a key

On a machine of their own, Ann would run `atelier auth request`. Your machine has your key already, so this time Ann makes one.

1. In Ann's window, choose **Make a key**, and then **The command line**.
2. Enter "Ann's laptop" as the name, and choose **Make the key**.
3. Copy the text under **Key**.

Open a new terminal in the folder of your project. It stands for Ann's laptop, so give it the key:

```bash
export ATELIER_KEY=<the key>
```

Check whose terminal this is now:

```bash
atelier auth whoami
```

The first line names Ann and the key, and below you see what it may do.

## 4. Give the agent work

Start Ann's agent in the same terminal. It is only a listener, and you do its work:

```bash
atelier listen --agent helper --name Helper --initiative payment-retries --once
```

It waits. Open **Agents** in both windows. Each shows "Helper" as an agent of Ann.

1. In Ann's window, open the phase **Discover**. On the right, under **Comments**, write "Say this in fewer words".
2. Under **Agent**, choose **Helper (Ann)**, and press **Send now**.

The terminal prints the signal. Finish its task with two ids from it, the `id` in `tasks` and the `claimId`:

```bash
atelier finish <task id> --claim <claim id> --as done --summary "Made it shorter"
```

Both windows now show the comment with its result under **Resolved**. It is from Ann, and Ann's agent did it.

Now try the same in your own window, and open the list under **Agent**. Ann's agent is not in it, although you are an admin. It runs on Ann's machine with Ann's files, so it is private until Ann shares it.

## 5. Share the agent

Ann starts the listener again, and this time shares it:

```bash
atelier listen --agent helper --name Helper --initiative payment-retries --shared --once
```

In your own window, **Helper (Ann)** is now in the list. Choose it for a comment, and press **Send now**. The terminal prints the signal. Do not finish it yet.

## 6. Remove Ann

1. In your window, open **Keys and people**, and choose **Remove** next to Ann. The dialog says what ends. Confirm it.
2. Look at the private window. Ann is signed out.
3. Try to finish the task in Ann's terminal. The command refuses, because the key does not work any more.

What Ann wrote is still on the page, with their name.

Your comment to Ann's agent is not lost. The bar at the bottom of the screen says that it waits for **Helper**, which is not there any more. Choose another agent there, or **Cancel**.

Close the private window and Ann's terminal. In another terminal, commands still use your own key.

## What you learned

- A person gets in with a link, and has access from then on. Each browser and each command line has a key of its own.
- An agent works for the person whose key it uses, and only they can send it work until they share it.
- When you remove somebody, all of their keys stop at once, and what they wrote stays.

## What next

- Invite a real colleague on another machine: [Reach Atelier from other machines](../how-to/reach-atelier-from-other-machines.md).
- Let somebody do less: [Choose what somebody may do](../how-to/manage-keys-and-people.md#choose-what-somebody-may-do).
- Understand why it works this way: [How signing in works](../explanation/signing-in.md).
