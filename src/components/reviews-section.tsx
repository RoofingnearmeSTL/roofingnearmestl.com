import ReviewButtons from "./review-buttons";
import { publicTown, reviews } from "@/lib/reviews";
import { FACEBOOK_REVIEWS_URL, FACEBOOK_REVIEW_COUNT, GOOGLE_BUSINESS_URL, GOOGLE_REVIEW_COUNT } from "@/lib/site-pages";

export const Stars = ({ rating }: { rating: number }) => (
  <span role="img" className="text-yellow-500 tracking-wider" aria-label={`${rating} out of 5 stars`}><span aria-hidden="true">{"★".repeat(rating)}<span className="text-zinc-300">{"★".repeat(5 - rating)}</span></span></span>
);

// Long reviews are trimmed on the card (the full text stays in the page) with a link to read them on Google.
const LONG_REVIEW = 320;

// Homepage review showcase. Shows the real Google reviews listed in src/lib/reviews.ts (newest first) under the full
// counts from site-pages.ts (not every review is copied here);
// with no reviews yet, it invites the first ones.
export default function ReviewsSection() {
  const shown = reviews.slice(0, 6);
  const average = reviews.length ? (reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length).toFixed(1) : null;
  return (
    <section id="reviews" className="bg-white py-16 scroll-mt-40">
      <div className="max-w-7xl mx-auto px-6">
        <p className="text-center text-sm font-bold uppercase tracking-[0.14em] text-brand-ink">Customer Reviews</p>
        <h2 className="text-black font-extrabold text-3xl text-center mt-2">What Our Neighbors Say</h2>
        {average ? (
          <div data-review-totals className="mt-3 space-y-1 text-center text-zinc-600">
            <p><Stars rating={Math.round(Number(average))} /> <b className="text-black">{average}</b> from {GOOGLE_REVIEW_COUNT} Google reviews · <a href={GOOGLE_BUSINESS_URL} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-ink underline">See them on Google</a></p>
            <p><Stars rating={5} /> <b className="text-black">5.0</b> from {FACEBOOK_REVIEW_COUNT} Facebook reviews · <a href={FACEBOOK_REVIEWS_URL} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-ink underline">See them on Facebook</a></p>
          </div>
        ) : (
          <p className="text-center text-zinc-600 max-w-2xl mx-auto mt-3">We&apos;re a new local company and our first reviews are coming in now. Had us out to your home? We&apos;d be grateful for an honest review on Google or Facebook.</p>
        )}

        {shown.length > 0 && (
          <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-10">
            {shown.map((review) => (
              <li key={`${review.author}-${review.date}`} className="flex flex-col rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
                <Stars rating={review.rating} />
                <blockquote className={`mt-3 text-zinc-700 leading-relaxed ${review.text.length > LONG_REVIEW ? "line-clamp-6" : ""}`}>&ldquo;{review.text}&rdquo;</blockquote>
                {review.text.length > LONG_REVIEW && review.source === "google" && (
                  <a href={GOOGLE_BUSINESS_URL} target="_blank" rel="noopener noreferrer" className="mt-2 text-sm font-bold text-brand-ink underline">Read the full review on Google</a>
                )}
                <div className="mt-auto pt-4">
                  <p className="text-sm font-bold text-black">{review.author}{publicTown(review) ? <span className="font-normal text-zinc-500">, {publicTown(review)}</span> : null}</p>
                  <p className="text-xs text-zinc-500">{review.source === "google" ? "Google review" : "Facebook recommendation"} · {new Date(`${review.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" })}</p>
                </div>
              </li>
            ))}
          </ul>
        )}

        <ReviewButtons placement="homepage_reviews" className="mt-10 justify-center" />
      </div>
    </section>
  );
}
