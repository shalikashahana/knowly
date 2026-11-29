/**
 * VideoCard — a single YouTube video result card.
 *
 * Props:
 *   video: { id, title, channel, thumbnail, duration, view_count, url }
 *
 * Features:
 *   - 16:9 thumbnail with duration pill in bottom-right corner
 *   - 2-line clamped title, channel name, formatted view count
 *   - Hover lift effect (translate-y + shadow)
 *   - Full card is a link that opens the video in a new tab
 *
 * Also exports VideoCard.Skeleton for use while videos are loading.
 */

import { Skeleton } from '@/components/ui/Skeleton'

/* ── View count formatter ─────────────────────────────────────────────────── */
function formatViews(n) {
  if (!n || n < 0) return '0 views'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M views`
  if (n >= 1_000)     return `${Math.round(n / 1_000)}K views`
  return `${n} views`
}

/* ── Main card ────────────────────────────────────────────────────────────── */
export function VideoCard({ video }) {
  const { title, channel, thumbnail, duration, view_count, url } = video

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={[
        // Size: fixed width so the row scrolls sideways on mobile
        'flex flex-col min-w-[200px] max-w-[220px] shrink-0',
        // Card shell
        'rounded-xl overflow-hidden border border-border bg-bg-muted',
        // Hover lift
        'hover:-translate-y-0.5 hover:shadow-md transition-all duration-150',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
      ].join(' ')}
      title={title}
    >
      {/* ── Thumbnail with duration badge ────────────────────────────────── */}
      <div className="relative w-full" style={{ aspectRatio: '16/9' }}>
        <img
          src={thumbnail}
          alt=""
          loading="lazy"
          className="w-full h-full object-cover"
        />
        {/* Duration pill — bottom-right corner */}
        {duration && (
          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-white text-[10px] font-mono leading-none">
            {duration}
          </span>
        )}
      </div>

      {/* ── Metadata ─────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-1 p-2.5">
        {/* Title — clamped to 2 lines */}
        <p className="text-xs font-medium text-text-primary leading-snug line-clamp-2">
          {title}
        </p>

        {/* Channel + views */}
        <p className="text-[11px] text-text-tertiary truncate">{channel}</p>
        <p className="text-[11px] text-text-tertiary">{formatViews(view_count)}</p>
      </div>
    </a>
  )
}

/* ── Loading skeleton ─────────────────────────────────────────────────────── */
VideoCard.Skeleton = function VideoCardSkeleton() {
  return (
    <div className="flex flex-col min-w-[200px] max-w-[220px] shrink-0 rounded-xl overflow-hidden border border-border bg-bg-muted">
      {/* 16:9 thumbnail placeholder */}
      <div style={{ aspectRatio: '16/9' }}>
        <Skeleton className="w-full h-full rounded-none" />
      </div>
      {/* Text placeholders */}
      <div className="flex flex-col gap-2 p-2.5">
        <Skeleton.Text lines={2} />
        <Skeleton className="h-3 w-16 rounded" />
      </div>
    </div>
  )
}
