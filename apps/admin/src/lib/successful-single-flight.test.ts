import assert from "node:assert/strict";
import test from "node:test";
import { SuccessfulSingleFlight } from "./successful-single-flight.ts";

const noCleanup = () => undefined;

test("coalesces concurrent work for the same key", async () => {
  const gate = Promise.withResolvers<string>();
  const singleFlight = new SuccessfulSingleFlight<string>(1_000);
  let calls = 0;

  const work = () => {
    calls += 1;
    return gate.promise;
  };

  const first = singleFlight.run("refresh-token", work);
  const second = singleFlight.run("refresh-token", work);
  gate.resolve("rotated-token-pair");

  assert.deepEqual(await Promise.all([first, second]), [
    "rotated-token-pair",
    "rotated-token-pair",
  ]);
  assert.equal(calls, 1);
});

test("briefly reuses success and starts new work after expiry", async () => {
  let now = 10_000;
  let calls = 0;
  const singleFlight = new SuccessfulSingleFlight<number>(
    5_000,
    () => now,
    noCleanup,
  );
  const work = async () => ++calls;

  assert.equal(await singleFlight.run("key", work), 1);
  now += 4_999;
  assert.equal(await singleFlight.run("key", work), 1);
  now += 1;
  assert.equal(await singleFlight.run("key", work), 2);
});

test("does not cache empty results or failures", async () => {
  const singleFlight = new SuccessfulSingleFlight<string>(1_000);
  let emptyCalls = 0;
  let failureCalls = 0;

  assert.equal(
    await singleFlight.run("empty", async () => {
      emptyCalls += 1;
      return undefined;
    }),
    undefined,
  );
  assert.equal(
    await singleFlight.run("empty", async () => {
      emptyCalls += 1;
      return undefined;
    }),
    undefined,
  );

  await assert.rejects(
    singleFlight.run("failure", async () => {
      failureCalls += 1;
      throw new Error("backend unavailable");
    }),
    /backend unavailable/,
  );
  await assert.rejects(
    singleFlight.run("failure", async () => {
      failureCalls += 1;
      throw new Error("backend unavailable");
    }),
    /backend unavailable/,
  );

  assert.equal(emptyCalls, 2);
  assert.equal(failureCalls, 2);
});
