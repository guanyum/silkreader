import { Children, useLayoutEffect, useRef, type ReactNode } from 'react';

function MasonryItem({ children }: { children: ReactNode }) {
  const item = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = content.current;
    if (!element) return;
    // Measure the natural content, never the stretched grid cell. Row spans
    // retain DOM order and React identity while either column grows independently.
    const measure = () => {
      const rows = Math.max(1, Math.ceil((element.getBoundingClientRect().height + 16) / 4));
      item.current?.style.setProperty('--masonry-rows', String(rows));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <div ref={item} className="reader-masonry-item">
    <div ref={content} className="reader-masonry-content">{children}</div>
  </div>;
}

export function MasonryTimeline({ children }: { children: ReactNode }) {
  return <div className="reader-masonry" data-reader-masonry>
    {Children.toArray(children).map(child => <MasonryItem key={(child as { key?: string }).key}>{child}</MasonryItem>)}
  </div>;
}
