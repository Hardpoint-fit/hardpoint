"use client";

// Copying from a button, for a fit string and for a fit's link: the text goes to the clipboard, or, when the browser
// doesn't allow that, into a field to copy it from by hand.
import { useState } from "react";

export function useCopyText() {
  const [copied, setCopied] = useState(false);
  const [byHand, setByHand] = useState<string | null>(null);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setByHand(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setByHand(text);
    }
  };
  return { copied, byHand, copy };
}

export function CopyByHand({ text, label }: { text: string; label: string }) {
  return <input className="input w-full normal-case" readOnly value={text} onFocus={(event) => event.currentTarget.select()} aria-label={label} />;
}
