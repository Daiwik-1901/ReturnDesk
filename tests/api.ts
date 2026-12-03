// Calls the real route handlers, so tests cover what an API client would see.
import * as collection from "@/app/api/requests/route";
import * as item from "@/app/api/requests/[reference]/route";
import * as notes from "@/app/api/requests/[reference]/notes/route";
import * as transitions from "@/app/api/requests/[reference]/transitions/route";
import type { Status } from "@/lib/domain";

const URL_BASE = "http://test/api/requests";

const send = (method: string, body?: unknown) =>
  new Request(URL_BASE, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const at = (reference: string) => ({ params: Promise.resolve({ reference }) });

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests assert on the shape at runtime
type Result = { status: number; body: any };

async function result(response: Promise<Response>): Promise<Result> {
  const { status, text } = await response.then(async (r) => ({ status: r.status, text: await r.text() }));
  return { status, body: text ? JSON.parse(text) : null };
}

export const api = {
  list: (search = "") => result(collection.GET(new Request(`${URL_BASE}?${search}`))),
  create: (body: unknown) => result(collection.POST(send("POST", body))),
  get: (ref: string) => result(item.GET(send("GET"), at(ref))),
  update: (ref: string, body: unknown) => result(item.PATCH(send("PATCH", body), at(ref))),
  remove: (ref: string) => result(item.DELETE(send("DELETE"), at(ref))),
  move: (ref: string, body: unknown) => result(transitions.POST(send("POST", body), at(ref))),
  note: (ref: string, body: unknown) => result(notes.POST(send("POST", body), at(ref))),
};

export const validRequest = (overrides: Record<string, unknown> = {}) => ({
  customerName: "Asha Rao",
  customerEmail: "asha@example.com",
  customerPhone: "+91 98200 12345",
  orderNumber: "ORD-1",
  itemSku: "SHOE-9",
  itemName: "Running Shoes",
  quantity: 1,
  reason: "damaged",
  ...overrides,
});

const PATHS: Record<Status, object[]> = {
  open: [],
  in_review: [{ to: "in_review" }],
  approved: [{ to: "in_review" }, { to: "approved", resolution: "replacement" }],
  rejected: [{ to: "in_review" }, { to: "rejected" }],
  completed: [{ to: "in_review" }, { to: "approved", resolution: "replacement" }, { to: "completed" }],
};

/** Creates a request and walks it to `status` through the API. */
export async function requestIn(status: Status, overrides: Record<string, unknown> = {}): Promise<string> {
  const created = await api.create(validRequest(overrides));
  const { reference } = created.body.data;
  for (const step of PATHS[status]) await api.move(reference, step);
  return reference;
}
