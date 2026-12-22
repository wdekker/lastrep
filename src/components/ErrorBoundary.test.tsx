// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

function Boom(): never {
  throw new Error('Synthetic render failure');
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('renders recovery UI with Reload App and Copy Diagnostic Log on error', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByText('Synthetic render failure')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Reload App/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Copy Diagnostic Log/i }),
    ).toBeInTheDocument();
  });
});
