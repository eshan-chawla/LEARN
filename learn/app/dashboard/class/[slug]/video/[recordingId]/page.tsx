'use client';

import { useParams } from 'next/navigation';
import { ViewerShell } from '@/components/viewer/ViewerShell';

export default function VideoViewerPage() {
  const params = useParams();
  const recordingId = params?.recordingId as string;
  const slug = params?.slug as string;

  // Keyed so each video starts with fresh viewer state (split, panes) even if the route is reused.
  return <ViewerShell key={`video:${recordingId}`} kind="video" id={recordingId} slug={slug} />;
}
