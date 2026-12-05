import { FlaskConical, PencilLine, Send, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/ui/primitives';
import { useLanguage } from '../../app/language';
import { ReviewStars } from './ReviewStars';
import { ReviewRatingInput } from './ReviewRatingInput';

const samples = [
  { id: 'nicha', rating: 5 },
  { id: 'than', rating: 4 },
  { id: 'pim', rating: 3 },
] as const;

const commentLimit = 1000;

function SampleReviewForm() {
  const { t } = useLanguage();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitted, setSubmitted] = useState<{
    rating: number;
    comment: string;
  }>();
  const canSubmit = rating > 0 && Boolean(comment.trim());

  return (
    <section
      className="shop-review-panel sample-review-form"
      aria-labelledby="sample-review-form-title"
    >
      <header className="shop-review-heading">
        <PencilLine size={22} aria-hidden="true" />
        <div>
          <h3 id="sample-review-form-title">
            {t('storefront.customer.sampleReviews.formTitle')}
          </h3>
          <p>{t('storefront.customer.sampleReviews.formNote')}</p>
        </div>
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmit) setSubmitted({ rating, comment: comment.trim() });
        }}
      >
        <ReviewRatingInput
          name="sample-rating"
          rating={rating}
          onChange={setRating}
        />
        <label htmlFor="sample-review-comment">
          {t('storefront.customer.sampleReviews.commentLabel')}
        </label>
        <textarea
          id="sample-review-comment"
          aria-describedby="sample-review-comment-count"
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder={t(
            'storefront.customer.sampleReviews.commentPlaceholder',
          )}
          rows={4}
          maxLength={commentLimit}
          required
        />
        <p id="sample-review-comment-count" className="sample-review-count">
          {comment.length} / {commentLimit.toLocaleString()}
        </p>
        <Button type="submit" disabled={!canSubmit}>
          <Send size={16} aria-hidden="true" />
          {t('storefront.customer.sampleReviews.submit')}
        </Button>
      </form>
      {submitted && (
        <div className="sample-review-result" role="status">
          <strong>{t('storefront.customer.sampleReviews.resultTitle')}</strong>
          <div className="store-review-sample-rating">
            <ReviewStars rating={submitted.rating} />
            <span>
              {t('storefront.ratingOutOfFive', { rating: submitted.rating })}
            </span>
          </div>
          <p>{submitted.comment}</p>
        </div>
      )}
    </section>
  );
}

export function StoreSampleReviews() {
  const { t } = useLanguage();

  return (
    <section
      className="store-review-samples"
      aria-labelledby="sample-reviews-title"
    >
      <header className="store-review-samples-heading">
        <FlaskConical size={20} aria-hidden="true" />
        <div>
          <h3 id="sample-reviews-title">
            {t('storefront.customer.sampleReviews.title')}
          </h3>
          <p>{t('storefront.customer.sampleReviews.note')}</p>
        </div>
      </header>
      <div className="sample-review-layout">
        <SampleReviewForm />
        <ul aria-label={t('storefront.customer.sampleReviews.title')}>
          {samples.map(({ id, rating }) => (
            <li key={id}>
              <div className="store-review-sample-customer">
                <span className="store-review-sample-avatar" aria-hidden="true">
                  <UserRound size={18} />
                </span>
                <strong>
                  {t(`storefront.customer.sampleReviews.${id}.name`)}
                </strong>
                <span className="store-review-sample-rating">
                  <ReviewStars rating={rating} />
                  <span>{t('storefront.ratingOutOfFive', { rating })}</span>
                </span>
              </div>
              <p>{t(`storefront.customer.sampleReviews.${id}.comment`)}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
