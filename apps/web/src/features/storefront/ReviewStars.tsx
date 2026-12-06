import { Star } from 'lucide-react';

const reviewScores = [1, 2, 3, 4, 5] as const;

export function ReviewStars({ rating }: { rating: number }) {
  return (
    <span className="review-stars" aria-hidden="true">
      {reviewScores.map((score) => (
        <span key={score}>
          <Star size={20} />
          <span
            className="review-stars-fill"
            style={{
              width: `${Math.min(1, Math.max(0, rating - score + 1)) * 100}%`,
            }}
          >
            <Star
              size={20}
              fill="var(--primary)"
              stroke="var(--primary-strong)"
            />
          </span>
        </span>
      ))}
    </span>
  );
}
