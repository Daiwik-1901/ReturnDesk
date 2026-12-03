import { beforeEach, describe, expect, it } from "vitest";
import { api, requestIn } from "./api";

type Row = { reference: string; customerName: string };
const names = (body: { data: Row[] }) => body.data.map((row) => row.customerName);

describe("finding a request", () => {
  beforeEach(async () => {
    await requestIn("open", { customerName: "Asha 100%", customerEmail: "a@example.com", orderNumber: "ORD-1" });
    await requestIn("open", { customerName: "Bala", customerEmail: "b@example.com", orderNumber: "ORD-2", reason: "size_issue" });
    await requestIn("rejected", { customerName: "Chitra", customerEmail: "c@example.com", orderNumber: "ORD-3" });
    await requestIn("open", { customerName: "Dev", customerEmail: "d@example.com", orderNumber: "WEB-4" });
  });

  it("searches by customer, order and reference, ignoring case", async () => {
    expect(names((await api.list("q=bal")).body)).toEqual(["Bala"]);
    expect(names((await api.list("q=C@EXAMPLE")).body)).toEqual(["Chitra"]);
    expect(names((await api.list("q=web-4")).body)).toEqual(["Dev"]);
    const { reference } = (await api.list("q=bala")).body.data[0];
    expect(names((await api.list(`q=${reference.toLowerCase()}`)).body)).toEqual(["Bala"]);
  });

  it("treats LIKE wildcards as plain text", async () => {
    expect(names((await api.list("q=%25")).body)).toEqual(["Asha 100%"]);
    expect(names((await api.list("q=_")).body)).toEqual([]);
  });

  it("combines search, filters, sorting and paging", async () => {
    const search = "q=ord&status=open&sort=-customerName&pageSize=1";
    const first = (await api.list(`${search}&page=1`)).body;
    const second = (await api.list(`${search}&page=2`)).body;
    expect([...names(first), ...names(second)]).toEqual(["Bala", "Asha 100%"]);
    expect(first.pagination).toEqual({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
    expect(names((await api.list("status=open&reason=size_issue")).body)).toEqual(["Bala"]);
  });

  it("shows every row exactly once across pages when the sort value is tied", async () => {
    const pages = await Promise.all([1, 2, 3, 4].map((page) => api.list(`sort=status&pageSize=1&page=${page}`)));
    expect(new Set(pages.flatMap(({ body }) => names(body))).size).toBe(4);
  });

  it("returns an empty page with the real total when paging past the end", async () => {
    const { status, body } = await api.list("page=99");
    expect(status).toBe(200);
    expect(body).toMatchObject({ data: [], pagination: { total: 4 } });
  });

  it.each(["status=lost", "reason=bored", "sort=id;drop table notes", "page=0", "page=x", "pageSize=101", "unknown=1"])(
    "refuses %s",
    async (search) => {
      const { status, body } = await api.list(search);
      expect(status).toBe(400);
      expect(body.error.code).toBe("invalid_query");
    },
  );
});
