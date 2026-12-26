import { sessionStands } from "@/lib/auth/current-user";

export const dynamic = "force-dynamic";

// An open page asks here if its sign-in still stands. A failed read is a 500, never "signed out".
export async function GET() {
  return Response.json(
    { signedIn: await sessionStands() },
    { headers: { "cache-control": "no-store" } },
  );
}
