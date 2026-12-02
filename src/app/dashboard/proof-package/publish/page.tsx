import type { Metadata } from "next";
import PublishToWebsite from "@/components/dashboard/publish-to-website";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Share a job | RoofingnearmeSTL", robots: { index: false, follow: false, nocache: true } };

export default function PublishPage() {
  return (
    <>
      <h1 className="text-3xl font-black tracking-tight">Share a finished job on the website</h1>
      <p className="mt-1 max-w-3xl text-sm text-zinc-600">Six steps: add photos, say where and what, give it a title, tick the homeowner&apos;s OK, publish. Social posts go out by themselves afterwards.</p>
      <div className="mt-6"><PublishToWebsite /></div>
    </>
  );
}
