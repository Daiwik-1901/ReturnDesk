import { handler, methodNotAllowed, readJson } from "@/server/http";
import { createRequest, listRequests } from "@/server/requests";
import { createRequestSchema, parseBody, parseListQuery } from "@/server/validation";

export const GET = handler(async (request) => Response.json(await listRequests(parseListQuery(request.url))));

export const POST = handler(async (request) => {
  const created = await createRequest(parseBody(createRequestSchema, await readJson(request)));
  return Response.json(
    { data: created },
    { status: 201, headers: { Location: `/api/requests/${created.reference}` } },
  );
});

const notAllowed = methodNotAllowed("GET", "POST");
export { notAllowed as PUT, notAllowed as PATCH, notAllowed as DELETE };
