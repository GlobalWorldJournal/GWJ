/** Used both on the save control and on the reader's library link. */
export function BookmarkIcon({ filled = false }: { filled?: boolean }) {
  return (
    <svg
      className="size-[1.125rem]"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 3h14v18l-7-5-7 5z" />
    </svg>
  );
}
