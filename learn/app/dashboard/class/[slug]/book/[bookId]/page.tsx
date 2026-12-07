'use client';

import { useParams } from 'next/navigation';
import { ViewerShell } from '@/components/viewer/ViewerShell';

export default function BookViewerPage() {
  const params = useParams();
  const bookId = params?.bookId as string;
  const slug = params?.slug as string;

  // Keyed so each PDF starts with fresh viewer state (split, panes) even if the route is reused.
  return <ViewerShell key={`book:${bookId}`} kind="book" id={bookId} slug={slug} />;
}
