# Run Atelier in a container or in CI

A container and a CI job have no password store and usually no browser. This page says what to give them instead.

| What you want                              | What you need                                                                     |
| ------------------------------------------ | --------------------------------------------------------------------------------- |
| Publish an initiative as a website from CI | [No login at all](#export-in-ci)                                                  |
| Run commands or your agent in a container  | [A key](#give-a-container-a-key), for a server that runs elsewhere                |
| Run the server in a container              | [A signing key, a folder that stays, and a proxy](#run-the-server-in-a-container) |

## Export in CI

```bash
atelier serve --export dist/pages --workspace .atelier
```

This writes the website and stops. It needs no key. [Export a static site](export-static-site.md#publish-with-github-pages) has the details, also about extensions.

## Give a container a key

The container needs the same version of Atelier as the server, and an address at which it can reach it. That is usually [the public address](reach-atelier-from-other-machines.md#use-a-proxy).

1. In the browser, open **Keys and people** and choose **Make a key**.
2. Choose **The command line**, name the key after the container, and turn off what it does not need.
3. Copy the key, and from the command below it the address and the public key, which is the text after `--public-key=`.
4. Give the container these variables. Put the key where you keep other secrets, and not into the image:

   ```bash
   ATELIER_KEY=<key>
   ATELIER_ADDRESS=https://atelier.example.com
   ATELIER_PUBLIC_KEY=<public key>
   ```

5. Check it in the container. It prints your name and what the key may do:

   ```bash
   atelier auth whoami
   ```

Anything else in the container can read these variables, so an agent there can do what the key may do. End the key when you do not need the container any more.

If you can see what the container prints, `atelier auth request-from https://atelier.example.com` works as well. It saves the key in a file in the home folder of the container.

## Run the server in a container

### Make the signing key

Atelier signs all keys with a signing key, and there is no password store to keep it in. Make one, and keep it with your other secrets:

```bash
openssl rand -base64 32
```

Give it to the container as `ATELIER_SIGNING_KEY`, and keep it the same. With another one, `serve` stops, because all keys would end.

### Set up the container

1. Install Atelier and Git in the image. For built-in agents without shell commands, also install [ripgrep and fd](run-agents.md#install-what-agents-need). Run it as a user with a home folder, such as `/home/app`.
2. Mount the project, always at the same path. The path is a part of what makes a workspace.
3. Mount storage that stays at `.config/atelier` in the home folder. It has the people, the keys, and what you allowed. Without it, each new container starts with nobody, and all keys are gone.
4. Put [a proxy](reach-atelier-from-other-machines.md#use-a-proxy) in front of it. In the container, `localhost` is the container itself, so Atelier also has to listen on the other addresses:

   ```bash
   atelier serve --public-address https://atelier.example.com --listen-address 0.0.0.0
   ```

5. Publish the port 4173 only to the proxy.

### Sign in for the first time

`serve` prints its link only in a terminal. Give the container one, with `docker run --tty` or `tty: true` in Compose. The link is then in the output of the container, for example in `docker logs`, and leads to the public address. It works once, in the next 10 minutes.

For another link later, start the container once with `--bootstrap-token` after `serve`.

### Run the controller there

Each of these needs a variable, because there is no password store:

- `ATELIER_CONTROLLER_KEY`: as an admin, choose **Make a key** and then **A controller**.
- `ATELIER_MODEL_KEY`: your key for the model service.

Run `atelier controller --initiative <id>` in the same container as the server, because it works on the same files. It finds the server there by itself.

## If it does not work

- **"Your user has no home folder"**: the user of the container is not in its `/etc/passwd`. Add it in the image, or use the variables above, which need no folder.
- **"This machine has no password store"**: `ATELIER_SIGNING_KEY` is missing.
- **"The signing key in a variable is not the one that Atelier used before"**: give the container its earlier value. If it is lost, start `atelier serve --new-signing-key` once in a terminal of the container. This ends all keys.
