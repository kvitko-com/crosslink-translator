import { describe, expect, it } from "vitest";
import { bridgeGateway, listenerAsset, parseAddress, sameSubnet } from "../../apps/api/lan-policy.ts";

describe("Private listener", () => {
  it("requires an unambiguous private IPv4 network", () => {
    for (const address of [
      undefined,
      "",
      "0.0.0.0/8",
      "127.0.0.1/24",
      "100.64.0.1/16",
      "172.32.0.1/16",
      "10.1.0.1/0",
      "172.16.0.1/11",
      "192.168.1.2/15",
      "192.168.0.2/33",
      "192.168.0.2/24/16",
      "192.168.1.254:444/24",
      "192.168.2.300/24",
      "::1/30",
    ]) {
      expect(parseAddress(address)).toBeUndefined();
    }
    for (const address of ["10.0.0.1/8", "172.16.0.1/12", "172.31.255.254/30", "192.168.1.1/16"]) {
      expect(parseAddress(address)).toBeDefined();
    }
  });
  it("matches the real netmask across octet boundaries", () => {
    const net = { host: "192.168.0.130", prefix: 23 };
    expect(sameSubnet("192.168.1.252", net)).toBe(true);
    for (const peer of ["192.168.2.1", "192.167.0.130", "127.0.0.1", "::1", "192.168.1.1, 8.8.8.8"]) {
      expect(sameSubnet(peer, net)).toBe(false);
    }
  });
  it("serves only the listener and its static assets", () => {
    expect(listenerAsset("/mark-dark.svg")).toBe("mark-dark.svg");
    expect(listenerAsset("/de.svg")).toBe("de.svg");
    expect(listenerAsset("/cn.svg")).toBe("cn.svg");
    expect(listenerAsset("/favicon.ico")).toBe("favicon.ico");
    expect(listenerAsset("/apple-icon.png")).toBe("apple-icon.png");
    expect(listenerAsset("/")).toBe("listen/index.html");
    expect(listenerAsset("/listen/")).toBe("listen/index.html");
    const chunk = "/_next/static/chunks/app/listen/page-abc123.js";
    expect(listenerAsset(chunk)).toBe(chunk.slice(1));
    for (const path of [
      "/admin/",
      "/broadcast/",
      "/api/v1/auth/local",
      "/api/v1/auth/status",
      "/api/v1/admin/password",
      "/api/v1/admin/network/certificate",
      "/_next/static/chunks/app/admin/page-a.js",
      "/_next/static/chunks/../admin.js",
      "/listen/../admin/",
      "/listen/%2e%2e/admin",
      "/server.key",
      "/root.cer",
    ]) {
      expect(listenerAsset(path)).toBeUndefined();
    }
  });
});

it("selects only an active default bridge gateway for Docker Desktop", () => {
  expect(bridgeGateway("eth0 00000000 010013AC 0003")).toBe("172.19.0.1");
  expect(bridgeGateway("eth0 000013AC 010013AC 0003")).toBeUndefined();
  expect(bridgeGateway("eth0 00000000 010013AC 0000")).toBeUndefined();
  expect(bridgeGateway("eth0 00000000 00000000 0003")).toBeUndefined();
});
