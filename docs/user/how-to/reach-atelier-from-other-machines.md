# Reach Atelier from other machines

Atelier listens only on the machine where it runs. You can use it from another laptop, let a colleague in, or run an agent on another machine or in a container. There are two ways:

| Way            | Use it if                                             | What you need                            |
| -------------- | ----------------------------------------------------- | ---------------------------------------- |
| An SSH tunnel  | Only you use it, from machines that can reach it      | An SSH login on the machine of Atelier   |
| A public proxy | Other people use it, or agents without your SSH login | A name with a certificate, and a program |

Everybody signs in either way, and a key only does what its person allowed. See [Manage keys and people](manage-keys-and-people.md).

## Use an SSH tunnel

Use the same port on both ends, because a command checks that it talks to the address that it asked for:

```bash
ssh -N -L 4173:localhost:4173 <machine>
```

Then open `http://localhost:4173` on your own machine. In a project there, `atelier auth request-from http://localhost:4173` gets a key for the command line.

## Use a proxy

1. Set up a proxy with a certificate for a name of its own, such as `https://atelier.example.com`. A path on a name that you use for something else does not work, because other pages there could read the key of your browser.
2. Let the proxy pass everything to `http://127.0.0.1:4173`. It has to keep the `Host` header, pass on WebSockets, and leave quiet connections open for a few minutes, because a listener waits for work.
3. Start Atelier with the public address:

   ```bash
   atelier serve --public-address https://atelier.example.com
   ```

With [Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy), which also gets the certificate, the whole configuration is:

```text
atelier.example.com {
  reverse_proxy 127.0.0.1:4173
}
```

With nginx, put this into the `server` block that has your certificate:

```nginx
location / {
  proxy_pass http://127.0.0.1:4173;
  proxy_http_version 1.1;
  proxy_set_header Host $http_host;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_read_timeout 1h;
  client_max_body_size 50m;
}
```

Links that Atelier makes, such as an invitation, now lead to the public address. Atelier still works at `http://localhost:4173` on its own machine. Your browser is signed in for each address on its own.

### Run the proxy on another machine

Atelier then has to listen on an address that the proxy reaches:

```bash
atelier serve --public-address https://atelier.example.com --listen-address 10.0.0.5
```

The connection between the two is not encrypted, so everybody who can read it sees the keys. Use a private network that you trust, and let the firewall accept only the proxy on this port. For a container, see [Run the web app in a container](run-in-a-container.md#run-the-web-app-in-a-container).

## Connect an agent on another machine

1. Install the same version of Atelier there.
2. In the web app, open **Agents** and then **Connect an agent**. Under **Where it runs**, choose **On another machine or in a container**.
3. Paste the prompt into the agent, in the folder of its copy of the project.
4. The agent shows a code. Type it at the address that the agent shows, and allow the access.

The login belongs to that folder. In a second copy of the project on the same machine, the same `atelier auth request-from` command finds the login that is there and does not ask again.

The agent changes the files of its own copy. Share them with Git as you do with a colleague. The web app cannot show which files such an agent changed.

## If it does not work

- **"Atelier only accepts requests addressed to …"**: the proxy replaces the `Host` header, or you opened another name than the one of `--public-address`.
- **The page opens but does not update by itself**: the proxy does not pass on WebSockets.
- **A listener loses its connection again and again**: raise the time after which the proxy closes a quiet connection.
