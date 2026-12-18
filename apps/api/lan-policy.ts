import { isIPv4 } from "node:net";

export function parseAddress(cidr: string | undefined) {
  const [host, bits, ...rest] = (cidr ?? "").split("/");
  if (
    rest.length ||
    !isIPv4(host) ||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(host) ||
    !/^\d{1,2}$/.test(bits)
  )
    return;
  const prefix = Number(bits);
  if (prefix > 30 || prefix < (host.startsWith("10.") ? 8 : host.startsWith("172.") ? 12 : 16)) return;
  return { host, prefix };
}
export function sameSubnet(peer: string, net: { host: string; prefix: number }) {
  if (!isIPv4(peer)) return false;
  const ip = (s: string) => s.split(".").reduce((n, v) => (n << 8) | Number(v), 0);
  return (ip(peer) ^ ip(net.host)) >>> (32 - net.prefix) === 0;
}
export function listenerAsset(path: string) {
  if (path === "/opus-license.txt" || path === "/favicon.ico" || path === "/apple-icon.png")
    return path.slice(1);
  if (path === "/listen/" || path === "/listen" || path === "/") return "listen/index.html";
  if (/^\/(?:mark|mark-dark|icon|es|fr|pt|ru|ua|us|br|de|cn)\.svg$/.test(path) || path === "/hills.webp")
    return path.slice(1);
  if (
    /^\/_next\/static\/(?:css\/[\w.-]+\.css|media\/[\w.-]+\.woff2?|chunks\/(?:app\/(?:listen\/)?)?[\w.-]+\.js)$/.test(
      path,
    )
  )
    return path.slice(1);
}

// Docker Desktop may NAT host connections through the Compose bridge rather
// than the address returned by gateway.docker.internal. Trust only its exact IP.
export function bridgeGateway(routes: string) {
  for (const row of routes.split("\n")) {
    const [, destination, gateway, flags] = row.trim().split(/\s+/);
    if (
      destination !== "00000000" ||
      !/^[a-fA-F0-9]{8}$/.test(gateway) ||
      (Number.parseInt(flags, 16) & 3) !== 3
    )
      continue;
    const ip = [...Buffer.from(gateway, "hex")].reverse().join(".");
    if (ip !== "0.0.0.0") return ip;
  }
}
