import React, { useState } from 'react';
import { Check, Copy, WrapText, ChevronDown, ChevronUp } from 'lucide-react';

interface CodeBlockProps {
  code: string;
  language?: string;
  collapsible?: boolean;
  defaultExpanded?: boolean;
}

export function CodeBlock({
  code,
  language = 'sql',
  collapsible = false,
  defaultExpanded = true,
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [expanded, setExpanded] = useState(defaultExpanded);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-secondary)] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-default)] text-xs text-[var(--text-secondary)]">
        <span className="font-mono font-medium">{language}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setWrap((w) => !w)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            title="Toggle line wrap"
          >
            <WrapText className="w-3.5 h-3.5" />
            <span>{wrap ? 'Wrap' : 'Scroll'}</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[var(--status-success)]" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          {collapsible && (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>
      {expanded && (
        <pre
          className={`p-3.5 text-[13px] leading-[21px] font-mono text-[var(--text-primary)] overflow-x-auto ${
            wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
          }`}
        >
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}
