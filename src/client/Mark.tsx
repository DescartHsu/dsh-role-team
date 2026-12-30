const outlines = {
  teams: 'M3 4h7v7H3z M14 4h7v4h-7z M3 15h7v5H3z M14 12h7v8h-7z',
  library: 'M4 20V5h4v15H4Zm8-15v15m3-14 3-1 3 14-3 1z',
  remoteChat: 'M9 18H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-4l-5 3v-3M8 9h8m-8 4h5',
  search: 'M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 0 1 15 0Zm-2 5.5 5 5',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.3',
  settings: 'M4 7h6m4 0h6M4 17h10m4 0h2M14 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm4 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
}

export function Mark({ name, size = 16 }: { name: keyof typeof outlines; size?: number }) {
  return <svg className="rt-mark" aria-hidden="true" viewBox="0 0 24 24" width={size} height={size}
    fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d={outlines[name]} />
  </svg>
}

export function Brand() {
  return <svg className="rt-brand" aria-hidden="true" width="26" height="26" viewBox="0 0 28 28">
    <rect width="28" height="28" rx="8" fill="currentColor"/>
    <path d="M8 8h12l-6 12z" fill="none" stroke="white" strokeWidth="1.7"/>
    <circle cx="8" cy="8" r="3.2" fill="white" />
    <circle cx="20" cy="8" r="3.2" fill="#7af2d6" />
    <circle cx="14" cy="20" r="3.2" fill="white" />
  </svg>
}
