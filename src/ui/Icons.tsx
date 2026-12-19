/** Line icons drawn on a 20px grid with one stroke weight, so they sit evenly beside text. */
import type { ReactNode } from 'react';

const PATHS: Record<string, ReactNode> = {
  upload: <path d="M10 13V3.5m0 0L6.5 7M10 3.5 13.5 7M4 12.5v2A1.5 1.5 0 0 0 5.5 16h9a1.5 1.5 0 0 0 1.5-1.5v-2" />,
  download: <path d="M10 3.5V13m0 0-3.5-3.5M10 13l3.5-3.5M4 12.5v2A1.5 1.5 0 0 0 5.5 16h9a1.5 1.5 0 0 0 1.5-1.5v-2" />,
  signature: <path d="M3 14.5c2.2-4.6 3.8-7 5-7 1.6 0-.6 6 1 6s2-3.6 3.4-3.6c1 0 .6 2.2 1.6 2.2.8 0 1.4-.7 3-1.1M3 17h14" />,
  initials: <path d="M4 14.5 6.8 6h.9l2.8 8.5M5.1 11.5h4.3M13 6v8.5M13 6h1.6a2.2 2.2 0 0 1 0 4.4H13m1.6 0L17 14.5" />,
  text: <path d="M5 5.5h10M10 5.5v10M8 15.5h4" />,
  calendar: <path d="M4.5 6.5A1.5 1.5 0 0 1 6 5h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 14 16H6a1.5 1.5 0 0 1-1.5-1.5v-8zM4.5 9h11M7.5 3.5v3M12.5 3.5v3" />,
  check: <path d="m4.5 10.5 3.5 3.5 7.5-8" />,
  strike: <path d="M13.6 6.4C13 5.2 11.8 4.5 10.1 4.5 8 4.5 6.6 5.6 6.6 7.1c0 3.4 7 2.4 7 5.8 0 1.6-1.5 2.6-3.6 2.6-1.8 0-3.1-.7-3.8-2M3.5 10h13" />,
  highlight: <path d="M3.5 17h13M5.5 14.5l2-2M7.5 12.5l-1.5-1.5 6.5-6.5 3 3-6.5 6.5z" />,
  whiteout: <path d="M8.5 16.5 3.6 11.6a1 1 0 0 1 0-1.4l6-6a1 1 0 0 1 1.4 0l4.9 4.9a1 1 0 0 1 0 1.4L10 16.5zM6.6 7.2l6.3 6.3M10 16.5h6.5" />,
  redact: <path d="M4 5h12M4 15h12M4.5 7.5h11v5h-11zM7 12.5l3-5M10.5 12.5l3-5" />,
  pen: <path d="M12.8 4.2a1.6 1.6 0 0 1 2.3 0l.7.7a1.6 1.6 0 0 1 0 2.3L7.5 15.5 4 16.5l1-3.5zM11.5 5.5l3 3" />,
  undo: <path d="M7 5 3.5 8.5 7 12M3.5 8.5h8a4 4 0 0 1 0 8H9" />,
  redo: <path d="m13 5 3.5 3.5L13 12M16.5 8.5h-8a4 4 0 0 0 0 8H11" />,
  plus: <path d="M10 4.5v11M4.5 10h11" />,
  minus: <path d="M4.5 10h11" />,
  close: <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />,
  lock: <path d="M6 9V7a4 4 0 0 1 8 0v2M5.5 9h9A1.5 1.5 0 0 1 16 10.5v5A1.5 1.5 0 0 1 14.5 17h-9A1.5 1.5 0 0 1 4 15.5v-5A1.5 1.5 0 0 1 5.5 9z" />,
  sun: <path d="M10 13.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM10 2.5v1.5M10 16v1.5M2.5 10H4M16 10h1.5M4.7 4.7l1 1M14.3 14.3l1 1M4.7 15.3l1-1M14.3 5.7l1-1" />,
  moon: <path d="M16 12.2A6.5 6.5 0 0 1 7.8 4a6.5 6.5 0 1 0 8.2 8.2z" />,
  print: <path d="M6 7.5V3.5h8v4M6 14H4.5A1.5 1.5 0 0 1 3 12.5v-3.5A1.5 1.5 0 0 1 4.5 7.5h11A1.5 1.5 0 0 1 17 9v3.5a1.5 1.5 0 0 1-1.5 1.5H14M6 11.5h8v5H6z" />,
  trash: <path d="M4 6h12M8 6V4.5h4V6M5.5 6l.7 10h7.6l.7-10" />,
  back: <path d="M12.5 4.5 7 10l5.5 5.5" />,
  panel: <path d="M4 5.500A1.500 1.500 0 0 1 5.500 4h9A1.500 1.500 0 0 1 16 5.500v9A1.500 1.500 0 0 1 14.500 16h-9A1.500 1.500 0 0 1 4 14.500v-9zM12 4v12" />,
  more: <path d="M5 10h.01M10 10h.01M15 10h.01" strokeWidth="2.6" />,
  copy: <path d="M7.5 7.5V5A1.500 1.500 0 0 1 9 3.5h6A1.500 1.500 0 0 1 16.5 5v6a1.500 1.500 0 0 1-1.500 1.500h-2.500M5 7.5h6A1.500 1.500 0 0 1 12.5 9v6a1.500 1.500 0 0 1-1.500 1.500H5A1.500 1.500 0 0 1 3.5 15V9A1.500 1.500 0 0 1 5 7.5z" />,
  rename: <path d="m12.5 4.5 3 3L8 15H5v-3l7.5-7.5zM11 6l3 3" />,
  backup: <path d="M3.5 6.5h13M5 6.5v8A1.500 1.500 0 0 0 6.5 16h7a1.500 1.500 0 0 0 1.500-1.500v-8M4.5 4h11l1 2.5h-13l1-2.5zM10 9v4.5m0 0-2-2m2 2 2-2" />,
  restore: <path d="M3.5 6.5h13M5 6.5v8A1.500 1.500 0 0 0 6.5 16h7a1.500 1.500 0 0 0 1.500-1.500v-8M4.5 4h11l1 2.5h-13l1-2.5zM10 13.5V9m0 0-2 2m2-2 2 2" />,
  user: <path d="M10 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4.5 16.5c.6-2.900 2.800-4.500 5.500-4.500s4.900 1.600 5.500 4.500" />,
  pages: <path d="M8 3.5h5.5L16 6v7.5a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM13.5 3.5V6H16M4.5 6.5v8.5A1.5 1.5 0 0 0 6 16.5h7" />,
  rotateCw: <path d="M16 10a6 6 0 1 1-6-6c1.68 0 3.28.67 4.48 1.82L16 7.33M16 3.5v3.83h-3.83" />,
  rotateCcw: <path d="M4 10a6 6 0 1 0 6-6 6.5 6.5 0 0 0-4.48 1.82L4 7.33M4 3.5v3.83h3.83" />,
  pagePlus: <path d="M11.5 3.5H6A1.5 1.5 0 0 0 4.5 5v10A1.5 1.5 0 0 0 6 16.5h8a1.5 1.5 0 0 0 1.5-1.5V7.5zM11.5 3.5v4h4M10 9.5v4.5M7.75 11.75h4.5" />,
  fileIn: <path d="M11.5 3.5H6A1.5 1.5 0 0 0 4.5 5v10A1.5 1.5 0 0 0 6 16.5h8a1.5 1.5 0 0 0 1.5-1.5V7.5zM11.5 3.5v4h4M10 9v5.5m0 0-2.25-2.25M10 14.5l2.25-2.25" />,
  up: <path d="m5.5 12.5 4.5-4.5 4.5 4.5" />,
  down: <path d="m5.5 7.5 4.5 4.5 4.5-4.5" />,
  seal: <path d="M10 3 4.5 5v4.6c0 3.3 2.3 5.8 5.5 7.4 3.2-1.6 5.5-4.1 5.5-7.4V5zM7.5 10l1.8 1.8 3.2-3.6" />,
  alert: <path d="M10 3.5 2.8 16h14.4zM10 8.5v3.5M10 14.2v.1" />,
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
