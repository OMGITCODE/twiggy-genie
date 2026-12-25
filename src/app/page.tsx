import Link from "next/link";
import { Bill } from "@/components/Bill";
import { Icon } from "@/components/icons";
import { currentUserId } from "@/lib/auth/session";

const README = "https://github.com/OMGITCODE/twiggy-genie#readme";

/** Checked by the server on every order. The codes are the ones an MCP client gets back. */
const REFUSED = [
  ["A dish that breaks your diet", "DIET_CONFLICT"],
  ["A dish with something you are allergic to", "ALLERGEN_CONFLICT"],
  ["A bill above the limit you gave", "BUDGET_EXCEEDED"],
  ["A delivery slower than you asked for", "ETA_EXCEEDED"],
  ["A confirmation more than 5 minutes old", "CONFIRMATION_EXPIRED"],
  ["More than ₹2,000 without a second confirmation", "HIGH_VALUE_CONFIRMATION_REQUIRED"],
];

/** One real result from the server: vegetarian, no peanuts, Bengaluru. */
function Example() {
  return (
    <figure className="mx-auto w-full max-w-md space-y-4">
      <p className="bubble">Something spicy under ₹300, within 30 minutes</p>
      <p>The Mysore Masala Dosa fits. Shall I place the order?</p>
      <Bill
        heading={<p className="text-sm text-muted">Your order</p>}
        restaurant="Sweet Corner 85"
        items={[{ name: "Mysore Masala Dosa (Regular)", quantity: 1, unit_price: 272 }]}
        total={272}
      >
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
          {["Vegetarian", "No peanuts", "Under ₹300", "19 minutes"].map((rule) => (
            <li key={rule} className="flex items-center gap-1"><Icon name="check" className="size-3.5 text-leaf" /> {rule}</li>
          ))}
        </ul>
      </Bill>
      <p className="bubble">Yes, place the order</p>
      <p className="flex items-center gap-2 font-semibold text-leaf"><Icon name="check" className="size-5" /> Order placed. It arrives in about 19 minutes.</p>
      <figcaption className="border-t pt-3 text-sm text-muted">An example, for a vegetarian in Bengaluru with a peanut allergy.</figcaption>
    </figure>
  );
}

export default async function Home() {
  const userId = await currentUserId();
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 lg:py-16">
      <div className="grid items-center gap-12 lg:grid-cols-[1.15fr_1fr] lg:gap-20">
        <div>
          <h1 className="text-5xl leading-none sm:text-6xl xl:text-7xl">Order food from any AI assistant, safely.</h1>
          <p className="mt-5 max-w-xl text-lg text-muted">
            Tell Genie what you feel like eating. The server checks your diet, allergies and budget, and nothing is ordered until you say yes.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3 text-lg">
            {userId ? (
              <>
                <Link className="btn btn-main min-h-12 px-6" href="/chat">Chat with Genie</Link>
                <Link className="link" href="/profile">Change your diet or allergies</Link>
              </>
            ) : (
              <>
                <Link className="btn btn-main min-h-12 px-6" href="/signup">Create an account</Link>
                <Link className="link" href="/login">Log in</Link>
              </>
            )}
          </div>
        </div>
        <Example />
      </div>

      <section className="mt-16 grid gap-6 border-t pt-10 lg:mt-24 lg:grid-cols-[1fr_2fr] lg:gap-12">
        <div>
          <h2 className="text-3xl leading-tight">What the server refuses</h2>
          <p className="mt-3 text-muted">These rules are code, not instructions to the AI. They are the same for Genie and for every other assistant you connect.</p>
        </div>
        <ul className="grid gap-x-8 sm:grid-cols-2">
          {REFUSED.map(([what, code]) => (
            <li key={code} className="flex gap-3 border-b py-4">
              <Icon name="cross" className="mt-0.5 size-5 text-chili" />
              <div className="min-w-0">
                <p className="font-semibold">{what}</p>
                <code className="text-xs break-words text-muted">{code}</code>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-14 grid gap-6 border-t pt-10 lg:mt-20 lg:grid-cols-[1fr_2fr] lg:gap-12">
        <div>
          <h2 className="text-3xl leading-tight">Connect your own assistant</h2>
          <p className="mt-3 text-muted">Genie uses Twiggy&apos;s MCP tools. Claude, Cursor and MCP Inspector can use the same ones.</p>
        </div>
        <dl className="card grid gap-x-6 gap-y-1 [&>dd]:mb-3 [&>dt]:text-muted sm:grid-cols-[10rem_1fr] sm:[&>dd]:mb-0 sm:gap-y-3">
          <dt>MCP endpoint</dt>
          <dd><code>/mcp</code> (Streamable HTTP)</dd>
          <dt>Header</dt>
          <dd><code className="break-words">Authorization: Bearer &lt;token&gt;</code></dd>
          <dt>Your token</dt>
          <dd>Create it on your <Link className="link" href="/profile">profile page</Link></dd>
          <dt>Automated tests</dt>
          <dd><code>POST /api/eval/token</code> gives a new test user</dd>
          <dt>Everything else</dt>
          <dd>Read the <a className="link" href={README}>README on GitHub</a></dd>
        </dl>
      </section>

      <p className="mt-14 text-sm text-muted">A demo project: the restaurants are sample data, the deliveries are simulated and nothing is charged.</p>
    </div>
  );
}
