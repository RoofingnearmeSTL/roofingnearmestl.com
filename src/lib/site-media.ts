// Sample roof report and Meet Mike clip. Plain values, so server pages and the form file can both import them.
// The report is fictional and roofing-only: labelled as an example wherever it shows.
export const SAMPLE_REPORT = "/documents/roofingnearmestl-sample-roof-report.pdf";
/** Small picture of the report's last page (8.5 x 11). */
export const SAMPLE_REPORT_PREVIEW = { src: "/documents/sample-roof-report-last-page-v14.webp", width: 640, height: 828 };
/** Beside the video, exactly as Mike wrote it (Nov 30 2026). */
export const MEET_MIKE_TEXT = "I\u2019m Mike with RoofingnearmeSTL. I\u2019ll start by listening to what\u2019s going on with your home. After the inspection, I\u2019ll walk you through a report with photos, explain your options, and give you straightforward answers to your questions, great communication, no waiting, no runarounds.";
/** The report's label wherever an Illinois visitor sees it (Mike, Nov 30 2026). */
export const IL_REPORT_LABEL = "Example from roofing work in Missouri";
/** The full Meet Mike Short from our YouTube channel (Mike, Dec 2 2026). Uncropped 9:16 with captions in the picture.
 * The poster is a local copy of the Short's own cover, so nothing loads from YouTube until someone taps play. */
export const MEET_MIKE = { youtubeId: "gFoph4Q7k_Q", poster: "/video/meet-mike-short-poster.webp", width: 1080, height: 1920, title: "Meet Mike from RoofingnearmeSTL" };
/** Round photo of Mike on /free-inspection, in the homepage intro and beside the other lead forms: his own photo, sent Dec 30 2026. Keep his zoom. */
export const MIKE_PHOTO = { src: "/video/mike-owner.webp", width: 384, height: 384 };
/** Quoted beside the photo: Mike's own words, one unbroken piece of what he wrote (Dec 30 2026). Don't reword it. */
export const MIKE_STATEMENT = "We do not hide anything. We share all the information and give it to the homeowner so they can make the best decision based on our free photo report from our inspection.";
/** Second line, beside the homepage form, so the intro and the form don't repeat each other. Also his words (Dec 30 2026). */
export const MIKE_FORM_LINE = "We share everything we have to offer, even if it's just an honest answer.";

const roof = "/projects/missouri-roof-replacement";
export type TeachingPhoto = { src: string; width: number; height: number; label: string; alt: string; caption: string };
/** Real job photos that explain one page's service. */
export const PAGE_PHOTOS: Record<string, TeachingPhoto[]> = {
  "roof-replacement": [
    { src: `${roof}/during-1.jpg`, width: 1600, height: 1200, label: "During", alt: "Old shingles torn off down to the wood decking", caption: "Bare decking lets us check the wood." },
    { src: `${roof}/during-2.jpg`, width: 1600, height: 1200, label: "During", alt: "Underlayment down and shingle bundles loaded along the ridge", caption: "Underlayment goes on before shingles." },
    { src: `${roof}/after-3.jpg`, width: 1600, height: 1200, label: "Finished", alt: "Finished ridge with cap shingles over the ridge vent", caption: "The ridge cap covers the peak and lets the attic vent." },
  ],
  "roof-repair": [
    { src: "/projects/missouri-roof-replacement/during-4.jpg", width: 900, height: 1200, label: "During", alt: "Roof valley beside siding with old flashing removed and membrane down", caption: "Valleys and flashing are common places to check for leaks. Here the old flashing is off and the membrane is down." },
  ],
};
