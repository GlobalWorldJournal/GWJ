import { useEffect, useRef, useState } from 'react';
import type { Article } from '@gwj/shared-types';
import { makeReel, reelEncoder, REEL_MS } from './reelVideo';

interface Props {
  article: Article;
  token: string;
}

type ExportState =
  | { status: 'idle' }
  | { status: 'working'; progress: number | null }
  | { status: 'error'; message: string }
  | { status: 'ready'; url: string };

export function ReelExport({ article, token }: Props) {
  const [state, setState] = useState<ExportState>({ status: 'idle' });
  const [supported] = useState(() => Boolean(reelEncoder()));
  const job = useRef<AbortController | null>(null);
  const preview = useRef<string | null>(null);
  useEffect(
    () => () => {
      job.current?.abort();
      if (preview.current) URL.revokeObjectURL(preview.current);
    },
    [],
  );

  if (!supported) {
    return (
      <p role="status" className="text-[0.85rem] text-ink-soft">
        This browser cannot record H.264 MP4. Try a browser with MP4 recording or download the
        carousel slides.
      </p>
    );
  }

  async function prepare() {
    if (job.current) return;
    const controller = new AbortController();
    job.current = controller;
    setState({ status: 'working', progress: null });
    try {
      const video = await makeReel(token, article, controller.signal, (progress) => {
        if (!controller.signal.aborted) setState({ status: 'working', progress });
      });
      if (controller.signal.aborted) return;
      preview.current = URL.createObjectURL(video);
      setState({ status: 'ready', url: preview.current });
    } catch (error) {
      if (!controller.signal.aborted) {
        setState({
          status: 'error',
          message: error instanceof Error ? error.message : 'Could not prepare the Reel.',
        });
      }
    } finally {
      if (job.current === controller) job.current = null;
    }
  }

  function cancel() {
    job.current?.abort();
    job.current = null;
    setState({ status: 'idle' });
  }

  const action = 'label bg-ink px-3 py-2 text-[0.6875rem] text-paper hover:bg-accent';
  return (
    <div className="flex w-full flex-col items-start gap-3">
      <p className="text-[0.85rem] text-ink-soft">
        Silent MP4 · 1080 × 1920 · {REEL_MS / 1000} seconds. The video stays on this device.
      </p>
      {state.status === 'ready' ? (
        <>
          <video
            controls
            muted
            playsInline
            aria-label={`Silent Reel preview for ${article.title}`}
            src={state.url}
            width={1080}
            height={1920}
            className="h-auto w-full max-w-xs bg-ink"
          />
          <a href={state.url} download={`gwj-${article.slug}-reel.mp4`} className={action}>
            Download MP4
          </a>
        </>
      ) : state.status === 'working' ? (
        <>
          <p role="status" className="text-[0.85rem] text-ink-soft">
            {state.progress === null ? 'Preparing slides…' : 'Recording… Keep this tab visible.'}
          </p>
          <progress
            aria-label="Reel export"
            max={100}
            value={state.progress ?? undefined}
            className="h-2 w-full max-w-xs accent-accent"
          />
          <button type="button" onClick={cancel} className="text-sm underline">
            Cancel export
          </button>
        </>
      ) : (
        <>
          {state.status === 'error' ? (
            <p role="alert" className="text-sm text-accent">
              {state.message}
            </p>
          ) : null}
          <button type="button" onClick={() => void prepare()} className={action}>
            {state.status === 'error' ? 'Try again' : 'Prepare Reel'}
          </button>
        </>
      )}
    </div>
  );
}
