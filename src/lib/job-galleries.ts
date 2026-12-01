// The two approved job galleries, in order. The roof job follows the last page of the sample report photo for photo.
const roof = "/projects/missouri-roof-replacement";
const metro = "/projects/st-louis-metro-siding-gutters-fascia";

export const EXTERIOR_HEADING = "Exterior project: siding, gutters, fascia, and window wraps";
export const EXTERIOR_NOTE = "See how this home looked before and after our exterior work.";

export type GalleryPhoto = { src: string; width: number; height: number; label: "Before" | "During" | "Finished"; caption: string; alt: string };
export type GalleryKey = "missouri-roof-replacement" | "st-louis-metro-siding-gutters-fascia";

export const JOB_GALLERIES: Record<GalleryKey, { title: string; note: string; photos: GalleryPhoto[] }> = {
  "missouri-roof-replacement": {
    title: "Missouri roof replacement",
    note: "These photos show a real roof replacement we completed. Our sample report includes these same photos on its last page.",
    photos: [
      { src: `${roof}/before-1.jpg`, width: 1600, height: 1200, label: "Before", caption: "Home as the job started", alt: "Two-story brick home with the old roof still on" },
      { src: `${roof}/during-1.jpg`, width: 1600, height: 1200, label: "During", caption: "Old roof off, decking exposed", alt: "Lower roof torn off down to the wood decking" },
      { src: `${roof}/during-3.jpg`, width: 1200, height: 900, label: "During", caption: "Shingles off, felt and ridge opening", alt: "Upper roof with shingles off, felt showing and the ridge opening uncovered" },
      { src: `${roof}/during-4.jpg`, width: 900, height: 1200, label: "During", caption: "Valley membrane down, old flashing removed", alt: "Roof valley beside siding with membrane down and old flashing removed" },
      { src: `${roof}/during-2.jpg`, width: 1600, height: 1200, label: "During", caption: "Underlayment down, shingles loaded", alt: "Underlayment down and shingle bundles loaded along the ridge" },
      { src: `${roof}/after-2.jpg`, width: 1600, height: 1200, label: "Finished", caption: "Lower roof finished", alt: "Lower roof by the driveway finished with new shingles" },
      { src: `${roof}/after-3.jpg`, width: 1600, height: 1200, label: "Finished", caption: "Ridge cap and ridge vent", alt: "Finished ridge with cap shingles over the ridge vent" },
      { src: `${roof}/after-1.jpg`, width: 1600, height: 1200, label: "Finished", caption: "Finished roof", alt: "Finished roof seen from the top" },
    ],
  },
  "st-louis-metro-siding-gutters-fascia": {
    title: EXTERIOR_HEADING,
    note: EXTERIOR_NOTE,
    photos: [
      { src: `${metro}/before-1.jpg`, width: 1536, height: 1152, label: "Before", caption: "Original beige siding, front and side", alt: "Side of a two-story home with beige vinyl siding" },
      { src: `${metro}/before-2.jpg`, width: 1536, height: 1152, label: "Before", caption: "Original beige siding, rear view", alt: "Back of the home with beige vinyl siding" },
      { src: `${metro}/after-1.jpg`, width: 1152, height: 1536, label: "Finished", caption: "Finished dark gray siding, side view", alt: "Side of the home with dark gray siding and black gutters and downspouts" },
      { src: `${metro}/after-2.jpg`, width: 1536, height: 1152, label: "Finished", caption: "Finished siding, gutters, and downspouts", alt: "Back corner with dark gray siding and black gutters and downspouts" },
      { src: `${metro}/after-front.jpg`, width: 1170, height: 1565, label: "Finished", caption: "Finished board and batten siding, front", alt: "Front of the home with board and batten siding and black gutters" },
    ],
  },
};
