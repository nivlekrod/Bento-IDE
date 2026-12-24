import { FileCode2, FileJson, FileText, Folder, TerminalSquare } from 'lucide-react';

interface LanguageBadgeSpec {
  readonly glyph: string;
  readonly colorClass: string;
}

const EXTENSION_SPECS: Readonly<Record<string, LanguageBadgeSpec>> = {
  ts: { glyph: 'TS', colorClass: 'text-[#3178c6]' },
  tsx: { glyph: '⚛', colorClass: 'text-[#61dafb]' },
  js: { glyph: 'JS', colorClass: 'text-[#f7df1e]' },
  mjs: { glyph: 'JS', colorClass: 'text-[#f7df1e]' },
  cjs: { glyph: 'JS', colorClass: 'text-[#f7df1e]' },
  jsx: { glyph: '⚛', colorClass: 'text-[#61dafb]' },
  css: { glyph: '#', colorClass: 'text-[#42a5f5]' },
  scss: { glyph: 'S', colorClass: 'text-[#ec407a]' },
  html: { glyph: '<>', colorClass: 'text-[#ff7043]' },
  py: { glyph: 'PY', colorClass: 'text-[#ffd54f]' },
  go: { glyph: 'GO', colorClass: 'text-[#26c6da]' },
  rs: { glyph: 'RS', colorClass: 'text-[#ff8a65]' },
  yml: { glyph: 'Y', colorClass: 'text-[#ba68c8]' },
  yaml: { glyph: 'Y', colorClass: 'text-[#ba68c8]' },
  lock: { glyph: '🔒', colorClass: 'text-zinc-400' }
};

function getExtension(name: string): string {
  const clean = name.split(':')[0]?.split('#')[0] ?? name;
  const base = clean.split(/[\\/]/).pop() ?? clean;
  const parts = base.toLowerCase().split('.');
  return parts.length > 1 ? (parts[parts.length - 1] ?? '') : '';
}

export interface LanguageFileIconProps {
  readonly name: string;
  readonly isFolder?: boolean;
  readonly size?: number;
}

const SHELL_EXTENSIONS = new Set(['sh', 'bash', 'zsh']);

export function LanguageFileIcon({ name, isFolder = false, size = 12 }: LanguageFileIconProps) {
  if (isFolder || name.endsWith('/')) {
    return <Folder size={size} strokeWidth={1.7} className="shrink-0 text-[#bd93f9]" />;
  }

  const ext = getExtension(name);
  if (ext === 'json') {
    return <FileJson size={size} strokeWidth={1.7} className="shrink-0 text-[#f1fa8c]" />;
  }
  if (ext === 'md') {
    return <FileText size={size} strokeWidth={1.7} className="shrink-0 text-[#8be9fd]" />;
  }
  if (SHELL_EXTENSIONS.has(ext)) {
    return <TerminalSquare size={size} strokeWidth={1.7} className="shrink-0 text-[#50fa7b]" />;
  }

  const spec = EXTENSION_SPECS[ext];
  if (spec) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center font-mono text-[9px] font-bold leading-none ${spec.colorClass}`}
      >
        {spec.glyph}
      </span>
    );
  }

  return <FileCode2 size={size} strokeWidth={1.6} className="shrink-0 text-zinc-400" />;
}
