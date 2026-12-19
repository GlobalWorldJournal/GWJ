import { useEffect, useRef, useState } from 'react';
import { LANGUAGE_LOCALES, type Language } from '@gwj/shared-types';

// A single long utterance can stall on mobile. Short clauses also give pause
// and resume a reliable boundary on devices where pause() acts like cancel().
const MAX_CHARS = 180;
const VOICE_TIMEOUT = 4_000;
export function speechChunks(text: string) {
  const chunks: string[] = [];
  for (const line of text.split(/\n+|(?<=[.!?…])\s+/u)) {
    let chunk = '';
    for (const word of line.trim().split(/\s+/u)) {
      if (chunk && chunk.length + word.length + 1 > MAX_CHARS) {
        chunks.push(chunk);
        chunk = '';
      }
      chunk = chunk ? `${chunk} ${word}` : word;
    }
    if (chunk) chunks.push(chunk);
  }
  return chunks;
}

type State = 'idle' | 'waiting' | 'playing' | 'paused' | 'failed';

function narration(lang: Language, chunks: string[], update: (state: State) => void) {
  const synth = window.speechSynthesis;
  const locale = LANGUAGE_LOCALES[lang].replace('_', '-');
  let position = 0;
  let voice: SpeechSynthesisVoice | undefined;
  let active: SpeechSynthesisUtterance | undefined;
  let timeout: number | undefined;

  function stopWaiting() {
    window.clearTimeout(timeout);
    synth.removeEventListener('voiceschanged', selectVoice);
  }
  function cancel() {
    stopWaiting();
    if (active) {
      active.onend = null;
      active.onerror = null;
      active = undefined;
      synth.cancel();
    }
  }

  function play() {
    const text = chunks[position];
    if (!text || !voice) {
      update('idle');
      return;
    }
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onend = () => {
        if (active !== utterance) return;
        active = undefined;
        position++;
        play();
      };
      utterance.onerror = () => {
        if (active !== utterance) return;
        active = undefined;
        update('failed');
      };
      active = utterance;
      update('playing');
      synth.speak(utterance);
    } catch {
      active = undefined;
      update('failed');
    }
  }

  function selectVoice() {
    // Some default system voices send speech to a cloud service. Only speak
    // with an explicitly local voice in the language of this article.
    const voices = synth.getVoices().filter((item) => item.localService);
    voice =
      voices.find((item) => item.lang === locale) ??
      voices.find((item) => item.lang.toLowerCase().split(/[-_]/)[0] === lang);
    if (voice) {
      stopWaiting();
      play();
    }
  }

  function start() {
    update('waiting');
    synth.addEventListener('voiceschanged', selectVoice);
    timeout = window.setTimeout(() => {
      stopWaiting();
      update('failed');
    }, VOICE_TIMEOUT);
    selectVoice();
  }

  return { start, play, cancel };
}

export function useNarration(lang: Language, text: () => string) {
  const [state, setState] = useState<State>('idle');
  const player = useRef<ReturnType<typeof narration> | null>(null);

  useEffect(() => {
    function stop() {
      player.current?.cancel();
      setState('idle');
    }
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      player.current?.cancel();
    };
  }, []);

  function toggle() {
    if (state === 'playing') {
      player.current?.cancel();
      setState('paused');
    } else if (state === 'paused') {
      player.current?.play();
    } else {
      try {
        player.current = narration(lang, speechChunks(text()), setState);
        player.current.start();
      } catch {
        // The Web Speech API can be disabled by a browser or privacy policy.
        player.current?.cancel();
        setState('failed');
      }
    }
  }

  function stop() {
    player.current?.cancel();
    setState('idle');
  }

  return { state, toggle, stop };
}
