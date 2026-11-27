import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { renderInEnglish } from '../../test/render';
import { ShopDirectoryHero } from './ShopDirectoryHero';

it('shows a standalone directory introduction without a search field', () => {
  renderInEnglish(<ShopDirectoryHero />);

  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
    'Find restaurants in your community',
  );
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
});
