/** The fixed primary destinations, shared by the header navigation and the mobile bottom bar. */
export const PRIMARY_NAVIGATION = [
  { label: 'Home', href: '/', icon: 'home' },
  { label: 'Excerpts', href: '/excerpts', icon: 'quote' },
  { label: 'Authors', href: '/authors', icon: 'people' },
  { label: 'Books', href: '/books', icon: 'book' },
  { label: 'Topics', href: '/topics', icon: 'tags' },
] as const;

/** A section stays current on its detail pages. */
export const isCurrentSection = (href: string, path: string): boolean => href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
