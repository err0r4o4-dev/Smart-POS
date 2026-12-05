import { Star } from 'lucide-react';
import { useLanguage } from '../../app/language';

export function ReviewRatingInput({
  name,
  rating,
  onChange,
  disabled,
}: {
  name: string;
  rating: number;
  onChange: (rating: number) => void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <fieldset disabled={disabled}>
      <legend>{t('storefront.ratingScale')}</legend>
      <div className="shop-review-options">
        {[1, 2, 3, 4, 5].map((score) => (
          <label key={score}>
            <input
              type="radio"
              name={name}
              value={score}
              required
              checked={rating === score}
              aria-label={t('storefront.ratingOutOfFive', { rating: score })}
              onChange={() => onChange(score)}
            />
            <span className={score <= rating ? 'is-filled' : undefined}>
              <Star size={22} aria-hidden="true" />
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
