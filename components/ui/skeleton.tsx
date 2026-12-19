interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className = '' }: SkeletonProps) {
  return <div aria-hidden="true" className={`skeleton rounded-xl ${className}`} />;
}

export function LoadingRows({ label, className = '' }: { label: string; className?: string }) {
  return (
    <div role="status" aria-label={label} className={`grid gap-3 ${className}`}>
      {[0, 1, 2].map(row => <div key={row} aria-hidden="true" className="loading-row">
        <Skeleton className="h-10 w-10 shrink-0" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-3 w-2/5" />
          <Skeleton className="h-2.5 w-3/5" />
        </div>
      </div>)}
    </div>
  );
}

export function WorkspaceLoading({ label = 'Preparing your meetings' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="meeting-action-grid">
      <div aria-hidden="true" className="meeting-start-card rounded-3xl border p-6 sm:p-8">
        <Skeleton className="mb-7 h-12 w-12" />
        <Skeleton className="h-8 w-3/5" />
        <Skeleton className="mt-4 h-3 w-4/5" />
        <Skeleton className="mt-7 h-12 w-36 rounded-full" />
      </div>
      <div aria-hidden="true" className="grid gap-3">
        {[0, 1, 2].map(row => <div key={row} className="loading-row min-h-20">
          <Skeleton className="h-11 w-11" />
          <Skeleton className="h-4 w-2/5" />
        </div>)}
      </div>
    </div>
  );
}

export function PageSkeleton({ label = 'Loading page', kind = 'page' }: { label?: string; kind?: 'page' | 'form' | 'recording' }) {
  return (
    <div role="status" aria-label={label} className={`page-shell-wide ${kind === 'form' ? 'loading-form-shell' : ''}`}>
      <div aria-hidden="true" className={kind === 'form' ? 'loading-card max-w-[26rem]' : 'max-w-3xl'}>
        <Skeleton className="h-4 w-24" />
        <Skeleton className="mt-4 h-10 w-3/4" />
        <Skeleton className="mt-4 h-3 w-5/6" />
        {kind === 'recording' && <Skeleton className="mt-7 aspect-video w-full" />}
        {kind === 'form' ? <>
          <Skeleton className="mt-8 h-11 w-full" />
          <Skeleton className="mt-4 h-11 w-full" />
        </> : <Skeleton className="mt-8 h-36 w-full" />}
      </div>
    </div>
  );
}

export function RoomStageSkeleton({ label, className = '' }: { label: string; className?: string }) {
  return (
    <div role="status" aria-label={label} className={`room-stage-loading ${className}`}>
      <div aria-hidden="true" className="room-stage-placeholder">
        <Skeleton className="mx-auto h-14 w-14 rounded-full" />
        <Skeleton className="mx-auto mt-4 h-3 w-24" />
      </div>
      <p aria-hidden="true">{label}</p>
    </div>
  );
}

export function RoomSkeleton() {
  return (
    <div className="meeting-room room-page">
      <div aria-hidden="true" className="room-heading">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="mt-3 h-8 w-56 max-w-full" />
      </div>
      <div className="room-grid">
        <Skeleton className="hidden h-36 xl:block" />
        <div className="meeting-stage room-stage">
          <RoomStageSkeleton label="Preparing meeting…" />
        </div>
        <Skeleton className="hidden h-44 xl:block" />
      </div>
    </div>
  );
}
