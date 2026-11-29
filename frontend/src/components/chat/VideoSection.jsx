/**
 * VideoSection — renders "Recommended tutorials" under an AI answer.
 *
 * Props:
 *   videos  — array of video objects (may be empty)
 *   loading — boolean; true while the backend is fetching from YouTube
 *
 * Behaviour:
 *   - loading  → show 3 skeleton cards
 *   - !loading && videos.length === 0 → render nothing
 *   - !loading && videos.length > 0   → heading + horizontal scroll row
 */

import { VideoCard } from './VideoCard'

export function VideoSection({ videos = [], loading = false }) {
  // Nothing to show and not loading — keep the DOM clean
  if (!loading && videos.length === 0) return null

  return (
    <div className="mt-4 pt-3 border-t border-border/60">
      {/* Section heading */}
      <p className="text-xs font-medium text-text-tertiary uppercase tracking-wide mb-2.5">
        Recommended tutorials
      </p>

      {/* Horizontal scroll row — 3 cards, scrollable on mobile */}
      <div className="flex gap-3 overflow-x-auto pb-2 -mb-2 scrollbar-thin scrollbar-thumb-border scrollbar-track-transparent">
        {loading ? (
          // Show 3 skeleton placeholders while YouTube results are in-flight
          <>
            <VideoCard.Skeleton />
            <VideoCard.Skeleton />
            <VideoCard.Skeleton />
          </>
        ) : (
          videos.map(video => (
            <VideoCard key={video.id} video={video} />
          ))
        )}
      </div>
    </div>
  )
}
