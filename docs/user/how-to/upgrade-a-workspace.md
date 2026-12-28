# Upgrade a workspace

After an update of Atelier, `atelier serve` or another command can stop with this message:

```text
This workspace was saved by an older version of Atelier, so its data has to be upgraded first. Nothing was changed. Give the text below to your coding agent. It has all instructions.
```

The new version stores something in another form, for example a field with a new name. Your coding agent changes the files, because Atelier has no code for this. Any coding agent that can edit files and run commands in your project can do it. The built-in agents cannot, because they need a workspace that opens.

## Do the upgrade

1. Stop the web app, the controllers, and the listeners of this workspace. An older version that still runs can damage the new data.
2. Commit or set aside open changes in `.atelier/`, so that you can see in Git what the upgrade changed.
3. Copy the whole text between the two lines, and give it to your coding agent in the folder of the project. The web app prints it in its terminal, and also shows it in the browser if it was running already.
4. Answer its questions. It asks which version of Atelier you used last if it cannot find out, and for a name if an initiative is called "Untitled Initiative".
5. When it is finished, look at the changes in Git, start the web app, and commit them.

The agent starts with a copy of the whole folder, and tells you where it is. Keep it until everything looks right. To go back, stop everything, replace `.atelier/` with the copy, and use the earlier version of Atelier.

The text has the instructions for all versions in between, so you do not have to install the releases that you skipped. Only a workspace from before 0.2.0 has to be opened with 0.2.0 first. The text says how.

## If other people use the workspace

The data in Git has to be upgraded once. Everybody else pulls the change and updates Atelier. They get a shorter text for the data on their own machine, such as signals and costs, which is not in Git.

Upgrade one branch, and merge it into the others soon. If you switch to a branch that is not upgraded, Atelier stops again. A program that still runs notices it before it writes the next time.

## If you have to enter keys again

The upgrade from 0.2.0 changes the names under which keys and logins are stored in the password store of your system. Your agent does not read them. Enter the key for models and the logins for MCP servers again, under **Agents > Connections**. Connect your own agents again too, with the prompt under **Agents**, because the id of the initiative is new.

## If the workspace is newer

Then the message says that a newer version of Atelier saved it. Somebody else has upgraded it already. Update Atelier, and try again.

Do not change the version numbers in the files to get past one of these messages. Atelier would read the data in the wrong form and save it that way.

## If you write a Playbook

A Playbook has its own version and brings its own instructions. See [Upgrades of the data of a Playbook](extend-atelier.md#upgrades-of-the-data-of-a-playbook).
