import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import HomePage from './page';

describe('HomePage', () => {
  it('renders the product name as the only level-one heading', () => {
    render(<HomePage />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'SafetyBoard' })).toBeInTheDocument();
  });

  it('places the content inside the main landmark', () => {
    render(<HomePage />);

    expect(screen.getByRole('main')).toHaveTextContent(/track them to closure/);
  });
});
