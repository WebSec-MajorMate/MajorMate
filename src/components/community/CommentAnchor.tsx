"use client";
import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

// Old notification/bookmark hashes are invisible to the server. Resolve them once.
export function CommentAnchor() {
 const router = useRouter(); const pathname = usePathname(); const search = useSearchParams();
 useEffect(() => {
  const resolve = () => {
   const match = /^#comment-([a-f0-9]{24})$/i.exec(window.location.hash);
   if (!match) return;
   const element = document.getElementById(`comment-${match[1]}`);
   if (element) { element.scrollIntoView(); return; }
   if (search.get("comment") === match[1]) return;
   const query = new URLSearchParams(search.toString()); query.set("comment", match[1]);
   router.replace(`${pathname}?${query}#comment-${match[1]}`);
  };
  resolve(); window.addEventListener("hashchange", resolve);
  return () => window.removeEventListener("hashchange", resolve);
 }, [pathname, router, search]);
 return null;
}
