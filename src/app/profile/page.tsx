"use client";

import { useEffect, useState } from "react";
import { ProfileFields, toProfilePayload, type ProfileForm } from "@/components/ProfileFields";
import { accountMessage, accountRequest, AccountError } from "@/lib/client/account";
import type { UserProfile } from "@/lib/services/users";

function failure(err: unknown) {
  if (err instanceof AccountError && err.status === 401) window.location.replace("/login");
  return accountMessage(err);
}

export default function ProfilePage() {
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [who, setWho] = useState("");
  const [status, setStatus] = useState("");
  const [token, setToken] = useState("");
  const [tokenError, setTokenError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<"save" | "token" | null>(null);

  useEffect(() => {
    let active = true;
    accountRequest<UserProfile>("/api/me/profile").then((p) => {
      if (!active) return;
      if (!p.email || !p.city || !p.diet || !Array.isArray(p.allergens)) {
        throw new AccountError("Could not read your profile. Please try again.");
      }
      setWho(`${p.name} (${p.email})`);
      setForm({ city: p.city, address: p.address, diet: p.diet, allergens: p.allergens, budget: p.defaultBudget ? String(p.defaultBudget) : "" });
    }).catch((err) => {
      if (active) setLoadError(failure(err));
    });
    return () => { active = false; };
  }, [attempt]);

  async function save() {
    if (!form || busy) return;
    setBusy("save");
    setStatus("");
    try {
      await accountRequest("/api/me/profile", "PUT", toProfilePayload(form));
      setStatus("Saved.");
    } catch (err) {
      setStatus(failure(err));
    } finally {
      setBusy(null);
    }
  }

  async function createToken() {
    if (busy) return;
    setBusy("token");
    setTokenError("");
    setToken("");
    try {
      const result = await accountRequest<{ token: string }>("/api/me/mcp-token", "POST");
      if (!result.token) throw new Error();
      setToken(result.token);
    } catch (err) {
      setTokenError(failure(err));
    } finally {
      setBusy(null);
    }
  }

  if (loadError) return (
    <div className="space-y-3">
      <p role="alert" className="text-red-700">{loadError}</p>
      <button className="rounded border px-3 py-2" onClick={() => { setLoadError(""); setAttempt((n) => n + 1); }}>
        Retry
      </button>
    </div>
  );
  if (!form) return <p role="status">Loading…</p>;
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <section className="space-y-4 rounded border bg-white p-6">
        <h1 className="text-2xl font-bold">Your profile</h1>
        <p className="text-sm text-neutral-600">{who}</p>
        <ProfileFields value={form} onChange={setForm} />
        <button disabled={busy !== null} onClick={save} className="rounded bg-orange-600 px-4 py-2 text-white">{busy === "save" ? "Saving…" : "Save"}</button>
        {status && <p role="status" className="text-sm">{status}</p>}
      </section>
      <section className="space-y-3 rounded border bg-white p-6 text-sm">
        <h2 className="text-lg font-semibold">Use Twiggy from Claude, Cursor or MCP Inspector</h2>
        <p>Create a personal token and add this server to your MCP client:</p>
        <p>URL: <code>{typeof window !== "undefined" ? window.location.origin : ""}/mcp</code></p>
        <p>Header: <code>Authorization: Bearer &lt;your token&gt;</code></p>
        <button disabled={busy !== null} onClick={createToken} className="rounded border px-3 py-1">Create MCP token</button>
        {tokenError && <p role="alert" className="text-red-700">{tokenError}</p>}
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
