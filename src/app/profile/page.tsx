"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ProfileFields, toProfilePayload, type ProfileForm } from "@/components/ProfileFields";

export default function ProfilePage() {
  const router = useRouter();
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [who, setWho] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/me/profile").then(async (res) => {
      if (res.status === 401) return router.push("/login");
      const p = await res.json();
      setWho(`${p.name} (${p.email})`);
      setForm({ city: p.city, address: p.address, diet: p.diet, allergens: p.allergens, budget: p.defaultBudget ? String(p.defaultBudget) : "" });
    });
  }, [router]);

  async function save() {
    if (!form) return;
    const res = await fetch("/api/me/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(toProfilePayload(form)),
    });
    setStatus(res.ok ? "Saved." : (await res.json()).error?.message ?? "Could not save");
  }

  async function createToken() {
    const res = await fetch("/api/me/mcp-token", { method: "POST" });
    if (res.ok) setToken((await res.json()).token);
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  if (!form) return <p>Loading...</p>;
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <section className="space-y-4 rounded border bg-white p-6">
        <h1 className="text-2xl font-bold">Your profile</h1>
        <p className="text-sm text-neutral-600">{who}</p>
        <ProfileFields value={form} onChange={setForm} />
        <button onClick={save} className="rounded bg-orange-600 px-4 py-2 text-white">Save</button>
        {status && <p className="text-sm">{status}</p>}
        <button onClick={logout} className="block text-sm text-neutral-600 underline">Log out</button>
      </section>
      <section className="space-y-3 rounded border bg-white p-6 text-sm">
        <h2 className="text-lg font-semibold">Use Twiggy from Claude, Cursor or MCP Inspector</h2>
        <p>Create a personal token and add this server to your MCP client:</p>
        <p>URL: <code>{typeof window !== "undefined" ? window.location.origin : ""}/mcp</code></p>
        <p>Header: <code>Authorization: Bearer &lt;your token&gt;</code></p>
        <button onClick={createToken} className="rounded border px-3 py-1">Create MCP token</button>
        {token && (
          <div className="space-y-1">
            <p className="font-medium">Copy it now. It is shown only once:</p>
            <code className="block break-all rounded bg-neutral-100 p-2">{token}</code>
          </div>
        )}
      </section>
    </div>
  );
}
