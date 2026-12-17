import { sessionFor } from '../_client.js';

/** Who this token is. The join page uses it to check a link before saying welcome. */
export async function GET(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  session.client.close();
  return Response.json({ role: session.user.role, name: session.user.name });
}
