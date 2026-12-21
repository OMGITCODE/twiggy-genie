import Link from "next/link";
import { currentUserId } from "@/lib/auth/session";

export default async function Home() {
  const userId = await currentUserId();
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold">Order food from any AI assistant, safely.</h1>
      <p className="max-w-2xl text-neutral-700">
        Twiggy exposes its catalogue, cart and orders as MCP tools. Genie, our own chat assistant, uses the same tools.
        Your diet, allergies and budget are enforced by the server, and nothing is ordered until you say yes.
      </p>
      {userId ? (
        <p>
          <Link className="rounded bg-orange-600 px-4 py-2 text-white" href="/chat">Chat with Genie</Link>{" "}
          or open your <Link className="text-orange-700 underline" href="/profile">profile</Link> to update your diet
          and allergies or create an MCP token.
        </p>
      ) : (
        <p className="space-x-3">
          <Link className="rounded bg-orange-600 px-4 py-2 text-white" href="/signup">Create an account</Link>
          <Link className="underline" href="/login">Log in</Link>
        </p>
      )}
      <section className="rounded border bg-white p-4 text-sm">
        <h2 className="mb-2 font-semibold">For MCP clients and automated tests</h2>
        <p>
          MCP endpoint: <code>/mcp</code> (Streamable HTTP, <code>Authorization: Bearer &lt;token&gt;</code>). Test
          tokens: <code>POST /api/eval/token</code>. See the README for details.
        </p>
      </section>
    </div>
  );
}
