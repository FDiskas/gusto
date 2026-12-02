import type { ReactNode } from 'react';

/**
 * The one place that decides how wide page content is and how far it sits from the screen edge.
 * Every page, header and overlay puts its content in this container, so the landing page,
 * the app and the recipe view always line up. Never hardcode a content `max-w-*` elsewhere.
 */
export function PageContainer({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`w-full max-w-312 mx-auto px-5 md:px-8 lg:px-12 ${className}`}>{children}</div>;
}
