import { fileGlyph } from '../fileIcons.js'

/** A file's type, drawn at 16px — see fileIcons.ts for which file gets what. */
export function FileIcon({ path }: { path: string }) {
  const g = fileGlyph(path)
  if (g.kind === 'badge') {
    return (
      <svg className="file-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" rx="2.5" fill={g.bg} />
        <text
          x="8"
          y="10.6"
          textAnchor="middle"
          fill={g.fg}
          fontSize={g.label.length > 1 ? 6.6 : 8}
          fontWeight="700"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
          letterSpacing="-0.2"
        >
          {g.label}
        </text>
      </svg>
    )
  }
  const stroke = {
    fill: 'none',
    stroke: g.color,
    strokeWidth: 1.4,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  }
  return (
    <svg className="file-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {g.kind === 'react' && (
        <>
          <ellipse cx="8" cy="8" rx="6.4" ry="2.5" {...stroke} strokeWidth={1.1} />
          <ellipse
            cx="8"
            cy="8"
            rx="6.4"
            ry="2.5"
            {...stroke}
            strokeWidth={1.1}
            transform="rotate(60 8 8)"
          />
          <ellipse
            cx="8"
            cy="8"
            rx="6.4"
            ry="2.5"
            {...stroke}
            strokeWidth={1.1}
            transform="rotate(-60 8 8)"
          />
          <circle cx="8" cy="8" r="1.3" fill={g.color} />
        </>
      )}
      {g.kind === 'braces' && (
        <path
          d="M6 2.5c-1.4 0-2 .6-2 1.9v1.9c0 .9-.5 1.5-1.4 1.7.9.2 1.4.8 1.4 1.7v1.9c0 1.3.6 1.9 2 1.9M10 2.5c1.4 0 2 .6 2 1.9v1.9c0 .9.5 1.5 1.4 1.7-.9.2-1.4.8-1.4 1.7v1.9c0 1.3-.6 1.9-2 1.9"
          {...stroke}
        />
      )}
      {g.kind === 'markdown' && (
        <>
          <rect x="1.2" y="3.5" width="13.6" height="9" rx="1.8" {...stroke} strokeWidth={1.2} />
          <path
            d="M3.8 10.3V5.8l1.8 2.1 1.8-2.1v4.5M11 5.8v4.3M9.4 8.7l1.6 1.6 1.6-1.6"
            {...stroke}
            strokeWidth={1.2}
          />
        </>
      )}
      {g.kind === 'hash' && (
        <path d="M6.3 2.5L5 13.5M11 2.5l-1.3 11M2.8 6h10.8M2.4 10h10.8" {...stroke} />
      )}
      {g.kind === 'tag' && <path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" {...stroke} />}
      {g.kind === 'terminal' && (
        <>
          <rect x="1.5" y="2.5" width="13" height="11" rx="2" {...stroke} strokeWidth={1.2} />
          <path d="M4.3 6.2L6.6 8l-2.3 1.8M8.2 10.4h3.4" {...stroke} strokeWidth={1.2} />
        </>
      )}
      {g.kind === 'image' && (
        <>
          <rect x="1.5" y="2.5" width="13" height="11" rx="2" {...stroke} strokeWidth={1.2} />
          <path d="M2.5 12l3.6-3.8 2.6 2.6 1.8-1.8 3 3" {...stroke} strokeWidth={1.2} />
          <circle cx="10.8" cy="5.9" r="1.1" fill={g.color} />
        </>
      )}
      {g.kind === 'gear' && (
        <>
          <circle cx="8" cy="8" r="2" {...stroke} strokeWidth={1.3} />
          <path
            d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6L5 5M11 11l1.4 1.4M3.6 12.4L5 11M11 5l1.4-1.4"
            {...stroke}
            strokeWidth={1.5}
          />
        </>
      )}
      {g.kind === 'doc' && (
        <path d="M4 1.8h5.2L12.5 5v9.2H4zM9.2 1.8V5h3.3" {...stroke} strokeWidth={1.2} />
      )}
    </svg>
  )
}
