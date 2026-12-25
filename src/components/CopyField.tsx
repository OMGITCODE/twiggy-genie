"use client";

import { useState } from "react";
import { Icon } from "./icons";

/** A value to copy into another app, in one tap. The text stays selectable, in case the browser forbids copying. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div>
      <p className="font-semibold">{label}</p>
      <div className="mt-1.5 flex items-center gap-2 rounded-xl border bg-ground py-1 pr-1 pl-3">
        <code className="min-w-0 flex-1 break-all">{value}</code>
        <button type="button" onClick={copy} aria-label={`Copy: ${label}`} className="btn min-w-24 px-3">
          <Icon name={copied ? "check" : "copy"} /> <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
    </div>
  );
}
