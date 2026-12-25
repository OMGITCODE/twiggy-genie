"use client";

import { useEffect, useState } from "react";
import { CopyField } from "@/components/CopyField";
import { DeliveryFields, FoodFields, toProfilePayload, type ProfileForm } from "@/components/ProfileFields";
import { accountMessage, accountRequest, AccountError } from "@/lib/client/account";
import type { UserProfile } from "@/lib/services/users";

const SAVED = "Saved.";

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

  function change(next: ProfileForm) {
    setForm(next);
    setStatus(""); // "Saved." is only true until the next change
  }

  async function save() {
    if (!form || busy) return;
    setBusy("save");
    setStatus("");
    try {
      await accountRequest("/api/me/profile", "PUT", toProfilePayload(form));
      setStatus(SAVED);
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
    <div className="card mx-auto my-auto max-w-md space-y-4">
      <p role="alert" className="text-chili">{loadError}</p>
      <button className="btn" onClick={() => { setLoadError(""); setAttempt((n) => n + 1); }}>Retry</button>
    </div>
  );
  if (!form) return <p role="status" className="m-auto text-muted">Loading your profile…</p>;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-4xl">Your profile</h1>
      <p className="mt-2 text-muted">{who}</p>
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-4 text-2xl">What Genie knows about you</h2>
          <div className="space-y-5">
            <FoodFields value={form} onChange={change} />
            <DeliveryFields value={form} onChange={change} />
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <button disabled={busy !== null} onClick={save} className="btn btn-main min-w-28">{busy === "save" ? "Saving…" : "Save"}</button>
            {status && <p role="status" className={status === SAVED ? "font-semibold text-leaf" : "text-chili"}>{status}</p>}
          </div>
        </section>
        <section className="card space-y-4">
          <h2 className="text-2xl">Use Twiggy from Claude, Cursor or MCP Inspector</h2>
          <p className="text-muted">Add this server to your MCP client. It orders with the same diet, allergies and budget as Genie.</p>
          <CopyField label="Server URL" value={`${typeof window !== "undefined" ? window.location.origin : ""}/mcp`} />
          {token ? (
            <CopyField label="Header, with your token. It is shown only once, so copy it now." value={`Authorization: Bearer ${token}`} />
          ) : (
            <p>It also needs a personal token, sent as the header <code className="break-words">Authorization: Bearer &lt;your token&gt;</code>.</p>
          )}
          <button disabled={busy !== null} onClick={createToken} className="btn">{busy === "token" ? "Creating…" : "Create MCP token"}</button>
          {tokenError && <p role="alert" className="text-chili">{tokenError}</p>}
        </section>
      </div>
    </div>
  );
}
