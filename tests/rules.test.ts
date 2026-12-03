import { describe, expect, it } from "vitest";
import { STATUSES, TRANSITIONS } from "@/lib/domain";
import { query } from "@/server/db";
import { api, requestIn, validRequest } from "./api";

describe("raising a request", () => {
  it("generates the reference and starts Open", async () => {
    const { status, body } = await api.create(validRequest());
    expect(status).toBe(201);
    expect(body.data).toMatchObject({ status: "open", resolution: null, refundAmount: null });
    expect(body.data.reference).toMatch(/^RD-\d+$/);
  });

  it("refuses a reference or status typed in by the caller", async () => {
    const { status, body } = await api.create(validRequest({ reference: "RD-1", status: "approved" }));
    expect(status).toBe(422);
    expect(Object.keys(body.error.details.fields)).toEqual(["reference", "status"]);
  });

  it("reports every invalid field at once", async () => {
    const { status, body } = await api.create({ customerEmail: "nope", quantity: 0, itemName: "a\u0000b" });
    expect(status).toBe(422);
    expect(body.error.code).toBe("validation_failed");
    expect(Object.keys(body.error.details.fields).sort()).toEqual([
      "customerEmail", "customerName", "itemName", "itemSku", "orderNumber", "quantity", "reason",
    ]);
  });
});

describe("rule 1: status flow", () => {
  const pairs = STATUSES.flatMap((from) => STATUSES.map((to) => ({ from, to, legal: TRANSITIONS[from].some((next) => next === to) })));

  it.each(pairs)("$from -> $to (legal: $legal)", async ({ from, to, legal }) => {
    const reference = await requestIn(from);
    const { status, body } = await api.move(reference, to === "approved" ? { to, resolution: "replacement" } : { to });
    if (legal) {
      expect(status).toBe(200);
      expect(body.data.status).toBe(to);
    } else {
      expect(status).toBe(409);
      expect(body.error).toMatchObject({ code: "illegal_transition", details: { from, to, allowed: TRANSITIONS[from] } });
      expect((await api.get(reference)).body.data.status).toBe(from);
    }
  });

  it("allows exactly the four moves in the brief", () => {
    expect(pairs.filter((pair) => pair.legal).map(({ from, to }) => `${from}>${to}`)).toEqual([
      "open>in_review", "in_review>approved", "in_review>rejected", "approved>completed",
    ]);
  });
});

describe("rule 2: approval needs a resolution", () => {
  it.each([
    ["no resolution", {}, "resolution"],
    ["unknown resolution", { resolution: "cash" }, "resolution"],
    ["refund without amount", { resolution: "refund" }, "refundAmount"],
    ["refund of zero", { resolution: "refund", refundAmount: 0 }, "refundAmount"],
    ["negative refund", { resolution: "refund", refundAmount: -5 }, "refundAmount"],
    ["refund that rounds to zero", { resolution: "refund", refundAmount: 0.001 }, "refundAmount"],
    ["replacement with amount", { resolution: "replacement", refundAmount: 10 }, "refundAmount"],
    ["store credit with amount", { resolution: "store_credit", refundAmount: 10 }, "refundAmount"],
  ])("refuses %s", async (_name, fields, badField) => {
    const reference = await requestIn("in_review");
    const { status, body } = await api.move(reference, { to: "approved", ...fields });
    expect(status).toBe(422);
    expect(body.error.details.fields).toHaveProperty(badField);
    expect((await api.get(reference)).body.data.status).toBe("in_review");
  });

  it("records a refund and keeps it after completion", async () => {
    const reference = await requestIn("in_review");
    await api.move(reference, { to: "approved", resolution: "refund", refundAmount: 499.5 });
    const { body } = await api.move(reference, { to: "completed" });
    expect(body.data).toMatchObject({ status: "completed", resolution: "refund", refundAmount: 499.5 });
  });

  it("refuses a resolution on any other move", async () => {
    const reference = await requestIn("in_review");
    expect((await api.move(reference, { to: "rejected", resolution: "replacement" })).status).toBe(422);
  });
});

