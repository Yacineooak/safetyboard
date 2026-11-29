import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { GET as health } from '@/app/api/health/route';
import NotFound from '@/app/not-found';
import { Brand } from '@/components/app-shell/brand';

import { Alert } from './alert';
import { Avatar, initials } from './avatar';
import { Badge } from './badge';
import { Button, ButtonLink, buttonClasses } from './button';
import { Card } from './card';

describe('Button', () => {
  it('is a plain button by default, so it never submits a form by accident', () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'button');
  });

  it('styles each variant from the tokens only', () => {
    expect(buttonClasses('primary')).toContain('bg-accent');
    expect(buttonClasses('secondary', 'sm')).toContain('border-border-strong');
    expect(buttonClasses('danger')).toContain('bg-danger');
    expect(buttonClasses('ghost')).toContain('hover:bg-sunken');
  });

  it('can be a link that looks the same', () => {
    render(<ButtonLink href="/incidents/new">Report an incident</ButtonLink>);
    expect(screen.getByRole('link', { name: 'Report an incident' })).toHaveAttribute(
      'href',
      '/incidents/new',
    );
  });
});

describe('Alert', () => {
  it('announces dangers at once and everything else politely', () => {
    render(
      <>
        <Alert tone="danger" title="Could not save" />
        <Alert tone="success" title="Saved">
          The incident is updated.
        </Alert>
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
    expect(screen.getByRole('status')).toHaveTextContent('SavedThe incident is updated.');
  });
});

describe('Card', () => {
  it('is a region headed by its title', () => {
    render(
      <Card title="Open actions" description="Due this week" aria-label="Open actions">
        <p>3 actions</p>
      </Card>,
    );
    expect(screen.getByRole('region', { name: 'Open actions' })).toHaveTextContent('3 actions');
    expect(screen.getByRole('heading', { level: 2, name: 'Open actions' })).toBeInTheDocument();
    expect(screen.getByText('Due this week')).toBeInTheDocument();
  });

  it('can be untitled', () => {
    const { container } = render(<Card>Body</Card>);
    expect(container.querySelector('h2')).toBeNull();
  });
});

describe('Avatar', () => {
  it('shows up to two initials, hidden from assistive technology', () => {
    expect(initials('Amara Okafor')).toBe('AO');
    expect(initials('Jean-Luc Picard Dupont')).toBe('JD');
    expect(initials('amara')).toBe('A');
    expect(initials('viewer@birch.example')).toBe('VE');
    expect(initials('  ')).toBe('?');
    const { container } = render(<Avatar name="Amara Okafor" />);
    expect(container.firstChild).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('Badge', () => {
  it('carries its meaning in text', () => {
    render(<Badge tone="danger">Critical</Badge>);
    expect(screen.getByText('Critical')).toHaveClass('text-danger');
  });
});

describe('NotFound', () => {
  it('has one heading and a way back', () => {
    render(<NotFound />);
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the dashboard' })).toHaveAttribute('href', '/');
  });
});

describe('Brand', () => {
  it('links home under the product name, with a decorative mark', () => {
    const { container } = render(<Brand />);
    expect(screen.getByRole('link', { name: 'SafetyBoard' })).toHaveAttribute('href', '/');
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('GET /api/health', () => {
  it('answers without a session or any upstream, never cached', async () => {
    const response = health();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});
