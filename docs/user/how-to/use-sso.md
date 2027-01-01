# Let people sign in with SSO

With SSO, people sign in with an account that they have already, for example at their company, and that place says what they may do here. Atelier needs an extension for it. You can [write one](extend-atelier.md#sign-people-in-with-sso-serverts), or add one that somebody shares.

1. [Allow the extension](extend-atelier.md#allow-an-extension).
2. Under **How people sign in**, choose the extension. The section is there only if an extension can sign people in.
3. Read what ends, and confirm.

An admin whom you named in Atelier with **Make admin**, or who signed in first with the link of `serve`, is a **named admin**. SSO changes nothing for them, and they can always get in with a link, also if the extension breaks. For everybody else:

- All of their keys end at once, and work that they sent and that has not started waits.
- They sign in as a new person, even with the same name. Atelier cannot know whether two people with one name are the same.
- Links and invitations do not work for them any more.

The extension says what a person may do and in which initiatives, and it can make them an admin. With **Change**, you can turn single permissions off for them. They stay off, whatever the extension says. **Remove** ends their keys, but they can sign in again while the extension lets them. Take away their access there to keep them out.

If the extension does not answer, or its code changed and nobody allowed it yet, only named admins get in. The others keep their keys, and their work starts by itself once it answers again.

If you choose another extension or **Turn off**, whoever came through this one loses access, and Atelier forgets what you turned off for them. Named admins stay.
