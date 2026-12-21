import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food safely from any AI assistant over MCP, or chat with Genie.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-orange-50/40 text-neutral-900">
        <header className="border-b bg-white">
          <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
            <Link href="/" className="text-lg font-bold text-orange-600">Twiggy Genie</Link>
            <span className="flex-1" />
            <Link href="/chat" className="hover:underline">Genie</Link>
            <Link href="/profile" className="hover:underline">Profile</Link>
            <Link href="/evals" className="hover:underline">Evals</Link>
            <Link href="/login" className="hover:underline">Log in</Link>
            <Link href="/signup" className="rounded bg-orange-600 px-3 py-1 text-white hover:bg-orange-700">Sign up</Link>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-3 py-4 sm:px-4 sm:py-8">{children}</main>
      </body>
    </html>
  );
}
