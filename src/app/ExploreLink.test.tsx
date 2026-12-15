import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} data-prefetch={String(prefetch)} {...props}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));

import { ExploreLink } from './ExploreLink';

const fetchMock = vi.fn<typeof fetch>();

describe('ExploreLink', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('renders link to /explore with label, arrow, and className', () => {
    render(<ExploreLink className="explore-cta" />);

    const link = screen.getByRole('link', { name: /open 3d explorer/i });
    expect(link).toHaveAttribute('href', '/explore');
    expect(link).toHaveAttribute('data-prefetch', 'false');
    expect(link).toHaveClass('explore-cta');
    expect(link).toHaveTextContent('→');
  });

  it('does not trigger warmup when NEXT_PUBLIC_EXPLORE_WARMUP is unset or false', () => {
    vi.useFakeTimers();
    render(<ExploreLink />);

    const link = screen.getByRole('link', { name: /open 3d explorer/i });
    fireEvent.mouseEnter(link);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.focus(link);
    fireEvent.pointerDown(link);

    expect(fetchMock).not.toHaveBeenCalled();

    cleanup();
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'false');
    render(<ExploreLink />);

    const linkWithFalseFlag = screen.getByRole('link', { name: /open 3d explorer/i });
    fireEvent.pointerDown(linkWithFalseFlag);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never triggers warmup on mount without user interaction', () => {
    vi.useFakeTimers();
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    render(<ExploreLink />);

    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not trigger warmup when hover is cancelled before 250ms', () => {
    vi.useFakeTimers();
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    render(<ExploreLink />);

    const link = screen.getByRole('link', { name: /open 3d explorer/i });
    fireEvent.mouseEnter(link);
    act(() => {
      vi.advanceTimersByTime(249);
    });
    fireEvent.mouseLeave(link);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.pointerEnter(link);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.pointerLeave(link);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('triggers POST /api/explore-warmup with keepalive when hover is maintained for 250ms', () => {
    vi.useFakeTimers();
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    render(<ExploreLink />);

    const link = screen.getByRole('link', { name: /open 3d explorer/i });
    fireEvent.mouseEnter(link);
    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(fetchMock).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/explore-warmup',
      expect.objectContaining({
        method: 'POST',
        keepalive: true,
      }),
    );
  });

  it('triggers warmup immediately on keyboard focus', () => {
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    render(<ExploreLink />);

    const link = screen.getByRole('link', { name: /open 3d explorer/i });
    fireEvent.focus(link);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/explore-warmup',
      expect.objectContaining({
        method: 'POST',
        keepalive: true,
      }),
    );
  });

  it('triggers warmup immediately on pointerdown/touch', () => {
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    render(<ExploreLink />);

    const link = screen.getByRole('link', { name: /open 3d explorer/i });
    fireEvent.pointerDown(link);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/explore-warmup',
      expect.objectContaining({
        method: 'POST',
        keepalive: true,
      }),
    );
  });

  it('limits warmup strictly to a single request across duplicate intent events', () => {
    vi.useFakeTimers();
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    render(<ExploreLink />);

    const link = screen.getByRole('link', { name: /open 3d explorer/i });
    fireEvent.mouseEnter(link);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    fireEvent.focus(link);
    fireEvent.pointerDown(link);
    fireEvent.mouseLeave(link);
    fireEvent.mouseEnter(link);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('silently ignores network failures and timeouts without breaking navigation', async () => {
    vi.useFakeTimers();
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_WARMUP', 'true');
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    render(<ExploreLink />);
    const link = screen.getByRole('link', { name: /open 3d explorer/i });

    expect(() => {
      fireEvent.pointerDown(link);
      fireEvent.click(link);
    }).not.toThrow();

    await act(async () => {
      await Promise.resolve();
    });

    expect(link).toHaveAttribute('href', '/explore');

    cleanup();
    fetchMock.mockReset();
    fetchMock.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );

    render(<ExploreLink />);
    const secondLink = screen.getByRole('link', { name: /open 3d explorer/i });
    fireEvent.focus(secondLink);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(secondLink).toHaveAttribute('href', '/explore');
  });
});
