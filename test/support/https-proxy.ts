/** A proxy with `https`, as somebody puts in front of Atelier to reach it from other machines. */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { type AddressInfo, connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:tls";

/** Windows has no `openssl` of its own. That of Git is not in `PATH`. */
export const canEncrypt = Bun.which("openssl") !== null;

/** It passes on everything as it is, also the `Host` and WebSockets. */
export async function httpsProxy() {
  const folder = await mkdtemp(join(tmpdir(), "atelier-proxy-"));
  const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
  const made = Bun.spawnSync([
    ...["openssl", "req", "-x509", "-newkey", "ec", "-nodes"],
    // Made in a few milliseconds, and RSA keys are not.
    ...["-pkeyopt", "ec_paramgen_curve:prime256v1"],
    ...["-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=localhost"],
    ...["-addext", "subjectAltName=DNS:localhost"],
  ]);
  if (!made.success) throw new Error(made.stderr.toString());
  const ca = await readFile(cert, "utf8");
  const sockets = new Set<Socket>();
  let target = { host: "127.0.0.1", port: 0 };
  const server = createServer(
    { key: await readFile(key), cert: ca },
    (from) => {
      const to = connect(target);
      for (const socket of [from, to]) {
        sockets.add(socket);
        socket.on("error", () => {});
        socket.on("close", () => {
          sockets.delete(socket);
          from.destroy();
          to.destroy();
        });
      }
      from.pipe(to).pipe(from);
    },
  );
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  return {
    address: `https://localhost:${port}`,
    /** For programs and requests that have to trust it. */
    ca,
    caFile: cert,
    passTo: (to: typeof target) => {
      target = to;
    },
    [Symbol.asyncDispose]: async () => {
      for (const socket of sockets) socket.destroy();
      server.close();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
