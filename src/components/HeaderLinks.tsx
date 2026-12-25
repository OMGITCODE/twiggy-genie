"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { accountMessage, accountRequest } from "@/lib/client/account";

const LINK = "rounded-lg px-2 py-2.5 whitespace-nowrap hover:bg-ground sm:px-3";

/** The links on the right of the header. The page you are on is marked. */
export function HeaderLinks({ signedIn }: { signedIn: boolean }) {
  const path = usePathname();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function logout() {
    setError("");
    setBusy(true);
    try {
      const result = await accountRequest<{ ok: boolean }>("/api/auth/logout", "POST");
      if (result.ok !== true) throw new Error();
      window.location.replace("/login");
    } catch (err) {
      setError(accountMessage(err));
      setBusy(false);
    }
  }

  const pages = signedIn
    ? [["/chat", "Genie"], ["/profile", "Profile"], ["/evals", "Evals"]]
    : [["/evals", "Evals"], ...(path === "/login" ? [] : [["/login", "Log in"]])];
  return (
    <>
      {pages.map(([href, label]) => (
        <Link key={href} href={href} aria-current={path === href ? "page" : undefined}
          className={`${LINK} aria-[current=page]:font-semibold aria-[current=page]:underline aria-[current=page]:decoration-brand aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8`}>
          {label}
        </Link>
      ))}
      {signedIn && (
        <button type="button" disabled={busy} onClick={logout} className={`${LINK} text-muted`}>
          {busy ? "Logging out…" : "Log out"}
        </button>
      )}
      {!signedIn && path !== "/signup" && <Link href="/signup" className="btn btn-main ml-1 min-h-10">Sign up</Link>}
      {error && <span role="alert" className="absolute inset-x-0 top-14 z-10 bg-chili-soft px-4 py-2 text-center text-chili">{error}</span>}
    </>
  );
}
