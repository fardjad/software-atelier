# Recover access

## You cannot get in

A browser has to sign in again if its key ended, was not used for 30 days, or if you deleted the data of the browser.

- **You can start `atelier serve`:** stop it, and start it again with `atelier serve --bootstrap-token`. The new link signs you in as an admin. This always works, because whoever can start the web app controls the machine anyway.
- **You cannot:** ask an admin. They choose **New link** next to your name under **Keys and people**, and give you the link.
- **You are signed in elsewhere:** make the link there, with **Sign in another browser**.
- **You have an invitation that ran out:** ask the admin to invite you again.

## A command says that it is not signed in

Run `atelier auth request`, and type the code at `/allow` in the browser. For a web app on another machine, that is `atelier auth request-from <address>`. `atelier auth whoami` shows which key the folder uses.

## Somebody else may have a key

- **You know which key:** choose **End** next to it. [Work that was sent with it](send-waiting-work.md#send-or-cancel-work-that-waits-for-a-sender) and has not started waits, and what was said with it approves nothing more.
- **You do not know which one:** choose **End all keys but this one**, and sign in again everywhere else.
- **They could run commands on the machine of Atelier:** choose **Make a new signing key**. This signs out everybody in every workspace of that machine, also you. The new link appears only where `atelier serve` runs, so make sure that you can reach it before.

To leave a browser that is not yours, choose **Sign out**.

Ending a key does not undo what was done with it. Open **What was done with it** below the key to see [what that was](manage-keys-and-people.md#see-who-did-what).

## The signing key is lost

Atelier signs all keys with one key, which is in the password store of your system. If it is gone, for example after you deleted it there, `atelier serve` stops and says so. Run this in a terminal:

```bash
atelier serve --new-signing-key
```

It ends all keys in every workspace of your user on this machine, and prints a new link. People, and what they may do, stay. Everybody needs a new link, and every command line and controller asks for its key again.

Where there is no password store, the signing key is in the variable `ATELIER_SIGNING_KEY`. Set it to its old value again, or [to a new one](run-in-a-container.md#make-the-signing-key).
