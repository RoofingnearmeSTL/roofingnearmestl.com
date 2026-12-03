// Card for a project published from the dashboard (site_projects). Links to its own page, /projects/<slug>.
import Link from "next/link";
import type { PublicProject } from "@/lib/proof-package/public";

export default function PublishedProjectCard({ project }: { project: PublicProject }) {
  return (
    <article data-project={project.slug} className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
      <Link href={`/projects/${project.slug}`} className="block sm:flex">
        {project.cover && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={project.cover.src} alt={project.cover.caption || project.title} loading="lazy" className="h-56 w-full object-cover sm:h-auto sm:w-72" />
        )}
        <div className="p-5">
          <h3 className="text-xl font-extrabold text-zinc-900">{project.title}</h3>
          <p className="mt-1 text-sm font-bold uppercase tracking-wide text-zinc-600">{project.service} · {project.stateLabel}</p>
          {project.summary && <p className="mt-2 text-zinc-700">{project.summary}</p>}
          <p className="mt-3 font-bold text-brand underline">See all {project.photos.length} photo{project.photos.length === 1 ? "" : "s"}</p>
        </div>
      </Link>
    </article>
  );
}
