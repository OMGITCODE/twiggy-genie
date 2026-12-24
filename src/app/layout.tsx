import type { Metadata } from "next";
import Link from "next/link";
import { LoginLinks } from "@/components/LoginLinks";
import { currentUserId } from "@/lib/auth/session";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food safely from any AI assistant over MCP, or chat with Genie.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // If the database is down, show the logged-out header instead of failing every page.
  const signedIn = Boolean(await currentUserId().catch(() => null));
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-orange-50/40 text-neutral-900">
        <header className="border-b bg-white">
          <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 text-sm sm:gap-x-4 sm:px-4">
            <Link href="/" className="text-lg font-bold text-orange-600">Twiggy Genie</Link>
            <span className="flex-1" />
            {signedIn && <Link href="/chat" className="hover:underline">Genie</Link>}
            {signedIn && <Link href="/profile" className="hover:underline">Profile</Link>}
            <Link href="/evals" className="hover:underline">Evals</Link>
            <LoginLinks signedIn={signedIn} />
          </nav>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-3 py-4 sm:px-4 sm:py-8">{children}</main>
      </body>
    </html>
  );
}
