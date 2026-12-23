"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { accountMessage, accountRequest, AccountError } from "@/lib/client/account";
import { ProfileFields, toProfilePayload, type ProfileForm } from "./ProfileFields";

export function AccountForm({ signup }: { signup: boolean }) {
  const [profile, setProfile] = useState<ProfileForm>({ city: "Bengaluru", address: "", diet: "veg", allergens: [], budget: "500" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting.current) return;
    const fields = new FormData(e.currentTarget);
    const data = {
      email: String(fields.get("email")).trim(),
      password: fields.get("password"),
      ...(signup ? { name: String(fields.get("name")).trim(), profile: toProfilePayload(profile) } : {}),
    };
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await accountRequest<{ ok: boolean }>(signup ? "/api/auth/signup" : "/api/auth/login", "POST", data);
      if (result.ok !== true) throw new AccountError("Could not confirm your session. Please try again.");
      // Reload the server layout so the header and profile see the new cookie.
      window.location.replace("/profile");
    } catch (err) {
      const uncertain = signup && err instanceof AccountError && (!err.status || err.status >= 500);
      setError(accountMessage(err) + (uncertain ? " Your account may already exist. Try logging in before signing up again." : ""));
      // Only after a failure. After a success the profile page is loading, and a second tap would say "already exists".
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-busy={busy} className="mx-auto max-w-md space-y-4 rounded border bg-white p-5 sm:p-6">
      <h1 className="text-2xl font-bold">{signup ? "Create your account" : "Log in"}</h1>
      {signup && (
        <label className="block text-sm font-medium">Name
          <input name="name" autoComplete="name" placeholder="Name" required maxLength={80}
            className="mt-1 block w-full rounded border p-2 text-base font-normal" />
        </label>
      )}
      <label className="block text-sm font-medium">Email
        <input name="email" autoComplete="email" placeholder="Email" type="email" required
          className="mt-1 block w-full rounded border p-2 text-base font-normal" />
      </label>
      <label className="block text-sm font-medium">Password
        <input name="password" autoComplete={signup ? "new-password" : "current-password"} type="password"
          placeholder={signup ? "Password (8+ characters)" : "Password"} minLength={signup ? 8 : undefined}
          maxLength={signup ? 200 : undefined} required className="mt-1 block w-full rounded border p-2 text-base font-normal" />
        {signup && <span className="text-xs font-normal text-neutral-600">Use at least 8 characters.</span>}
      </label>
      {signup && <ProfileFields value={profile} onChange={setProfile} />}
      {error && <p role="alert" className="whitespace-pre-wrap text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={busy} className="w-full cursor-pointer rounded bg-orange-700 p-3 font-medium text-white hover:bg-orange-800 disabled:cursor-wait disabled:opacity-60">
        {signup ? (busy ? "Creating…" : "Sign up") : (busy ? "Logging in…" : "Log in")}
      </button>
      <p className="text-center text-sm">
        {signup ? "Already have an account? " : "New to Twiggy? "}
        <Link href={signup ? "/login" : "/signup"} className="text-orange-700 underline">{signup ? "Log in" : "Sign up"}</Link>
      </p>
    </form>
  );
}
