import Link from "next/link";

/** The admin pages' own links. */
export function AdminNav({ current }: { current: "reports" | "pilots" }) {
  const links = [
    { key: "reports", href: "/admin/reports", label: "REPORTS" },
    { key: "pilots", href: "/admin/pilots", label: "PILOTS" },
  ] as const;
  return (
    <nav className="flex flex-wrap gap-4 text-[length:var(--font-size-small)] tracking-widest" aria-label="Admin">
      {links.map((link) => (
        <Link key={link.key} href={link.href} className={link.key === current ? "text-accent" : "text-secondary hover:text-accent"} aria-current={link.key === current ? "page" : undefined}>
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
