import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { HeaderLinks } from "@/components/HeaderLinks";
import { Logo } from "@/components/icons";
import { currentUserId } from "@/lib/auth/session";
import { fontClasses } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food safely from any AI assistant over MCP, or chat with Genie.",
};
export const viewport: Viewport = { themeColor: "#ffffff" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // If the database is down, show the logged-out header instead of failing every page.
  const signedIn = Boolean(await currentUserId().catch(() => null));
  return (
    <html lang="en" className={`h-full antialiased ${fontClasses}`}>
      <body className="flex min-h-full flex-col">
        {/* 56 px high (h-14). The chat page counts on that to fill the rest of the screen. */}
        <header className="relative h-14 border-b bg-white">
          <nav className="mx-auto flex h-full max-w-6xl items-center px-3 text-[0.95rem] sm:px-6">
            <Link href="/" aria-label="Twiggy Genie, home" className="mr-auto flex items-center gap-2 rounded-lg">
              <Logo />
              <span className={`text-xl font-bold [font-stretch:88%] ${signedIn ? "hidden sm:inline" : "max-[23rem]:hidden"}`}>Twiggy Genie</span>
            </Link>
            <HeaderLinks signedIn={signedIn} />
          </nav>
        </header>
        <main className="flex w-full flex-1 flex-col">{children}</main>
      </body>
    </html>
  );
}
