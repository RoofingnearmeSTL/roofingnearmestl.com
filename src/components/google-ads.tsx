"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { rememberLandingSource } from "./lead-form";
import { ADS_ENHANCED_CONVERSIONS, ADS_TAG_ID, LIVE_HOST, META_PIXEL_ID } from "@/lib/tracking";
import { reportPhoneTap } from "@/lib/call-conversion";
import { useScrollDepth } from "@/lib/form-tracking";

// Marketing tags:
// - Google Ads: always on; conversion IDs live in src/lib/tracking.ts (Vercel env vars can override them)
// - NEXT_PUBLIC_GA4_ID (G-XXXXXXX): Google Analytics 4, off until set in Vercel
// - Meta (Facebook/Instagram) Pixel: on for the live site only; ID in src/lib/tracking.ts (NEXT_PUBLIC_META_PIXEL_ID
//   overrides it). Lead fires only after the server saves a request (src/lib/lead-conversion.ts).
const googleTagIds = [
  ADS_TAG_ID,
  /^G-[A-Z0-9]+$/.test(process.env.NEXT_PUBLIC_GA4_ID ?? "") ? process.env.NEXT_PUBLIC_GA4_ID! : "",
].filter(Boolean);
const metaPixelId = META_PIXEL_ID;

type TrackingWindow = Window & {
  gtag?: (command: "event", name: string, parameters: Record<string, unknown>) => void;
  fbq?: (command: "track", name: string, parameters?: Record<string, string>) => void;
};

// Reports taps on phone links: a plain click_to_call analytics event (read in GA4 once it is on) and, when a Google
// Ads call destination is set for that line (NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_MO / _IL), one call report in
// callback mode (src/lib/call-conversion.ts). One listener covers every tel: link on the site.
function useCallTracking() {
  useEffect(() => {
    function onClick(event: MouseEvent) {
      const link = (event.target as Element | null)?.closest?.('a[href^="tel:"]');
      if (!link) return;
      const w = window as TrackingWindow;
      w.gtag?.("event", "click_to_call", { phone_number: link.getAttribute("href")!.slice(4), page_path: location.pathname });
      const modified = event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented;
      const { prevented } = reportPhoneTap({
        href: link.getAttribute("href")!,
        w,
        modified,
        navigate: (href) => { window.location.href = href; },
      });
      if (prevented) event.preventDefault();
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
}

// The pixel's first PageView fires on load; report later in-site navigations too.
function useMetaPageViews() {
  const pathname = usePathname();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    (window as TrackingWindow).fbq?.("track", "PageView");
  }, [pathname]);
}

export default function GoogleAds() {
  useCallTracking();
  useMetaPageViews();
  const pathname = usePathname();
  const isDashboard = pathname?.startsWith("/dashboard") ?? false;
  useScrollDepth(pathname, !isDashboard);
  useEffect(() => { if (!isDashboard) rememberLandingSource(); }, [isDashboard]);
  // The private owner dashboard loads no ad or analytics tags (its URLs hold note names and searches).
  if (isDashboard) return null;
  return <>
    {googleTagIds.length > 0 && <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${googleTagIds[0]}`} strategy="afterInteractive" />
      <Script id="google-ads-init" strategy="afterInteractive">{`
        window.dataLayer = window.dataLayer || [];
        window.gtag = window.gtag || function(){window.dataLayer.push(arguments);};
        window.gtag('js', new Date());
        ${googleTagIds.map((id) => `window.gtag('config', ${JSON.stringify(id)}${id === ADS_TAG_ID && ADS_ENHANCED_CONVERSIONS ? ", { allow_enhanced_conversions: true }" : ""});`).join("\n        ")}
      `}</Script>
    </>}
    {/* Meta Pixel base code (Events Manager). One copy, here only; it loads on the live host only (LIVE_HOST). */}
    {metaPixelId && <Script id="meta-pixel" strategy="afterInteractive">{`
      if (new RegExp(${JSON.stringify(LIVE_HOST.source)}).test(location.hostname)) {
      !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
      n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
      n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
      t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
      document,'script','https://connect.facebook.net/en_US/fbevents.js');
      fbq('init', ${JSON.stringify(metaPixelId)});
      fbq('track', 'PageView');
      }
    `}</Script>}
    {metaPixelId && <noscript>
      {/* eslint-disable-next-line @next/next/no-img-element -- Meta's no-JavaScript PageView fallback */}
      <img height="1" width="1" style={{ display: "none" }} alt=""
        src={`https://www.facebook.com/tr?id=${metaPixelId}&ev=PageView&noscript=1`} />
    </noscript>}
  </>;
}
