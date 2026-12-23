"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { accountMessage, accountRequest } from "@/lib/client/account";

export function LoginLinks({ signedIn }: { signedIn: boolean }) {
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

  if (signedIn) {
    return (
      <>
        <button type="button" disabled={busy} onClick={logout} className="cursor-pointer hover:underline">
          {busy ? "Logging out…" : "Log out"}
        </button>
        {error && <span role="alert" className="text-red-700">{error}</span>}
      </>
    );
  }
  return (
    <>
      {path !== "/login" && <Link href="/login" className="hover:underline">Log in</Link>}
      {path !== "/signup" && <Link href="/signup" className="rounded bg-orange-700 px-3 py-2 text-white hover:bg-orange-800">Sign up</Link>}
    </>
  );
}
