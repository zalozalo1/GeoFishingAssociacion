import assert from "node:assert/strict";
import test from "node:test";
import {
  expectedRequestOrigin,
  isCrossSiteMutation,
} from "./request-origin.ts";

function request(headers: Record<string, string>) {
  return {
    headers: new Headers(headers),
    nextUrl: { origin: "http://0.0.0.0:3000", protocol: "http:" },
  };
}

test("accepts the browser origin forwarded by the trusted reverse proxy", () => {
  const input = request({
    host: "admin:3000",
    origin: "https://admin.example.com",
    "sec-fetch-site": "same-origin",
    "x-forwarded-host": "admin.example.com",
    "x-forwarded-proto": "https",
  });

  assert.equal(expectedRequestOrigin(input, true), "https://admin.example.com");
  assert.equal(isCrossSiteMutation(input, true), false);
});

test("uses the public host header for direct localhost access", () => {
  const input = request({
    host: "localhost:3000",
    origin: "http://localhost:3000",
    "sec-fetch-site": "same-origin",
  });

  assert.equal(isCrossSiteMutation(input), false);
});

test("rejects a mismatched origin and explicit cross-site fetches", () => {
  assert.equal(
    isCrossSiteMutation(
      request({ host: "localhost:3000", origin: "https://attacker.example" }),
    ),
    true,
  );
  assert.equal(
    isCrossSiteMutation(
      request({ host: "localhost:3000", "sec-fetch-site": "cross-site" }),
    ),
    true,
  );
});
