import type { ReactNode } from 'react';
import { Outlet } from 'react-router-dom';
import { ArticleSkeleton } from './Skeletons';
import { SiteRail } from './SiteRail';

interface PageWithRailProps {
  children: ReactNode;
  /** Leaves this story out of the rail's Most Popular ranking. */
  exclude?: string;
  /** A band under both columns, full width (e.g. "More in {category}"). */
  bottom?: ReactNode;
  /** Keep the same reading column and its controls mounted in focus mode. */
  focused?: boolean;
}

/** The reader layout: the page in the main column, the shared rail on its right. */
export function PageWithRail({ children, exclude, bottom, focused = false }: PageWithRailProps) {
  return (
    <div
      className={
        focused
          ? 'mx-auto max-w-[680px] wrap-anywhere'
          : 'mx-auto max-w-3xl wrap-anywhere lg:max-w-none'
      }
    >
      {/* Leave 300px for the rectangle after the rail's inset and divider.
          Keep the bottom band outside the grid so it spans both columns. */}
      <div
        className={
          focused
            ? undefined
            : 'grid grid-cols-1 gap-y-8 lg:grid-cols-[minmax(0,1fr)_calc(301px+1rem)] lg:gap-x-4'
        }
      >
        <div className="min-w-0">{children}</div>
        {focused ? null : <SiteRail exclude={exclude} />}
      </div>
      {focused ? null : bottom}
    </div>
  );
}

/**
 * Layout route for the pages that share the rail. The rail belongs to the layout,
 * not to each page, so it stays put while a page's content loads or changes.
 */
export function RailLayout() {
  return (
    <PageWithRail>
      <Outlet />
    </PageWithRail>
  );
}

/** A story loading: its skeleton already sits beside the real rail. */
export function ArticleLoading() {
  return (
    <PageWithRail>
      <ArticleSkeleton />
    </PageWithRail>
  );
}