describe("rule 3: one live request per item", () => {
  it.each(["open", "in_review", "approved"] as const)("refuses a duplicate while %s", async (status) => {
    const reference = await requestIn(status);
    const duplicate = await api.create(validRequest({ orderNumber: " ord-1 ", itemSku: "shoe-9", customerEmail: "other@example.com" }));
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toMatchObject({ code: "duplicate_request", details: { existingReference: reference } });
  });

  it.each(["rejected", "completed"] as const)("allows a new request once %s", async (status) => {
    await requestIn(status);
    expect((await api.create(validRequest())).status).toBe(201);
  });

  it("allows a new request once an open one was removed", async () => {
    await api.remove(await requestIn("open"));
    expect((await api.create(validRequest())).status).toBe(201);
  });

  it("refuses an edit that would create a duplicate", async () => {
    const first = await requestIn("open");
    const second = await requestIn("open", { itemSku: "OTHER" });
    const { status, body } = await api.update(second, { itemSku: "SHOE-9" });
    expect(status).toBe(409);
    expect(body.error.details.existingReference).toBe(first);
  });
});

describe("rule 4: locked once decided", () => {
  it.each(["open", "in_review"] as const)("allows edits while %s and touches only what was sent", async (status) => {
    const reference = await requestIn(status);
    const { body } = await api.update(reference, { quantity: 3 });
    expect(body.data).toMatchObject({ quantity: 3, customerPhone: "+91 98200 12345", status });
  });

  it.each(["approved", "rejected", "completed"] as const)("refuses edits but accepts notes when %s", async (status) => {
    const reference = await requestIn(status);
    const edit = await api.update(reference, { quantity: 3 });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe("request_locked");
    expect((await api.note(reference, { body: "Still talking" })).status).toBe(201);
  });

  it("cannot change status or resolution through an edit", async () => {
    const reference = await requestIn("open");
    expect((await api.update(reference, { status: "completed" })).status).toBe(422);
    expect((await api.update(reference, { resolution: "refund" })).status).toBe(422);
  });
});

describe("rule 5: removal", () => {
  it.each(["open", "rejected"] as const)("hides a request that is %s but keeps the row", async (status) => {
    const reference = await requestIn(status);
    await api.note(reference, { body: "Kept for the record" });
    expect((await api.remove(reference)).status).toBe(204);

    expect((await api.get(reference)).status).toBe(404);
    expect((await api.list()).body.pagination.total).toBe(0);
    expect((await api.remove(reference)).status).toBe(404);
    expect((await api.note(reference, { body: "Hello?" })).status).toBe(404);
    expect((await api.update(reference, { quantity: 2 })).status).toBe(404);
    expect((await api.move(reference, { to: "in_review" })).status).toBe(404);

    const rows = await query("SELECT removed_at FROM return_requests WHERE reference = $1", [reference]);
    expect(rows[0].removed_at).not.toBeNull();
    expect(await query("SELECT 1 FROM notes")).toHaveLength(1);
  });

  it.each(["in_review", "approved", "completed"] as const)("refuses when %s", async (status) => {
    const reference = await requestIn(status);
    const { status: code, body } = await api.remove(reference);
    expect(code).toBe(409);
    expect(body.error.code).toBe("removal_not_allowed");
    expect((await api.get(reference)).status).toBe(200);
  });
});

describe("notes", () => {
  it("come back in the order they were written", async () => {
    const reference = await requestIn("open");
    for (const body of ["one", "two", "three"]) await api.note(reference, { body });
    const { body } = await api.get(reference);
    expect(body.data.notes.map((note: { body: string }) => note.body)).toEqual(["one", "two", "three"]);
  });

  it("cannot be changed or deleted even with direct SQL", async () => {
    await api.note(await requestIn("open"), { body: "Original" });
    await expect(query("UPDATE notes SET body = 'x'")).rejects.toThrow("not allowed");
    await expect(query("DELETE FROM notes")).rejects.toThrow("not allowed");
    await expect(query("DELETE FROM return_requests")).rejects.toThrow("not allowed");
  });
});
