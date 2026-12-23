"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** "Log in" and "Sign up" in the header. Hidden on the two pages that only work when you are logged in. */
export function LoginLinks() {
  const path = usePathname();
  if (path === "/chat" || path === "/profile") return null;
  return (
    <>
      <Link href="/login" className="hover:underline">Log in</Link>
      <Link href="/signup" className="rounded bg-orange-600 px-3 py-1 text-white hover:bg-orange-700">Sign up</Link>
    </>
  );
}
