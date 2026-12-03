import { handler, methodNotAllowed, readJson } from "@/server/http";
import { getRequest, removeRequest, updateRequest } from "@/server/requests";
import { parseBody, updateRequestSchema } from "@/server/validation";

type Context = RouteContext<"/api/requests/[reference]">;

export const GET = handler(async (_request, { params }: Context) => {
  const { reference } = await params;
  return Response.json({ data: await getRequest(reference) });
});

export const PATCH = handler(async (request, { params }: Context) => {
  const { reference } = await params;
  const changes = parseBody(updateRequestSchema, await readJson(request));
  return Response.json({ data: await updateRequest(reference, changes) });
});

export const DELETE = handler(async (_request, { params }: Context) => {
  const { reference } = await params;
  await removeRequest(reference);
  return new Response(null, { status: 204 });
});

const notAllowed = methodNotAllowed("GET", "PATCH", "DELETE");
export { notAllowed as POST, notAllowed as PUT };
