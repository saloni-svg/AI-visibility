"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

// Puts a page's actions (e.g. Export PDF, Share link) into the top command bar.
export default function CommandSlot({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => setTarget(document.getElementById("sr-command-actions")), []);
  return target ? createPortal(children, target) : null;
}
