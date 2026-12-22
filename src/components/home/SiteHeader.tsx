"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { Brand } from "@/components/Brand";

const LINKS = [
  { href: "#demo", label: "Live demo" },
  { href: "#why", label: "Why Unfold" },
  { href: "/tools", label: "Tools" },
  { href: "#faq", label: "FAQ" },
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 px-3 pt-3">
      <div className="hp-header-bar mx-auto max-w-6xl rounded-[22px] border border-ink/10 bg-paper-3/85 backdrop-blur-xl">
        <div className="flex h-14 items-center justify-between gap-3 pl-3 pr-2">
          <Brand />
          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
            {LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="rounded-full px-3.5 py-1.5 text-[13.5px] text-soft transition-colors hover:bg-ink/[0.06] hover:text-ink"
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-1.5">
            <Link
              href="/workspace"
              className="group inline-flex h-10 items-center gap-1.5 rounded-2xl bg-ink px-4 text-[13.5px] font-medium text-paper transition-colors hover:bg-flame"
            >
              Open workspace
              <ArrowUpRight
                className="hidden h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 sm:block"
                aria-hidden="true"
              />
            </Link>
            <button
              type="button"
              aria-expanded={open}
              aria-controls="home-menu"
              aria-label={open ? "Close menu" : "Open menu"}
              onClick={() => setOpen((value) => !value)}
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-2xl border border-ink/10 text-ink md:hidden"
            >
              {open ? (
                <X className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Menu className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
        {open ? (
          <nav
            id="home-menu"
            aria-label="Menu"
            className="grid border-t border-ink/10 p-2 md:hidden"
          >
            {LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="rounded-xl px-3 py-2.5 text-[15px] text-ink hover:bg-ink/[0.06]"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        ) : null}
      </div>
    </header>
  );
}
