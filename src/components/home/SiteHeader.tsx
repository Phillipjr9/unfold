"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/Icon";
import { Brand } from "@/components/Brand";

const LINKS = [
  { href: "#demo", label: "Live demo" },
  { href: "#why", label: "Why DocUnfold" },
  { href: "/tools", label: "Tools" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 px-3 pt-3">
      <div className="hp-header-bar mx-auto max-w-6xl rounded-[22px] border border-white/10 bg-night/80 backdrop-blur-xl">
        <div className="flex h-14 items-center justify-between gap-3 pl-3 pr-2">
          <Brand light />
          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
            {LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="rounded-full px-3.5 py-1.5 text-[13.5px] text-paper/65 transition-colors hover:bg-white/10 hover:text-paper"
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-1.5">
            <Link
              href="/workspace"
              className="group inline-flex h-10 items-center gap-1.5 rounded-2xl bg-butter px-4 text-[13.5px] font-semibold text-ink transition-[filter] hover:brightness-110"
            >
              Open workspace
              <span className="hidden transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 sm:block">
                <Icon name="arrow-out.webp" size={16} />
              </span>
            </Link>
            <button
              type="button"
              aria-expanded={open}
              aria-controls="home-menu"
              aria-label={open ? "Close menu" : "Open menu"}
              onClick={() => setOpen((value) => !value)}
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-2xl border border-white/15 md:hidden"
            >
              {open ? (
                <Icon name="close.webp" size={18} />
              ) : (
                <Icon name="menu.webp" size={24} />
              )}
            </button>
          </div>
        </div>
        {open ? (
          <nav
            id="home-menu"
            aria-label="Menu"
            className="grid border-t border-white/10 p-2 md:hidden"
          >
            {LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="rounded-xl px-3 py-2.5 text-[15px] text-paper hover:bg-white/10"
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
