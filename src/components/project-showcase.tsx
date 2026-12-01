// One real job, full width, every approved photo in order (Mike, Nov 15 and Nov 30 2026). Used on the homepage for the
// featured jobs and for each real job on /our-work. The layout is the sample report's last page: see job-gallery.tsx.
import EstimateLink from "@/components/estimate-link";
import JobGallery from "@/components/job-gallery";
import { JOB_GALLERIES, type GalleryKey } from "@/lib/job-galleries";
import { type Project } from "@/lib/projects";

export default function ProjectShowcase({ project }: { project: Project }) {
  if (!(project.slug in JOB_GALLERIES)) throw new Error(`Add ${project.slug} to job-galleries.ts`);
  return (
    <article data-project={project.slug} data-showcase className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-6">
      <h3 className="mb-3 text-xl font-extrabold text-zinc-900">{JOB_GALLERIES[project.slug as GalleryKey].title}</h3>
      <JobGallery job={project.slug as GalleryKey} action={<EstimateLink className="inline-block rounded-full bg-brand px-4 py-2.5 text-sm font-bold text-white hover:bg-brand-ink">Request a free inspection</EstimateLink>} />
      <p className="mt-5 text-zinc-600"><span className="font-bold">The problem:</span> {project.problem}</p>
      <p className="mt-1 text-zinc-600"><span className="font-bold">What we did:</span> {project.solution}</p>
      <p className="mt-2 text-sm text-zinc-600">Tap any photo to see it full size.</p>
    </article>
  );
}
