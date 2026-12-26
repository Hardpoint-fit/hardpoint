"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** A header link that marks itself when its page is the one open. */
export function NavLink({ href, label, children }: { href: string; label?: string; children: ReactNode }) {
  const here = usePathname() === href;
  return (
    <Link href={href} className="nav-link" aria-current={here ? "page" : undefined} aria-label={label}>
      {children}
    </Link>
  );
}

/** The header's one action: start a fit. */
export function NewFitLink() {
  const here = usePathname() === "/fits/new";
  return (
    <Link href="/fits/new" className={`btn nav-new ${here ? "btn--on" : ""}`} aria-current={here ? "page" : undefined}>
      New fit
    </Link>
  );
}
