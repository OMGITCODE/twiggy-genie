import Link from "next/link";
import { Logo } from "@/components/icons";

export default function NotFound() {
  return (
    <div className="card mx-auto my-auto max-w-md space-y-4 text-center">
      <Logo className="mx-auto size-14" />
      <h1 className="text-3xl">This page does not exist</h1>
      <p className="text-muted">The address may be old or misspelled.</p>
      <Link className="btn btn-main" href="/">Go to the home page</Link>
    </div>
  );
}
