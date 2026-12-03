import { handler, methodNotAllowed, readJson } from "@/server/http";
import { transitionRequest } from "@/server/requests";
import { parseBody, transitionSchema } from "@/server/validation";

type Context = RouteContext<"/api/requests/[reference]/transitions">;

export const POST = handler(async (request, { params }: Context) => {
  const { reference } = await params;
  const transition = parseBody(transitionSchema, await readJson(request));
  return Response.json({ data: await transitionRequest(reference, transition) });
});

const notAllowed = methodNotAllowed("POST");
export { notAllowed as GET, notAllowed as PUT, notAllowed as PATCH, notAllowed as DELETE };
