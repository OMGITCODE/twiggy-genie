import Image from "next/image";
import Link from "next/link";
import { Bill } from "@/components/Bill";
import { Icon } from "@/components/icons";
import { currentUserId } from "@/lib/auth/session";
import dosa from "./masala-dosa.svg";

const README = "https://github.com/OMGITCODE/twiggy-genie#readme";

/** Checked by the server on every order. The codes are the ones an MCP client gets back. */
const RULES = [
  { rule: "Dishes that break your diet are blocked", codes: ["DIET_CONFLICT"] },
  { rule: "Dishes tagged with your allergens are blocked", codes: ["ALLERGEN_CONFLICT"] },
  { rule: "A bill above the limit you gave is refused", codes: ["BUDGET_EXCEEDED"] },
  { rule: "A delivery slower than you asked for is refused", codes: ["ETA_EXCEEDED"] },
  { rule: "Your yes counts for one order, for 5 minutes", codes: ["CONFIRMATION_USED", "CONFIRMATION_EXPIRED"] },
  { rule: "Above ₹2,000 you confirm a second time", codes: ["HIGH_VALUE_CONFIRMATION_REQUIRED"] },
];

/** One real result from the server: vegetarian, peanut allergy, Bengaluru. The bill lies on the picture, like on a table. */
function Example() {
  return (
    <figure className="mx-auto w-full max-w-md">
      <p className="text-sm font-semibold text-muted">Example order</p>
      <p className="bubble mt-2">Something spicy under ₹300, within 30 minutes</p>
      <p className="mt-3">The Mysore Masala Dosa fits. Shall I place the order?</p>
      <Image src={dosa} alt="A golden masala dosa on a banana leaf, with coconut chutney and sambar" loading="eager" className="mt-1 w-full" />
      <div className="relative -mt-[17%]">
        <Bill
          heading={<p className="text-sm text-muted">Your order</p>}
          restaurant="Sweet Corner 85"
          items={[{ name: "Mysore Masala Dosa (Regular)", quantity: 1, unit_price: 272 }]}
          total={272}
        >
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
            {["Vegetarian", "Not tagged with peanut", "Under ₹300", "19 minutes"].map((rule) => (
              <li key={rule} className="flex items-center gap-1"><Icon name="check" className="size-3.5 text-leaf" /> {rule}</li>
            ))}
          </ul>
        </Bill>
      </div>
      <p className="bubble mt-4">Yes, place the order</p>
      <p className="mt-3 flex items-center gap-2 font-semibold text-leaf"><Icon name="check" className="size-5" /> Order placed. It arrives in about 19 minutes.</p>
      <figcaption className="mt-3 text-sm text-muted">For a vegetarian in Bengaluru with a peanut allergy.</figcaption>
    </figure>
  );
}

export default async function Home() {
  const userId = await currentUserId();
  return (
    <>
      <div className="border-b bg-ivory">
        <div className="mx-auto grid w-full max-w-6xl items-center gap-10 px-4 py-8 sm:px-6 lg:grid-cols-2 lg:gap-16 lg:py-12">
          <div>
            <h1 className="text-6xl leading-[0.95] sm:text-7xl xl:text-8xl">Good food. <span className="block">Your rules.</span></h1>
            <p className="mt-5 max-w-lg text-lg text-muted">
              Tell Genie what you’re craving. It checks your budget, diet and saved allergies, then shows the total before you confirm.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3 text-lg">
              {userId ? (
                <>
                  <Link className="btn btn-main min-h-12 px-6" href="/chat">Chat with Genie</Link>
                  <Link className="link py-2" href="/profile">Change your diet or allergies</Link>
                </>
              ) : (
                <>
                  <Link className="btn btn-main min-h-12 px-6" href="/signup">Create an account</Link>
                  <Link className="link py-2" href="/login">Log in</Link>
                </>
              )}
            </div>
            <p className="mt-4 text-sm font-semibold">Simulated orders · No payment taken</p>
          </div>
          <Example />
        </div>
      </div>

      <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
        <section className="grid gap-6 lg:grid-cols-[1fr_2fr] lg:gap-12">
          <div>
            <h2 className="text-3xl leading-tight">How Genie protects your order</h2>
            <p className="mt-3 text-muted">These rules are code, not instructions to the AI. They are the same for Genie and for every other assistant you connect.</p>
          </div>
          <ul className="grid gap-x-8 sm:grid-cols-2">
            {RULES.map(({ rule }) => (
              <li key={rule} className="flex gap-3 border-b py-4 font-semibold"><Icon name="check" className="mt-0.5 size-5 text-leaf" /> {rule}</li>
            ))}
          </ul>
        </section>

        <section className="mt-12 grid gap-6 lg:mt-16 lg:grid-cols-[1fr_2fr] lg:gap-12">
          <div>
            <h2 className="text-3xl leading-tight">Connect your own assistant</h2>
            <p className="mt-3 text-muted">Genie uses Twiggy&apos;s MCP tools. Claude, Cursor and MCP Inspector can use the same ones.</p>
          </div>
          <details className="card group self-start">
            <summary className="flex items-center justify-between gap-3 font-semibold">For developers: MCP details and error codes <Icon name="down" className="size-5 group-open:rotate-180" /></summary>
            <dl className="mt-5 grid gap-x-6 gap-y-1 [&>dd]:mb-3 [&>dt]:text-muted sm:grid-cols-[10rem_1fr] sm:[&>dd]:mb-0 sm:gap-y-3">
              <dt>MCP endpoint</dt>
              <dd><code>/mcp</code> (Streamable HTTP)</dd>
              <dt>Header</dt>
              <dd><code className="wrap-anywhere">Authorization: Bearer &lt;token&gt;</code></dd>
              <dt>Your token</dt>
              <dd>Create it on your <Link className="link py-1" href="/profile">profile page</Link></dd>
              <dt>Automated tests</dt>
              <dd><code>POST /api/eval/token</code> gives a new test user</dd>
              <dt>Everything else</dt>
              <dd>Read the <a className="link py-1" href={README}>README on GitHub</a></dd>
            </dl>
            <h3 className="mt-6 border-t pt-5 font-semibold">The error code for each rule</h3>
            <ul className="mt-3 space-y-3">
              {RULES.map(({ rule, codes }) => (
                <li key={rule}>
                  {rule}
                  <span className="block text-sm text-muted">{codes.map((code) => <code key={code} className="mr-3 wrap-anywhere">{code}</code>)}</span>
                </li>
              ))}
            </ul>
          </details>
        </section>
      </div>
    </>
  );
}
