"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { accountMessage, accountRequest, AccountError } from "@/lib/client/account";
import { DeliveryFields, FoodFields, toProfilePayload, type ProfileForm } from "./ProfileFields";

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
    <form onSubmit={submit} aria-busy={busy} className={`mx-auto my-auto w-full px-4 py-8 sm:py-12 ${signup ? "max-w-4xl" : "max-w-md"}`}>
      <h1 className="text-4xl">{signup ? "Create your account" : "Log in"}</h1>
      {signup && <p className="mt-2 text-muted">Genie remembers what you tell it here, so you only say it once.</p>}
      <div className={`card mt-6 ${signup ? "grid gap-6 md:grid-cols-2 md:gap-x-10" : ""}`}>
        <div className="space-y-5">
          {signup && (
            <label className="block font-semibold">Name
              <input name="name" autoComplete="name" required maxLength={80} className="field" />
            </label>
          )}
          <label className="block font-semibold">Email
            <input name="email" autoComplete="email" placeholder="you@example.com" type="email" required className="field" />
          </label>
          <label className="block font-semibold">Password
            <input name="password" autoComplete={signup ? "new-password" : "current-password"} type="password"
              minLength={signup ? 8 : undefined} maxLength={signup ? 200 : undefined} required className="field" />
            {signup && <span className="text-sm font-normal text-muted">Use at least 8 characters.</span>}
          </label>
          {signup && <DeliveryFields value={profile} onChange={setProfile} />}
        </div>
        {signup && <FoodFields value={profile} onChange={setProfile} />}
        <div className={signup ? "md:col-span-2" : "mt-6"}>
          {error && <p role="alert" className="mb-4 rounded-xl bg-chili-soft p-3 whitespace-pre-wrap text-chili">{error}</p>}
          <div className={`flex flex-col items-center gap-4 ${signup ? "md:flex-row-reverse md:justify-between" : ""}`}>
            <button type="submit" disabled={busy} className={`btn btn-main min-h-12 w-full text-lg disabled:cursor-wait ${signup ? "md:w-64" : ""}`}>
              {signup ? (busy ? "Creating…" : "Sign up") : (busy ? "Logging in…" : "Log in")}
            </button>
            <p>
              {signup ? "Already have an account? " : "New to Twiggy? "}
              <Link href={signup ? "/login" : "/signup"} className="link">{signup ? "Log in" : "Sign up"}</Link>
            </p>
          </div>
        </div>
      </div>
    </form>
  );
}
