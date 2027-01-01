# Sign in

Everybody signs in with a link that works once. Atelier has no passwords. After that, your browser stays signed in, and the address of Atelier is enough.

## The first time, in a terminal

1. Run `atelier serve` in the folder of your project. It prints a link.
2. Open the link within 10 minutes, enter your name, and choose **Sign in**.

You are now the admin of this workspace. Atelier asks for your name only once on this machine. In the next workspace, the link signs you in as the same person.

Each workspace has keys of its own. So in another project, and also in another Git worktree of the same project, `serve` prints a link again.

## The first time, with only an agent

If you use a coding agent and no terminal, let it do the commands. You only type a code, and the agent never sees your link or a key.

1. Tell your agent: "Start `atelier serve` for this project, and keep it running in the background." If it asks whether it may, allow it. The web app runs with your rights.
2. Your browser opens with the link. Enter your name, and choose **Sign in**. The agent sees only the address of Atelier.
3. [Connect the agent](connect-your-agent.md). It shows you a code, which you type in the browser.

If no browser opens, for example because the agent runs on a machine without a screen, run `atelier serve` in a terminal yourself.

> An agent that runs without a sandbox, or that controls your browser, can do everything that you can. Then the code does not protect you from the agent. See [How signing in works](../explanation/signing-in.md#what-the-login-cannot-protect).

## In another browser

1. Open **Keys and people** with your name at the bottom of the sidebar.
2. Choose **Sign in another browser**, and then **Make the link**.
3. Copy the link. Atelier shows it only once.
4. Open it in the other browser within 10 minutes, and choose **Sign in**.

The link works once. If you do not need it any more, cancel it under **Links that nobody used yet**.

## With an account of your company

If this workspace uses SSO, choose **Sign in with …** on the page that Atelier shows. Only an admin who is named in Atelier still uses a link, under **Sign in with a link, as an admin**. See [Let people sign in with SSO](use-sso.md).

## Get back in

See [Recover access](recover-access.md) if your link ran out, if you lost your key, or if somebody else may have one.
