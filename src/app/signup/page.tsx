"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ProfileFields, toProfilePayload, type ProfileForm } from "@/components/ProfileFields";

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState<ProfileForm>({ city: "Bengaluru", address: "", diet: "veg", allergens: [], budget: "500" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, email, password, profile: toProfilePayload(profile) }),
    });
    setBusy(false);
    if (res.ok) router.push("/profile");
    else setError((await res.json()).error?.message ?? "Sign up failed");
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-md space-y-4 rounded border bg-white p-6">
      <h1 className="text-2xl font-bold">Create your account</h1>
      <input className="w-full rounded border p-2" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
      <input className="w-full rounded border p-2" placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <input className="w-full rounded border p-2" placeholder="Password (8+ characters)" type="password" value={password}
        onChange={(e) => setPassword(e.target.value)} minLength={8} required />
      <ProfileFields value={profile} onChange={setProfile} />
      {error && <p className="whitespace-pre-wrap text-sm text-red-600">{error}</p>}
      <button disabled={busy} className="w-full rounded bg-orange-600 p-2 text-white disabled:opacity-50">{busy ? "Creating..." : "Sign up"}</button>
    </form>
  );
}
