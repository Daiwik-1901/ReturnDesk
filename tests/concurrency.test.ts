import { expect, it } from "vitest";
import { api, requestIn, validRequest } from "./api";

const statuses = (results: { status: number }[]) => results.map((result) => result.status).sort();

it("creates one request when the same item is submitted 20 times at once", async () => {
  const results = await Promise.all(Array.from({ length: 20 }, () => api.create(validRequest())));
  expect(statuses(results)).toEqual([201, ...Array(19).fill(409)]);
  expect((await api.list()).body.pagination.total).toBe(1);
});

it("lets one decision win when approve and reject collide", async () => {
  const reference = await requestIn("in_review");
  const results = await Promise.all([
    api.move(reference, { to: "approved", resolution: "refund", refundAmount: 100 }),
    api.move(reference, { to: "rejected" }),
  ]);
  expect(statuses(results)).toEqual([200, 409]);
  const winner = results.find((result) => result.status === 200)!;
  expect((await api.get(reference)).body.data).toEqual(winner.body.data);
});

it("approves once when the button is clicked 10 times", async () => {
  const reference = await requestIn("in_review");
  const results = await Promise.all(
    Array.from({ length: 10 }, () => api.move(reference, { to: "approved", resolution: "replacement" })),
  );
  expect(statuses(results)).toEqual([200, ...Array(9).fill(409)]);
});

it("never ends up both removed and in review", async () => {
  const reference = await requestIn("open");
  const [removed, moved] = await Promise.all([api.remove(reference), api.move(reference, { to: "in_review" })]);
  // Either the removal wins (204, then 404) or the move wins (200, then 409).
  expect([[204, 404], [409, 200]]).toContainEqual([removed.status, moved.status]);
});

it("does not starve the connection pool when many edits collide with a live request", async () => {
  await requestIn("open");
  const others = await Promise.all(Array.from({ length: 15 }, (_, i) => requestIn("open", { itemSku: `SKU-${i}` })));
  const results = await Promise.all(others.map((reference) => api.update(reference, { itemSku: "SHOE-9" })));
  expect(statuses(results)).toEqual(Array(15).fill(409));
});

it("refuses to act on a version the agent is no longer looking at", async () => {
  const reference = await requestIn("in_review");
  const seen = (await api.get(reference)).body.data.version;
  expect((await api.update(reference, { quantity: 5, version: seen })).status).toBe(200);

  const staleEdit = await api.update(reference, { quantity: 1, version: seen });
  const staleApproval = await api.move(reference, { to: "approved", resolution: "replacement", version: seen });
  for (const stale of [staleEdit, staleApproval]) {
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatchObject({ code: "version_conflict", details: { currentVersion: seen + 1 } });
  }
  expect((await api.get(reference)).body.data).toMatchObject({ quantity: 5, status: "in_review" });
});
