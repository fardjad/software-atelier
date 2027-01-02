# Documentation

The pages follow [Diátaxis](https://diataxis.fr/): a tutorial to learn, guides for a task, references to look something up, and explanations.

## For users

| Type        | Page                                                                                  | Read it to                                                                      |
| ----------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Tutorial    | [Getting started](user/tutorials/getting-started.md)                                  | Send your first comment to an agent, and follow a problem to its solution       |
| Tutorial    | [Work with a second person](user/tutorials/work-with-somebody.md)                     | Invite somebody who connects an agent and shares it with you                    |
| How-to      | [Run built-in agents](user/how-to/run-agents.md)                                      | Let Atelier's own agents work on comments and plans                             |
| How-to      | [Sign in](user/how-to/sign-in.md)                                                     | Get in the first time, with a terminal or only an agent, and in other browsers  |
| How-to      | [Connect your agent](user/how-to/connect-your-agent.md)                               | Let Claude Code or another agent of yours take work, private or shared          |
| How-to      | [Manage keys and people](user/how-to/manage-keys-and-people.md)                       | Invite others, make keys, and choose what each one may do                       |
| How-to      | [Recover access](user/how-to/recover-access.md)                                       | Get back in, or keep somebody out who has a key of yours                        |
| How-to      | [Send work that waits](user/how-to/send-waiting-work.md)                              | Look at work that Atelier holds back, and send or cancel it                     |
| How-to      | [Measure whether your work helped](user/how-to/measure-impact.md)                     | Write goals and prompts for an impact page, and get results from agents         |
| How-to      | [Archive, bring back, or delete pages](user/how-to/archive-and-delete.md)             | Put work away, also unfinished work, or get rid of a bad idea                   |
| How-to      | [Let people sign in with SSO](user/how-to/use-sso.md)                                 | Use the accounts of your company, with an extension                             |
| How-to      | [Reach Atelier from other machines](user/how-to/reach-atelier-from-other-machines.md) | Use it on another laptop, with other people, or with an agent elsewhere         |
| How-to      | [Run Atelier in a container or in CI](user/how-to/run-in-a-container.md)              | Export, run commands, or run the server where there is no password store        |
| How-to      | [Upgrade a workspace](user/how-to/upgrade-a-workspace.md)                             | Continue when a new version of Atelier needs the data in another form           |
| How-to      | [See whether your tests are healthy](user/how-to/check-the-health-of-your-tests.md)   | See what each layer of your tests costs, and what nothing tests                 |
| How-to      | [Export a static site](user/how-to/export-static-site.md)                             | Publish an initiative as a website that cannot be changed                       |
| How-to      | [Extend Atelier](user/how-to/extend-atelier.md)                                       | Add a Playbook, a view, an operation, or routes, or use Atelier as a library    |
| Reference   | [Installation and commands](user/reference/cli.md)                                    | Look up how to install Atelier, and all commands with their options             |
| Reference   | [Permissions and keys](user/reference/permissions-and-keys.md)                        | Look up permissions, kinds of keys, variables, files, and what each route needs |
| Reference   | [How built-in agents behave](user/reference/built-in-agents.md)                       | Look up settings, limits, and what happens in special cases                     |
| Reference   | [Glossary](user/reference/glossary.md)                                                | Look up what a word means in Atelier                                            |
| Explanation | [How Atelier works](user/explanation/architecture.md)                                 | Understand Core, Playbooks, and extensions, signals, drift, and upgrades        |
| Explanation | [How signing in works](user/explanation/signing-in.md)                                | Understand keys, admins, senders, and what the login cannot protect             |

## For maintainers

| Type      | Page                                                                                      | Read it to                                                                      |
| --------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| How-to    | [Releasing Atelier](maintainers/how-to/releasing.md)                                      | Publish to npm, GitHub Releases, and Pages                                      |
| How-to    | [Run Atelier while you work on it](maintainers/how-to/run-atelier-while-working-on-it.md) | Run it on its own workspace, also while its data format changes                 |
| How-to    | [Test on Windows](maintainers/how-to/test-on-windows.md)                                  | Run all tests there, and check by hand what they cannot see                     |
| Reference | [Code organization](maintainers/reference/code-organization.md)                           | Know where code belongs, who owns a term, and which checks guard the boundaries |
