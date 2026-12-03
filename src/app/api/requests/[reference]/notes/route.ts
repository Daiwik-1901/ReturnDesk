import { handler, methodNotAllowed, readJson } from "@/server/http";
import { addNote } from "@/server/requests";
import { noteSchema, parseBody } from "@/server/validation";

type Context = RouteContext<"/api/requests/[reference]/notes">;

export const POST = handler(async (request, { params }: Context) => {
  const { reference } = await params;
  const { body } = parseBody(noteSchema, await readJson(request));
  return Response.json({ data: await addNote(reference, body) }, { status: 201 });
});

// Notes are never edited or deleted, and are read as part of their request.
const notAllowed = methodNotAllowed("POST");
export { notAllowed as GET, notAllowed as PUT, notAllowed as PATCH, notAllowed as DELETE };
