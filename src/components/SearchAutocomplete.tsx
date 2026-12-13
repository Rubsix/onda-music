"use client";

import { Search, X as XIcon } from "lucide-react";
import { useRef, type ChangeEvent, type FormEvent, type KeyboardEvent } from "react";
import AudioSearchButton from "@/components/AudioSearchButton";
import { isAndroid } from "@/lib/native";

/**
 * Barra de búsqueda estilo Spotify («¿Qué quieres escuchar?»). Mientras se
 * ESCRIBE, SearchView muestra solo sugerencias; los resultados completos
 * aparecen al CONFIRMAR con Enter o la lupa del teclado (onSubmit).
 */
export default function SearchAutocomplete({
  query,
  onQueryChange,
  onSubmit,
  onFocus,
}: {
  query: string;
  /** Texto en vivo mientras se escribe (muestra sugerencias). */
  onQueryChange: (query: string) => void;
  /** Confirmación de la búsqueda (Enter / lupa): muestra resultados. */
  onSubmit?: (query: string) => void;
  /** Tocar la caja activa el modo búsqueda (pantalla de Recientes). */
  onFocus?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onQueryChange(event.target.value);
  };

  const submit = () => {
    const q = query.trim();
    if (!q) return;
    onSubmit?.(q);
    inputRef.current?.blur();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  };

  const handleAudioRecognition = (recognizedQuery: string) => {
    onQueryChange(recognizedQuery);
    onSubmit?.(recognizedQuery);
  };

  return (
    <div className="flex w-full max-w-full items-center gap-2 md:max-w-md">
      <form onSubmit={handleSubmit} className="relative min-w-0 flex-1" role="search">
        {/* Barra blanca prominente, como la búsqueda de Spotify móvil. */}
        <div className="flex h-12 min-w-0 items-center gap-3 rounded-lg bg-white px-4 text-black shadow-[0_4px_18px_rgba(0,0,0,0.35)] focus-within:ring-2 focus-within:ring-green md:h-11 md:rounded-full">
          <Search className="h-5 w-5 shrink-0 text-black/70" aria-hidden="true" />
          <input
            ref={inputRef}
            // En Android no se abre el teclado de golpe: primero se explora.
            autoFocus={!isAndroid()}
            value={query}
            onChange={handleChange}
            onFocus={onFocus}
            onKeyDown={handleKeyDown}
            enterKeyHint="search"
            placeholder="¿Qué quieres escuchar?"
            aria-label="Buscar canciones, artistas y álbumes"
            role="searchbox"
            className="w-full bg-transparent text-[15px] font-semibold text-black outline-none placeholder:font-semibold placeholder:text-black/60 md:text-sm"
          />
          {query.length > 0 && (
            <button
              type="button"
              aria-label="Borrar búsqueda"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onQueryChange("");
                inputRef.current?.focus();
              }}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-black/60 transition-colors hover:bg-black/10 hover:text-black"
            >
              <XIcon className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>
      <AudioSearchButton onRecognized={handleAudioRecognition} />
    </div>
  );
}
