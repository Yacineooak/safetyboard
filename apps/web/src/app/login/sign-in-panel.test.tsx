import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { signInError, SIGN_IN_ERRORS } from '@/lib/auth/constants';

import { SignInPanel } from './sign-in-panel';

describe('SignInPanel', () => {
  it('starts the sign-in flow at the BFF, carrying the return path', () => {
    render(<SignInPanel error={undefined} returnTo="/incidents?status=reported" />);
    expect(
      screen.getByRole('link', { name: 'Sign in with your organization account' }),
    ).toHaveAttribute('href', '/api/auth/login?returnTo=%2Fincidents%3Fstatus%3Dreported');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('explains a failed sign-in as an alert', () => {
    render(<SignInPanel error="failed" returnTo="/" />);
    expect(screen.getByRole('alert')).toHaveTextContent(SIGN_IN_ERRORS.failed);
  });

  it('reports an ended session politely, not as an error', () => {
    render(<SignInPanel error="session_ended" returnTo="/" />);
    expect(screen.getByRole('status')).toHaveTextContent(SIGN_IN_ERRORS.session_ended);
  });
});

describe('signInError', () => {
  it('accepts only the known reasons', () => {
    expect(signInError('expired')).toBe('expired');
    expect(signInError('toString')).toBeUndefined();
    expect(signInError('<script>')).toBeUndefined();
    expect(signInError(null)).toBeUndefined();
    expect(signInError(undefined)).toBeUndefined();
  });
});
