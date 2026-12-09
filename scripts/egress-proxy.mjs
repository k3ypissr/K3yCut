/* Local auth-injecting forward proxy (VM test tooling only).
 *
 * Why this exists: the sandbox egress proxy (hatch-egress-proxy:3128)
 * requires `Proxy-Authorization: Basic …` on CONNECT, but answers a
 * missing header with `403 Forbidden` instead of a `407` challenge —
 * so Chromium never gets the chance to send credentials and every
 * tunnel fails with ERR_TUNNEL_CONNECTION_FAILED (verified in the
 * net log). curl works because it sends the header preemptively.
 *
 * This proxy listens on 127.0.0.1, adds the header from the
 * HTTPS_PROXY env var, and forwards the tunnel to the egress proxy.
 * It never touches the app — only Playwright verification scripts
 * use it, and only inside this VM. Credentials are read from the
 * environment at runtime and never written anywhere.
 */
import http from "node:http";
import net from "node:net";

export function startEgressProxy() {
  const upstream = new URL(process.env.HTTPS_PROXY ?? process.env.https_proxy ?? "");
  if (upstream.hostname === "" || upstream.port === "") {
    throw new Error("egress-proxy: no HTTPS_PROXY env var set");
  }
  const auth =
    upstream.username !== ""
      ? `Basic ${Buffer.from(
          `${decodeURIComponent(upstream.username)}:${decodeURIComponent(upstream.password)}`,
        ).toString("base64")}`
      : null;

  const server = http.createServer();
  // server.close() alone waits for every open connection to end —
  // the browser's keep-alive CONNECT tunnels never do, so teardown
  // would hang forever. Track every socket and destroy them on
  // close, so a verification script always exits.
  const sockets = new Set();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("connect", (req, clientSocket, head) => {
    sockets.add(clientSocket);
    clientSocket.on("close", () => sockets.delete(clientSocket));
    const target = req.url ?? "";
    const upstreamSocket = net.connect(Number(upstream.port), upstream.hostname, () => {
      const headers = [
        `CONNECT ${target} HTTP/1.1`,
        `Host: ${target}`,
        "Proxy-Connection: keep-alive",
      ];
      if (auth !== null) headers.push(`Proxy-Authorization: ${auth}`);
      upstreamSocket.write(`${headers.join("\r\n")}\r\n\r\n`);
    });
    let established = false;
    let buffered = Buffer.alloc(0);
    upstreamSocket.on("data", (chunk) => {
      if (established) {
        clientSocket.write(chunk);
        return;
      }
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf("\r\n\r\n");
      if (end === -1) return;
      const headText = buffered.subarray(0, end).toString("utf8");
      const statusLine = headText.split("\r\n")[0] ?? "";
      if (!statusLine.includes("200")) {
        clientSocket.end(`HTTP/1.1 502 Bad Gateway\r\n\r\nUpstream CONNECT failed: ${statusLine}`);
        upstreamSocket.destroy();
        return;
      }
      established = true;
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      const rest = buffered.subarray(end + 4);
      if (rest.length > 0) clientSocket.write(rest);
      if (head.length > 0) upstreamSocket.write(head);
      // From here on the two sockets forward each other directly.
      // (No .pipe() here: the data handler above already forwards
      // upstream -> client, and piping as well would duplicate bytes
      // and corrupt the TLS stream.)
      clientSocket.on("data", (chunk) => upstreamSocket.write(chunk));
    });
    upstreamSocket.on("error", () => {
      if (!established) clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    });
    upstreamSocket.on("close", () => sockets.delete(upstreamSocket));
    sockets.add(upstreamSocket);
    clientSocket.on("error", () => upstreamSocket.destroy());
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("egress-proxy: could not bind"));
        return;
      }
      resolve({
        port: address.port,
        url: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise((done) => {
            for (const socket of sockets) socket.destroy();
            server.close(() => done());
          }),
      });
    });
  });
}
