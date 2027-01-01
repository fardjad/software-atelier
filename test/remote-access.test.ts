/** Atelier behind a proxy with `https`, for browsers and agents on other machines. */
import { describe, expect, test } from "bun:test";
import {
  asSentTo,
  listenAddressIn,
  listenOnOwn,
  publicAddressIn,
  rejectForeignRequest,
} from "../src/infrastructure/web-server/own-addresses.ts";

describe("the public address", () => {
  test("has https, and a name of its own", () => {
    expect(publicAddressIn("https://atelier.example.com/")).toBe(
      "https://atelier.example.com",
    );
    expect(publicAddressIn("https://Atelier.example.com:8443")).toBe(
      "https://atelier.example.com:8443",
    );
    for (const text of ["http://a.example.com", "a.example.com", ""]) {
      expect(() => publicAddressIn(text)).toThrow("has to start with https");
    }
    for (const rest of ["/atelier", "/?a=b", "/#a"]) {
      expect(() => publicAddressIn(`https://a.example.com${rest}`)).toThrow(
        "a name of its own",
      );
    }
    expect(() => publicAddressIn("https://sam@a.example.com")).toThrow(
      "a name of its own",
    );
  });

  test("is needed to listen on another address", () => {
    const at = "https://a.example.com";
    expect(listenAddressIn("0.0.0.0", at)).toBe("0.0.0.0");
    expect(listenAddressIn("[::]", at)).toBe("::");
    expect(() => listenAddressIn("0.0.0.0", undefined)).toThrow(
      "needs --public-address",
    );
    expect(() => listenAddressIn("example.com", at)).toThrow("no IP address");
  });

  test("decides with the names of this machine which requests count", () => {
    const address = "https://a.example.com";
    const isRefused = (host: string, origin?: string) =>
      rejectForeignRequest(
        new Request(`http://${host}/api`, {
          headers: { host, ...(origin ? { origin } : {}) },
        }),
        { address, isLocal: true },
      ) !== null;
    expect(isRefused("a.example.com")).toBe(false);
    expect(isRefused("a.example.com:443")).toBe(false);
    expect(isRefused("localhost:4173")).toBe(false);
    expect(isRefused("[::1]:4173")).toBe(false);
    expect(isRefused("a.example.com", address)).toBe(false);
    expect(isRefused("localhost:4173", "http://localhost:4173")).toBe(false);
    // Somebody else, another port, and pages without encryption.
    expect(isRefused("b.example.com")).toBe(true);
    expect(isRefused("a.example.com:8443")).toBe(true);
    expect(isRefused("a.example.com", "http://a.example.com")).toBe(true);
    expect(isRefused("a.example.com", "http://localhost:4173")).toBe(true);
    expect(isRefused("localhost:4173", address)).toBe(true);
  });

  test("is what a route sees, with the rest of the request as it was", async () => {
    const sent = (host: string) =>
      new Request(`http://${host}/api/x?a=b%20c`, {
        method: "POST",
        headers: { host, "x-test": "1" },
        body: "text",
      });
    const seen = asSentTo(sent("a.example.com"), "https://a.example.com");
    expect(seen.url).toBe("https://a.example.com/api/x?a=b%20c");
    expect(seen.method).toBe("POST");
    expect(seen.headers.get("x-test")).toBe("1");
    expect(await seen.text()).toBe("text");
    const local = sent("localhost:4173");
    expect(asSentTo(local, "https://a.example.com")).toBe(local);
  });
});

test("listens for all networks in place of the address of this machine", async () => {
  const places = (also?: string, hasV6 = true) => {
    const got: string[] = [];
    listenOnOwn(
      4173,
      (hostname) => {
        got.push(hostname);
        return { port: 4173, stop: async () => {} };
      },
      { also, hasV6 },
    );
    return got;
  };
  expect(places()).toEqual(["127.0.0.1", "::1"]);
  expect(places("10.0.0.5")).toEqual(["127.0.0.1", "::1", "10.0.0.5"]);
  expect(places("0.0.0.0")).toEqual(["0.0.0.0", "::1"]);
  expect(places("::")).toEqual(["::"]);
  expect(places("127.0.0.1")).toEqual(["127.0.0.1", "::1"]);
  expect(places("0.0.0.0", false)).toEqual(["0.0.0.0"]);
});
