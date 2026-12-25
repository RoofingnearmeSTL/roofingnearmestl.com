"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

// The bar starts visible, so visitors can still call if this script never runs. It hides only while it covers the form.
export default function CallBarClearance({ targetId, children }: { targetId: string; children: ReactNode }) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [covered, setCovered] = useState(false);

  useEffect(() => {
    const form = document.getElementById(targetId);
    const bar = wrapper.current?.firstElementChild;
    if (!form || !(bar instanceof HTMLElement)) return;

    function update() {
      if (!form || !bar) return;
      const target = form.getBoundingClientRect();
      const strip = bar.getBoundingClientRect();
      setCovered(strip.height > 0 && target.top < strip.bottom && target.bottom > strip.top);
    }

    const resize = new ResizeObserver(update);
    resize.observe(form);
    resize.observe(bar);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();
    return () => {
      resize.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [targetId]);

  return <div ref={wrapper} className={covered ? "invisible" : undefined}>{children}</div>;
}
